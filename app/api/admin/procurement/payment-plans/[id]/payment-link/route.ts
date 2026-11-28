import { confirmedPayments } from '@/lib/procurement-confirmed-payment';
import { paymentMatchCreatedAt, readPaymentRevision } from '@/lib/procurement-plan-revision';
import { paymentCompletion, COMPLETED_WITHOUT_TOPUP } from '@/lib/procurement-payment-completion';
import { requireAdminApi } from '@/lib/admin-api-auth';
import { prisma } from '@/lib/prisma';
import { fetchSupplierCurrencyPaymentSnapshot } from '@/lib/procurement-currency-payment-source';
import { expenseRequestMoscowDayEnd, fetchExpenseRequestSnapshot } from '@/lib/expense-request-source';
import { matchProcurementPaymentEvidence } from '@/lib/procurement-currency-payment-evidence';
import { paymentEvidenceFrom, paymentTimestamp, uniqueSupplierPayments } from '@/lib/procurement-ruble-payment-evidence';
import { manualPaymentLinks, paymentFingerprint, samePaymentSupplier, manualPaymentCurrencyMatches } from '@/lib/procurement-manual-payment-links';
import {rublePaymentFitsRemaining} from '@/lib/procurement-small-remainder';
import {hasConfirmedPaymentBasis} from '@/lib/procurement-payment-basis';
import {attachRequestOrderLinks} from '@/lib/procurement-request-payment-link';

export async function POST(req: Request, props: { params: Promise<{ id: string }> }) {
  const access = await requireAdminApi();
  if (!access.ok) return access.response;
  const { id } = await props.params;
  const payload = await req.json().catch(() => null);
  if (!payload || !['LINK', 'UNLINK'].includes(payload.action) || typeof payload.ref !== 'string' ||
      !/^[a-f0-9-]{36}$/i.test(payload.ref)) return Response.json({ error: 'Выберите расходник.' }, { status: 400 });
  const ref = payload.ref.toLowerCase();
  const finalCash = payload.action === "LINK" && payload.finalCash === true;
  try {
    const initial = await prisma.supplierPaymentPlan.findMany();
    const to = expenseRequestMoscowDayEnd();
    const from = paymentEvidenceFrom(initial, new Date(to.getTime() - 30 * 86400_000));
    const [source, requests] = payload.action === 'LINK' ? await Promise.all([
      fetchSupplierCurrencyPaymentSnapshot({ from, to, plans: initial }), fetchExpenseRequestSnapshot({ from, to, includeHistory: true }),
    ]) : [null, null];
    if (payload.action === 'LINK' && (!source?.complete || !requests?.complete)) {
      return Response.json({ error: 'Не удалось полностью проверить оплаты в 1С. Зачёт не сохранён.' }, { status: 503 });
    }
    await prisma.$transaction(async (tx) => {
      // All link/unlink operations share a lock: two requests cannot claim one RKO.
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(73106241)`;
      const rows = await tx.supplierPaymentPlan.findMany({ include: { manager: { select: { name: true, oneCManagerName: true } } } });
      const plan = rows.find((row) => row.id === id);
      if (!plan) throw new Error('Заявка не найдена.');
      if (plan.status === COMPLETED_WITHOUT_TOPUP) throw new Error('Сначала верните заявку в активные.');
      const links = manualPaymentLinks(plan.oneCCashEvidence);
      let finalTotal: number | undefined;
      let next = links.filter((link) => link.ref.toLowerCase() !== ref);
      if (payload.action === 'LINK') {
        if (plan.status !== 'APPROVED') throw new Error('Выберите согласованную заявку.');
        const payment = uniqueSupplierPayments(source!.payments).find((row) => row.ref.toLowerCase() === ref && manualPaymentCurrencyMatches(plan.paymentMethod, row.documentCurrency));
        if (!payment?.posted || payment.deleted || !samePaymentSupplier(plan, payment) ||
            !(paymentTimestamp(payment.date) >= plan.createdAt.getTime())) throw new Error('Расходник не соответствует поставщику или дате заявки.');
        const withBasis = attachRequestOrderLinks([payment], requests!.rows)[0];
        if (!hasConfirmedPaymentBasis(withBasis, rows.flatMap(row => Array.isArray(row.orderRefs) ? row.orderRefs.map(String) : []))) {
          throw new Error('Портал не смог подтвердить связь расходника с договором или заказом. Привязка не сохранена.');
        }
        const fingerprint = paymentFingerprint(payment);
        if (links.some((link) => link.ref.toLowerCase() === ref && link.fingerprint === fingerprint)) return;
        if (rows.some((row) => [...manualPaymentLinks(row.oneCCashEvidence), ...confirmedPayments(row.oneCCashEvidence)].some((link) => link.ref.toLowerCase() === ref))) {
          throw new Error('Этот расходник уже зачтён. Сначала отмените предыдущую привязку.');
        }
        const evidencePlans = rows.map((row) => ({
          ...row, orderRefs: Array.isArray(row.orderRefs) ? row.orderRefs.map(String) : [],
          plannedAmount: Number(row.plannedAmount), foreignAmount: row.foreignAmount == null ? null : Number(row.foreignAmount),
          plannedDate: row.plannedDate.toISOString(), createdAt: paymentMatchCreatedAt(row),
          managerName: row.manager.oneCManagerName || row.manager.name, manualRubleLinks: manualPaymentLinks(row.oneCCashEvidence),
          completedPaymentRefs: paymentCompletion(row.oneCCashEvidence)?.paymentRefs,
          hasPendingRevision: Boolean(readPaymentRevision(row.oneCCashEvidence)),
        }));
        const evidence = matchProcurementPaymentEvidence(evidencePlans, requests!.rows, source!.payments, source!.conversions, {allowSmallRemainder:source!.rubPaymentsSupported === true});
        if ([...evidence.values()].some((row) => [...row.cashOrders, ...row.currencyPayments].some((order) => order.ref.toLowerCase() === ref))) {
          throw new Error('Расходник уже связан с заявкой по данным 1С.');
        }
        const current = evidence.get(id)!;
        const remaining = current.remainingAmount;
        if (finalCash) {
          if (plan.paymentMethod !== 'CASH' || !['RUB', 'РУБ'].includes(payment.documentCurrency) ||
              payload.version !== plan.updatedAt.toISOString() || readPaymentRevision(plan.oneCCashEvidence) ||
              current.collection || current.state === 'MISMATCH' || !(remaining > 0)) {
            throw new Error('Заявка изменилась или требует отдельной сверки. Обновите календарь.');
          }
          finalTotal = Math.round((current.issuedAmount + current.paidAmount + payment.documentAmount) * 100) / 100;
        }
        const proposedEvidence = matchProcurementPaymentEvidence(evidencePlans.map((row) => row.id === id ? {
          ...row, plannedAmount: finalTotal ?? row.plannedAmount,
          manualRubleLinks: [...next, { ref, fingerprint }],
        } : row), requests!.rows, source!.payments, source!.conversions, {
          allowSmallRemainder: source!.rubPaymentsSupported === true,
        });
        const proposed = proposedEvidence.get(id)!;
        if (finalCash && [...evidence].some(([ownerId, previous]) => previous.cashOrders.some(old =>
            !proposedEvidence.get(ownerId)?.cashOrders.some(row => row.ref === old.ref && row.amount === old.amount)))) {
          throw new Error('Закрытие меняет ранее зачтённые оплаты. Проверьте сверку.');
        }
        if (finalCash && (proposed.state !== 'ISSUED_BY_ONE_C' || proposed.issuedAmount !== finalTotal)) {
          throw new Error('Не удалось сохранить ранее зачтённые оплаты и закрыть заявку. Проверьте сверку.');
        }
        const assignedForeign = proposed.currencyPayments.find((row) => row.ref.toLowerCase() === ref)?.foreignAmount || 0;
        if (payment.documentAmount <= 0 || (payment.documentCurrency === 'USDT'
          ? Math.abs(assignedForeign - payment.documentAmount) > 0.000001
          : !finalCash && !rublePaymentFitsRemaining(remaining, payment.documentAmount, source!.rubPaymentsSupported === true && !readPaymentRevision(plan.oneCCashEvidence)))) {
          throw new Error('Сумма расходника больше остатка заявки. Такой платёж требует отдельного распределения.');
        }
        if (proposed.rubleAllocationNeedsReview || proposed.paymentAmountNeedsConfirmation || proposed.state === 'MISMATCH' ||
            ![...proposed.cashOrders, ...proposed.currencyPayments].some(row => row.ref.toLowerCase() === ref)) {
          throw new Error('Оплату нельзя однозначно зачесть. Проверьте другие расходники этой заявки.');
        }
        next = [...next, { ref, fingerprint }];
      }
      const previous = plan.oneCCashEvidence && typeof plan.oneCCashEvidence === 'object' && !Array.isArray(plan.oneCCashEvidence) ? plan.oneCCashEvidence : {};
      const automatic = confirmedPayments(previous);
      const saved = automatic.find(link => link.ref === ref);
      const release = payload.action === 'UNLINK' && saved !== undefined;
      if (payload.action === 'UNLINK' && (release || payload.automaticFingerprint !== undefined) &&
          (!saved || saved.fingerprint !== payload.automaticFingerprint || links.some(link => link.ref.toLowerCase() === ref))) {
        throw new Error('Привязка изменилась. Обновите календарь перед отменой.');
      }
      await tx.supplierPaymentPlan.update({ where: { id }, data: { ...(finalTotal === undefined ? {} : { plannedAmount: finalTotal }), oneCCashEvidence: {
        ...previous, manualRubleLinks: next,
        ...(release ? {confirmedSupplierPayments: automatic.filter(link => link.ref !== ref)} : {}),
      } } });
      await tx.supplierPaymentPlanEvent.create({ data: { planId: id, actorUserId: access.user.id,
        action: payload.action === 'LINK' ? 'PAYMENT_LINKED' : 'PAYMENT_UNLINKED',
        snapshot: { ref, manualRubleLinks: next, ...(finalTotal === undefined ? {} : { beforeAmount: String(plan.plannedAmount), afterAmount: finalTotal }), source: 'owner_confirmation_no_one_c_write' } } });
    });
    return Response.json({ ok: true });
  } catch (error) {
    const message = error instanceof Error && /^[А-ЯЁ]/.test(error.message) ? error.message : 'Не удалось проверить или сохранить привязку. Повторите позже.';
    return Response.json({ error: message }, { status: 409 });
  }
}
