import { payrollFirstPayoutPeriod, payrollLedgerAccrualPeriod, type PayrollLedgerRead } from './payroll-one-c-ledger';
import type { PayrollCashRead } from './payroll-one-c-payments';
import { payrollPaymentDateColumn, payrollPaymentMonth, type PaymentMonth } from './payroll-settlement-month';
import { FILM_TRAINEE_NAME } from './payroll-trainee';

type Payment = PayrollCashRead['documents'][number];
type Movement = NonNullable<PayrollLedgerRead['allocationEvidence']>['movements'][number];
type PeriodAmount = { period: string; amountMinor: number };
type ReconciliationContext = { approvedAccrual?: PeriodAmount; carriedAdvance?: PeriodAmount; forwardTo?: string; approvedRecipientPair?: boolean };
type Reconciliation = { parts: ReadonlyMap<string, PaymentMonth | null>; issues: ReadonlyMap<string, string>; complete: boolean; sourceIssue?: string };

export const FIRST_INFERRED_PAYROLL_PERIOD = '2026-11';

const recorder = (key: string) => key.slice(0, key.lastIndexOf(':'));
const minor = (amount: number) => Math.round(amount * 100);

function offsetMonth(period: string, offset: -1 | 1) {
  const [year, month] = period.split('-').map(Number);
  return new Date(Date.UTC(year, month - 1 + offset, 1)).toISOString().slice(0, 7);
}

export function reconcilePayrollPayments(name: string, refs: readonly string[], cash: PayrollCashRead, ledger?: PayrollLedgerRead, matchedInstallments?: ReadonlyMap<string, string>, context?: ReconciliationContext): Reconciliation {
  const { approvedAccrual, carriedAdvance, forwardTo, approvedRecipientPair } = context ?? {};
  const documents = cash.documents.filter(document => document.identityConfirmed && refs.includes(document.employeeRef.toLowerCase()));
  const parts = new Map(documents.map(document => [document.key, payrollPaymentMonth(name, document, Boolean(forwardTo))]));
  const issues = new Map<string, string>();
  const evidence = ledger?.allocationEvidence;
  for (const document of documents) {
    if (!parts.get(document.key)) issues.set(document.key, 'Месяц выдачи не определён');
  }
  if (!ledger || !evidence || ledger.dateFrom !== cash.dateFrom || ledger.dateTo !== cash.dateTo) {
    for (const key of issues.keys()) issues.set(key, 'Не удалось сверить начисления и выдачи за один период');
    return { parts, issues, complete: false };
  }

  const opening = evidence.opening.filter(row => refs.includes(row.employeeRef));
  const movements = evidence.movements.filter(row => refs.includes(row.employeeRef));
  // Only Timur can use his explicitly reviewed legacy/personal pair.
  const organizationCount = new Set([...opening, ...movements].map(row => row.organizationRef)).size;
  const ambiguousRecipient = refs.length !== 1 && !(name === FILM_TRAINEE_NAME && refs.length === 2 && approvedRecipientPair);
  if (ambiguousRecipient || organizationCount > 1) {
    const reason = ambiguousRecipient ? 'Для сотрудника найдено несколько получателей в 1С'
      : 'Начисления и выдачи относятся к разным организациям';
    for (const key of issues.keys()) issues.set(key, reason);
    return { parts, issues, complete: false };
  }
  const matched = new Map<Movement, Payment>();
  for (const movement of movements.filter(row => row.sign === 1 && row.kind === 'cash_expense')) {
    // Cash rows and accounting register lines use different numbering.
    const candidates = documents.filter(document => recorder(document.key) === recorder(movement.key)
      && document.documentDate === movement.date && minor(document.amount) === movement.amountMinor);
    if (candidates.length === 1) matched.set(movement, candidates[0]);
  }
  const matchCounts = new Map<string, number>();
  for (const document of matched.values()) matchCounts.set(document.key, (matchCounts.get(document.key) ?? 0) + 1);
  const sourceMismatch = documents.some(document => matchCounts.get(document.key) !== 1)
    || movements.some(row => row.sign === 1 && !matched.has(row));
  if (sourceMismatch) {
    const sourceIssue = 'Расходники и движения зарплаты в 1С не совпали';
    for (const key of issues.keys()) issues.set(key, sourceIssue);
    return { parts, issues, complete: false, sourceIssue };
  }

  const outstanding = new Map<string, number>();
  const posted = new Set<string>();
  const monthlySalaryPosted = new Set<string>();
  const paidByPeriod = new Map<string, number>();
  if (carriedAdvance) {
    outstanding.set(carriedAdvance.period, -carriedAdvance.amountMinor);
    paidByPeriod.set(carriedAdvance.period, carriedAdvance.amountMinor);
  }
  const scheduledIssues = new Set<string>();
  const postedFirstPayouts = new Set<string>();
  const openingDebt = opening.some(row => row.signedMinor < 0);
  let blocked = false;
  const ordered = [...movements].sort((a, b) => (a.occurredAt ?? a.date).localeCompare(b.occurredAt ?? b.date) || a.sign - b.sign);
  for (const movement of ordered) {
    if (movement.sign === -1) {
      const firstPayoutPeriod = payrollFirstPayoutPeriod(movement);
      const period = payrollLedgerAccrualPeriod(movement) ?? firstPayoutPeriod ?? matchedInstallments?.get(movement.key);
      if (!period) { blocked = true; continue; }
      if (firstPayoutPeriod) {
        if (postedFirstPayouts.has(firstPayoutPeriod)) blocked = true;
        postedFirstPayouts.add(firstPayoutPeriod);
      }
      posted.add(period);
      if (/^(?:зарплата|заработная плата)\s/iu.test(movement.comment.trim())) monthlySalaryPosted.add(period);
      outstanding.set(period, (outstanding.get(period) ?? 0) + movement.amountMinor);
      continue;
    }

    const document = matched.get(movement);
    if (!document) { blocked = true; continue; }
    let part = parts.get(document.key);
    const month = document.documentDate.slice(0, 7);
    if (!part && (month >= FIRST_INFERRED_PAYROLL_PERIOD || forwardTo === offsetMonth(month, 1))) {
      const prior = offsetMonth(month, -1);
      const older = [...outstanding].filter(([period, amount]) => period < month && amount > 0);
      const currentDue = outstanding.get(month) ?? 0;
      const comment = document.comment.trim();
      const genericAdvance = /^аванс(?:\s+по зарплате)?$/iu.test(comment);
      const canInfer = !blocked && !openingDebt && (!comment || genericAdvance);
      const outsideSchedule = !document.documentDate.endsWith('-01') && !document.documentDate.endsWith('-16');
      const hasFirstIssue = scheduledIssues.has(prior);
      // A partial 1C posting can coexist with a larger approved cash accrual.
      const priorApproved = approvedAccrual?.period === prior ? approvedAccrual.amountMinor : 0;
      const priorPlanDue = priorApproved - (paidByPeriod.get(prior) ?? 0);
      const priorPlanSettled = priorApproved > 0 && priorPlanDue <= 0;
      const priorDue = Math.max(outstanding.get(prior) ?? 0, priorPlanDue);
      const soleDebt = older.length === 1 && priorPlanDue <= 0 ? older[0] : undefined;
      const activeDebt = older.every(([period]) => period === prior) && priorDue > 0
        ? [prior, priorDue] as const : soleDebt;
      const possibleUnpostedPrior = hasFirstIssue && !posted.has(prior) && approvedAccrual?.period !== prior;
      if (canInfer && outsideSchedule && activeDebt && activeDebt[0] >= FIRST_INFERRED_PAYROLL_PERIOD
          && currentDue <= 0 && activeDebt[1] >= movement.amountMinor) {
        part = { period: activeDebt[0], advance: document.amount, days: 0, basis: 'inferred' };
      } else if (canInfer && !genericAdvance && older.length === 1 && older[0][0] < FIRST_INFERRED_PAYROLL_PERIOD
          && currentDue <= 0 && movement.amountMinor === older[0][1] && priorPlanDue <= 0) {
        part = { period: older[0][0], advance: 0, days: 0, basis: 'reconciled' };
      } else if (canInfer && older.length === 0 && priorPlanDue <= 0 && !possibleUnpostedPrior
          && (posted.has(month) || posted.has(prior) || priorPlanSettled)) {
        const period = outsideSchedule && monthlySalaryPosted.has(month) && currentDue === 0 && (paidByPeriod.get(month) ?? 0) > 0
          ? offsetMonth(month, 1) : month;
        part = { period, advance: document.amount, days: 0, basis: 'inferred' };
      }
      if (part) {
        parts.set(document.key, part);
        issues.delete(document.key);
      } else {
        issues.set(document.key, comment && !genericAdvance ? 'Назначение в расходнике требует уточнения'
          : openingDebt || possibleUnpostedPrior || older.length > 1 || (older.length > 0 || priorPlanDue > 0) && currentDue > 0 ? 'Выдача может относиться к разным месяцам'
            : blocked ? 'Не удалось сверить предыдущие начисления или выдачи'
              : older.length || priorPlanDue > 0 ? 'Выдача превышает открытый остаток за месяц'
                : 'Нет начисления, по которому можно определить месяц выдачи');
      }
    }
    if (!part) { blocked = true; continue; }
    outstanding.set(part.period, (outstanding.get(part.period) ?? 0) - movement.amountMinor);
    paidByPeriod.set(part.period, (paidByPeriod.get(part.period) ?? 0) + movement.amountMinor);
    if (payrollPaymentDateColumn(part.period, document.documentDate) === 'first') scheduledIssues.add(part.period);
  }
  return { parts, issues, complete: !blocked && !openingDebt && issues.size === 0 };
}
