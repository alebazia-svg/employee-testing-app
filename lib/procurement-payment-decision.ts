import { recordProcurementAvailability } from '@/lib/procurement-source-incident';
import { verifyPendingIntake, IntakeApprovalRefusal } from '@/lib/procurement-intake-approval';
import { pendingVerification, completeSourceVerification, paymentDisplayStatus, INTAKE_WAITING, INTAKE_RETURNED, ACTIVE_PAYMENT_STATUSES } from '@/lib/procurement-pending-verification';
import { assertFundingBalance } from '@/lib/procurement-usdt-funding-server';
import { planningRequestOverlap } from '@/lib/procurement-planning-overlap';
import { prisma } from '@/lib/prisma';
import { notifyProcurementManagerAboutDecision } from '@/lib/procurement-payment-notifications';
import { freshEvidence } from '@/lib/procurement-plan-revision-server';
import { isFinishedPaymentState } from '@/lib/procurement-small-remainder';

export async function decideProcurementPayment(
  id: string, actorId: number, payload: {action?: unknown; reason?: unknown; version?: unknown},
  command?: {id: string; version: string},
) {
  const action = String(payload.action || '').toUpperCase();
  const reason = typeof payload.reason === 'string' ? payload.reason.trim().slice(0, 300) : '';
  if (!['APPROVE', 'RETURN'].includes(action)) return Response.json({ error: 'Недопустимое действие' }, { status: 400 });
  if (action === 'RETURN' && reason.length < 3) return Response.json({ error: 'Коротко укажите, что нужно исправить.' }, { status: 400 });
  // Approval must be protected here, not by whether the browser has finished
  // loading an unrelated catalogue/forecast. Read before taking the DB lock.
  let verifiedVersion: Date | undefined;
  let intakeProof: Awaited<ReturnType<typeof verifyPendingIntake>> = null;
  let approvalEvidence: Awaited<ReturnType<typeof freshEvidence>> | null = null;
  if (action === 'APPROVE') {
    const candidate = await prisma.supplierPaymentPlan.findUnique({ where: { id } });
    if (!candidate || paymentDisplayStatus(candidate.status) !== 'SUBMITTED' || payload.version !== candidate.updatedAt.toISOString()) {
      return Response.json({ error: 'Заявка изменилась. Обновите её перед согласованием.' }, { status: 409 });
    }
    const pending = Boolean(pendingVerification(candidate.oneCCashEvidence));
    if (candidate.status === INTAKE_WAITING && !pending) return Response.json({error:'Не удалось подтвердить данные заявки.'},{status:409});
    const verificationStartedAt = new Date();
    const readPaymentEvidence = (options: Parameters<typeof freshEvidence>[0]) =>
      freshEvidence({...options,signal:AbortSignal.timeout(65_000)}).catch(async error => {
        await recordProcurementAvailability(false, verificationStartedAt, error).catch(() => {});
        throw error;
      });
    let evidence: Awaited<ReturnType<typeof freshEvidence>> | null = null;
    if (pending) {
      let retryScope: 'shared' | 'basis' = 'shared';
      try {
        const [basis, payment] = await Promise.allSettled([
          verifyPendingIntake(candidate),
          readPaymentEvidence({ guardPlanId: id }),
        ]);
        if (basis.status==='rejected') {
          if (payment.status==='fulfilled') retryScope='basis';
          if (!(basis.reason instanceof IntakeApprovalRefusal) && payment.status==='fulfilled') {
            await recordProcurementAvailability(false, verificationStartedAt, basis.reason).catch(() => {});
          }
          throw basis.reason;
        }
        if (payment.status==='rejected') throw payment.reason;
        intakeProof = basis.value;
        evidence = payment.value;
      } catch (error) {
        return Response.json({
          error: error instanceof Error && /^[А-ЯЁ]/.test(error.message)
            ? error.message
            : 'Не удалось проверить основание и оплаты в 1С. Заявка не согласована.',
          ...(error instanceof IntakeApprovalRefusal ? {} : {retryScope}),
        }, { status: error instanceof IntakeApprovalRefusal ? 409 : 503 });
      }
    } else {
      evidence = await readPaymentEvidence({ retain: true }).catch(() => null);
    }
    approvalEvidence = evidence;
    const paid = evidence?.get(id);
    if (!evidence || !paid) return Response.json({ error: 'Не удалось проверить оплату в 1С. Заявка не согласована; повторите позже.' }, { status: 503 });
    if (evidence.versions.get(id) !== candidate.updatedAt.toISOString()) return Response.json({ error: 'Заявка изменилась во время проверки. Обновите её.' }, { status: 409 });
    if (isFinishedPaymentState(paid.state) || ['MISMATCH', 'NEEDS_REVIEW', 'SOURCE_UNAVAILABLE'].includes(paid.state) || paid.paymentAmountNeedsConfirmation) {
      return Response.json({ error: 'По заявке уже найдена оплата или требуется её проверка. Обновите календарь перед согласованием.' }, { status: 409 });
    }
    if (pending && (paid.state !== 'NO_EVIDENCE' || paid.collection || paid.paymentReviewReasons?.length
      || (candidate.paymentMethod === 'ACCOUNTABLE_QR' && paid.qrFunding?.state !== 'none'))) {
      return Response.json({ error: 'По заявке есть движение денег или требуется сверка. Заявка не согласована.' }, { status: 409 });
    }
    verifiedVersion = candidate.updatedAt;
  }
  const status = action === 'APPROVE' ? 'APPROVED' : 'NEEDS_CHANGES';
  const fundingRefusal = 'Недостаточно подтверждённого остатка кассы USDT. Выберите наличные для обмена.';
  const plan = await prisma.$transaction(async (tx) => {
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(73106241)`;
    if (command) {
      const actor = await tx.user.findUnique({where:{id:actorId},select:{isActive:true,role:true}});
      if (!actor?.isActive || actor.role!=='ADMIN') throw Error('APPROVAL_ACCESS_CHANGED');
    }
    const current = (intakeProof || action === 'RETURN') ? await tx.supplierPaymentPlan.findUniqueOrThrow({where:{id}}) : null;
    if (current && approvalEvidence && intakeProof) {
      if (paymentDisplayStatus(current.status) !== 'SUBMITTED' || current.updatedAt.getTime() !== verifiedVersion?.getTime()) {
        throw Error('PLAN_STATUS_CHANGED');
      }
      await assertFundingBalance(tx,[{...current,foreignAmount:current.foreignAmount==null?null:Number(current.foreignAmount)}],intakeProof.balance,approvalEvidence,id);
      const others = await tx.supplierPaymentPlan.findMany({where:{id:{not:id},status:{in:ACTIVE_PAYMENT_STATUSES}}});
      if(planningRequestOverlap([{...current,orderRefs:Array.isArray(current.orderRefs)?current.orderRefs.map(String):[]}],others,approvalEvidence))throw Error('INTAKE_OVERLAP');
    }
    const changed = await tx.supplierPaymentPlan.updateMany({ where: { id, status: {in:['SUBMITTED', INTAKE_WAITING]}, ...(verifiedVersion ? { updatedAt: verifiedVersion } : {}) }, data: { status: action === 'RETURN' && (current?.status === INTAKE_WAITING || pendingVerification(current?.oneCCashEvidence)) ? INTAKE_RETURNED : status, ...(action === 'APPROVE' && current && pendingVerification(current.oneCCashEvidence)?{oneCCashEvidence:completeSourceVerification(current.oneCCashEvidence)}:{}), approvedAt: action === 'APPROVE' ? new Date() : null, approvedById: action === 'APPROVE' ? actorId : null } });
    if (changed.count !== 1) throw new Error('PLAN_STATUS_CHANGED');
    const updated = await tx.supplierPaymentPlan.findUniqueOrThrow({ where: { id } });
    const event = await tx.supplierPaymentPlanEvent.create({ data: { planId: id, actorUserId: actorId, action: status, snapshot: { ...JSON.parse(JSON.stringify(updated)), correctionReason: reason } } });
    await notifyProcurementManagerAboutDecision({ db: tx, plan: updated, decision: status as 'APPROVED' | 'CANCELLED' | 'NEEDS_CHANGES', reason, eventKey: event.id });
    if (command) await tx.supplierPaymentPlanEvent.update({
      where: { id: command.id },
      data: { action: 'APPROVAL_COMMAND_DONE', snapshot: { version: command.version } },
    });
    return updated;
  }).catch((error) => {
    if (error instanceof Error && error.message===fundingRefusal) return fundingRefusal;
    if (error instanceof Error && error.message==='APPROVAL_ACCESS_CHANGED') return null;
    if (error instanceof Error && ['PLAN_STATUS_CHANGED','INTAKE_OVERLAP'].includes(error.message)) return null;
    throw error;
  });
  if (typeof plan==='string') return Response.json({error:plan},{status:409});
  if (!plan) return Response.json({ error: 'Заявка уже рассмотрена или изменена.' }, { status: 409 });
  return Response.json({ ...JSON.parse(JSON.stringify(plan)), status:paymentDisplayStatus(plan.status), correctionReason: reason });
}
