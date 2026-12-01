import { payrollFirstPayoutPeriod, payrollLedgerAccrualPeriod, type PayrollLedgerRead } from './payroll-one-c-ledger';
import type { PayrollCashRead } from './payroll-one-c-payments';
import { payrollPaymentMonth, type PaymentMonth } from './payroll-settlement-month';

type Payment = PayrollCashRead['documents'][number];
type Movement = NonNullable<PayrollLedgerRead['allocationEvidence']>['movements'][number];
type Reconciliation = { parts: ReadonlyMap<string, PaymentMonth | null>; issues: ReadonlyMap<string, string>; complete: boolean; sourceIssue?: string };

export const FIRST_INFERRED_PAYROLL_PERIOD = '2026-11';

const recorder = (key: string) => key.slice(0, key.lastIndexOf(':'));
const minor = (amount: number) => Math.round(amount * 100);

function priorMonth(period: string) {
  const [year, month] = period.split('-').map(Number);
  return new Date(Date.UTC(year, month - 2, 1)).toISOString().slice(0, 7);
}

export function reconcilePayrollPayments(name: string, refs: readonly string[], cash: PayrollCashRead, ledger?: PayrollLedgerRead, matchedInstallments?: ReadonlyMap<string, string>): Reconciliation {
  const documents = cash.documents.filter(document => document.identityConfirmed && refs.includes(document.employeeRef.toLowerCase()));
  const parts = new Map(documents.map(document => [document.key, payrollPaymentMonth(name, document)]));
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
  // Keep the existing special recipient-pair rules. Inference requires one
  // known employee account and one organization.
  const organizationCount = new Set([...opening, ...movements].map(row => row.organizationRef)).size;
  if (refs.length !== 1 || organizationCount > 1) {
    const reason = refs.length !== 1 ? 'Для сотрудника найдено несколько получателей в 1С'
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
      outstanding.set(period, (outstanding.get(period) ?? 0) + movement.amountMinor);
      continue;
    }

    const document = matched.get(movement);
    if (!document) { blocked = true; continue; }
    let part = parts.get(document.key);
    if (!part && document.documentDate >= FIRST_INFERRED_PAYROLL_PERIOD + '-01') {
      const month = document.documentDate.slice(0, 7);
      const older = [...outstanding].filter(([period, amount]) => period < month && amount > 0);
      const currentDue = outstanding.get(month) ?? 0;
      const comment = document.comment.trim();
      const genericAdvance = /^аванс(?:\s+по зарплате)?$/iu.test(comment);
      const canInfer = !blocked && !openingDebt && (!comment || genericAdvance);
      if (canInfer && !genericAdvance && older.length === 1 && currentDue <= 0 && movement.amountMinor === older[0][1]) {
        part = { period: older[0][0], advance: 0, days: 0, basis: 'reconciled' };
      } else if (canInfer && older.length === 0 && (posted.has(month) || posted.has(priorMonth(month)))) {
        part = { period: month, advance: document.amount, days: 0, basis: 'inferred' };
      }
      if (part) {
        parts.set(document.key, part);
        issues.delete(document.key);
      } else {
        issues.set(document.key, comment && !genericAdvance ? 'Назначение в расходнике требует уточнения'
          : openingDebt || older.length > 1 || older.length && currentDue > 0 ? 'Выдача может относиться к разным месяцам'
            : blocked ? 'Не удалось сверить предыдущие начисления или выдачи'
              : older.length ? 'Сумма выдачи не совпала с открытым остатком'
                : 'Нет начисления, по которому можно определить месяц выдачи');
      }
    }
    if (!part) { blocked = true; continue; }
    outstanding.set(part.period, (outstanding.get(part.period) ?? 0) - movement.amountMinor);
  }
  return { parts, issues, complete: !blocked && !openingDebt && issues.size === 0 };
}
