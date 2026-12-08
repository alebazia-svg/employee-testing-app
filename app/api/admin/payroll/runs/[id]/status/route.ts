import { readCalendarPayrollCorrections } from '@/lib/payroll-calendar-corrections';
import { getRetailPromoSaveEvidence, RETAIL_PROMO_CHANGED, retailPromoChangedMessage } from '@/lib/payroll-retail-promo-store';
import { readSavedRetailPromoBreakdown } from '@/lib/payroll-retail-promo-breakdown';
import { payrollDayAccountingEnabled } from '@/lib/payroll-day-review';
import { Prisma } from '@prisma/client';
import { requireAdminApi } from '@/lib/admin-api-auth';
import {
  canReplacePayrollFinal,
  isAllowedPayrollRunTransition,
  isPayrollRunStatus,
} from '@/lib/payroll-run-status';
import { prisma } from '@/lib/prisma';
import { payrollApprovalReview } from '@/lib/payroll-automatic-approval';

export const dynamic = 'force-dynamic';

type RouteContext = {
  params: Promise<{
    id: string;
  }>;
};

export async function PATCH(req: Request, props: RouteContext) {
  const params = await props.params;
  const access = await requireAdminApi();
  if (!access.ok) return access.response;
  const id = Number(params.id);

  if (!Number.isInteger(id) || id <= 0) {
    return Response.json({ error: 'Invalid payroll run id.' }, { status: 400 });
  }

  const body = await req.json().catch(() => ({}));
  const nextStatus = body.status;
  const replaceExistingFinal = body.replaceExistingFinal === true;

  if (!isPayrollRunStatus(nextStatus) || nextStatus === 'SUPERSEDED') {
    return Response.json({ error: 'Invalid payroll run status.' }, { status: 400 });
  }

  try {
    const outcome = await prisma.$transaction(async (tx) => {
      const run = await tx.payrollRun.findUnique({
        where: { id },
        include: { period: true },
      });

      if (!run) return { error: 'NOT_FOUND' as const };
      // Recover a lost success response without rewriting approval/history.
      if (nextStatus === 'FINAL' && run.status === 'FINAL') return { updatedRun: run, replacedFinal: null };
      if (run.period.status === 'CLOSED') return { error: 'PERIOD_CLOSED' as const };
      if (!isAllowedPayrollRunTransition(run.status, nextStatus)) {
        return { error: 'INVALID_TRANSITION' as const };
      }

      const changedAt = new Date();
      let acceptance: Prisma.InputJsonObject | undefined;
      let replacedFinal: { id: number; runNumber: number; netPay: number; createdAt: Date } | null = null;

      if (nextStatus === 'FINAL') {
        await tx.$queryRaw`SELECT id FROM "PayrollPeriod" WHERE id = ${run.periodId} FOR UPDATE`;
        const scheduleSource = run.sourceSummary as Record<string, unknown> | null;
        if (scheduleSource?.kind === 'automatic-1c-v1') {
          const corrections = await readCalendarPayrollCorrections(tx, run.period.periodKey);
          const expectedCorrections = scheduleSource.scheduleCorrectionIds;
          if (JSON.stringify(corrections.map(row => row.id).sort()) !== JSON.stringify(Array.isArray(expectedCorrections) ? [...expectedCorrections].sort() : [])) return {error:'DAY_REVIEW_CHANGED' as const};
        }
        if(payrollDayAccountingEnabled()){
          if(await tx.payrollDayReview.count({where:{periodKey:run.period.periodKey,status:'pending',accessOnly:false}}))return {error:'DAY_REVIEW_PENDING' as const};
          const source=run.sourceSummary as Record<string,unknown>|null;
          if(source?.kind==='automatic-1c-v1'){
            const approved=await tx.payrollDayReview.findMany({where:{periodKey:run.period.periodKey,status:'approved',accessOnly:false},select:{id:true}});
            if(JSON.stringify(approved.map(r=>r.id).sort())!==JSON.stringify(Array.isArray(source.approvedDayReviewIds)?[...source.approvedDayReviewIds].sort():[]))return {error:'DAY_REVIEW_CHANGED' as const};
          }
        }
        if (run.period.periodKey === '2026-12') {
          const source = run.sourceSummary as Record<string, unknown> | null;
          const promo = await getRetailPromoSaveEvidence(tx, run.period.periodKey, source);
          if (promo) {
            const sameDetails = Object.entries(promo.breakdown.employees).every(([employee, lines]) =>
              JSON.stringify(readSavedRetailPromoBreakdown(source, employee, promo.amounts.get(employee))) === JSON.stringify(lines));
            if ((source?.retailPromoProof as { digest?: string } | null)?.digest !== promo.proof.digest || !sameDetails) {
              return { error: 'RETAIL_PROMO_CHANGED' as const };
            }
          }
        }
        const review = payrollApprovalReview(run.sourceSummary, run.reviewCount, body.acceptedIssues, body.approvalComment);
        if (review.pending.length) return { error: 'REVIEW_REQUIRED' as const, issues: review.pending, reviewableIssues: review.reviewable };
        if (review.acceptedIssues.length) acceptance = {
          ...(run.sourceSummary as Prisma.JsonObject),
          approvalAcceptance: { issues: review.acceptedIssues, comment: review.comment, userId: access.user.id, at: changedAt.toISOString() },
        };
        const existingFinal = await tx.payrollRun.findFirst({
          where: {
            periodId: run.periodId,
            status: 'FINAL',
            id: { not: run.id },
          },
          select: { id: true, runNumber: true, netPay: true, createdAt: true },
        });

        if (body.expectedFinalId !== undefined && (!Number.isSafeInteger(body.expectedFinalId)
          || existingFinal?.id !== body.expectedFinalId)) return { error: 'FINAL_CHANGED' as const };

        if (existingFinal && !replaceExistingFinal) {
          return { error: 'FINAL_EXISTS' as const, existingFinal };
        }

        if (existingFinal) {
          if (!canReplacePayrollFinal(run.status)) {
            return { error: 'INVALID_REPLACEMENT' as const };
          }

          await tx.payrollRun.update({
            where: { id: existingFinal.id },
            data: {
              status: 'SUPERSEDED',
              supersededAt: changedAt,
              supersededByUserId: access.user.id,
              supersededByRunId: run.id,
            },
          });
          replacedFinal = existingFinal;
        }
      }

      const updatedRun = await tx.payrollRun.update({
        where: { id },
        data: {
          status: nextStatus,
          ...(acceptance ? { sourceSummary: acceptance } : {}),
          checkedAt: nextStatus === 'CHECKED' || nextStatus === 'FINAL' ? changedAt : run.checkedAt,
          finalizedAt: nextStatus === 'FINAL' ? run.finalizedAt ?? changedAt : run.finalizedAt,
          finalizedByUserId: nextStatus === 'FINAL' ? run.finalizedByUserId ?? access.user.id : run.finalizedByUserId,
        },
        include: { period: true },
      });

      return { updatedRun, replacedFinal };
    }, { isolationLevel: Prisma.TransactionIsolationLevel.Serializable });

    if ('error' in outcome) {
      if (outcome.error === 'RETAIL_PROMO_CHANGED') return Response.json({ error: retailPromoChangedMessage }, { status: 409 });
      if(outcome.error==='DAY_REVIEW_PENDING')return Response.json({error:'Сначала рассмотрите запросы сотрудников на подтверждение выходов.'},{status:409});
      if(outcome.error==='DAY_REVIEW_CHANGED')return Response.json({error:'Подтверждённые выходы изменились. Обновите и сохраните расчёт заново.'},{status:409});
      if (outcome.error === 'REVIEW_REQUIRED') return Response.json({ error: `До утверждения: ${outcome.issues.join(' ')}`, reviewableIssues: outcome.reviewableIssues }, { status: 409 });
      if (outcome.error === 'NOT_FOUND') return Response.json({ error: 'Payroll run not found.' }, { status: 404 });
      if (outcome.error === 'PERIOD_CLOSED') return Response.json({ error: 'Период закрыт' }, { status: 409 });
      if (outcome.error === 'FINAL_CHANGED') return Response.json({ error: 'Финальную ведомость уже изменили в другом окне. Обновите расчёт перед сохранением новой версии.' }, { status: 409 });
      if (outcome.error === 'INVALID_TRANSITION') return Response.json({ error: 'Недопустимый переход статуса' }, { status: 409 });
      if (outcome.error === 'INVALID_REPLACEMENT') return Response.json({ error: 'Этот расчёт нельзя назначить вместо финального' }, { status: 409 });
      if (outcome.error === 'FINAL_EXISTS') {
        return Response.json({ error: 'Финальный расчёт за этот период уже существует', existingFinal: outcome.existingFinal }, { status: 409 });
      }
    }

    return Response.json({ ...outcome.updatedRun, replacedFinal: outcome.replacedFinal });
  } catch (error) {
    if (error instanceof Error && error.message === RETAIL_PROMO_CHANGED) return Response.json({ error: retailPromoChangedMessage }, { status: 409 });
    if (error instanceof Prisma.PrismaClientKnownRequestError && (error.code === 'P2002' || error.code === 'P2034')) {
      return Response.json({ error: 'Финальный расчёт изменился. Обновите список и повторите действие.' }, { status: 409 });
    }
    throw error;
  }
}
