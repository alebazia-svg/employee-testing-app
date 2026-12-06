import { isNovemberDocumentMonthlyPosting, payrollFirstPayoutPeriod, payrollSecondPayoutPeriod, type PayrollLedgerRead } from './payroll-one-c-ledger';
import type { PayrollCashRead } from './payroll-one-c-payments';
import { matchPayrollCashMovements } from './payroll-payment-allocation';
import { payrollPaymentDateColumn, payrollPaymentMonth } from './payroll-settlement-month';

// Owner-approved policy for Bela only. Never a native 1C payroll-month field.
// An opening debt stays an unnamed older bucket; its individual months are not invented.
export function oldestPayrollDebt(employee: string, ref: string, period: string,
  ledger: PayrollLedgerRead | undefined, cash: PayrollCashRead, totalDebtMinor: number, totalCreditMinor = 0, approvedMinor?: number) {
  if (employee !== 'Кештова Бэла' || !ledger?.allocationEvidence
      || ledger.dateFrom !== `${period}-01` || ledger.dateFrom !== cash.dateFrom || ledger.dateTo !== cash.dateTo) return null;
  const evidence = ledger.allocationEvidence;
  const opening = evidence.opening.filter(r => r.employeeRef === ref);
  const movements = evidence.movements.filter(r => r.employeeRef === ref);
  if (new Set([...opening, ...movements].map(r => r.organizationRef)).size > 1 || opening.some(r => r.signedMinor > 0)) return null;
  const documents = cash.documents.filter(d => d.identityConfirmed && d.employeeRef.toLowerCase() === ref);
  const matched = matchPayrollCashMovements(documents, movements);
  if (!matched) return null;
  const buckets = new Map<string, number>([['0000-00', -opening.reduce((s,r) => s+r.signedMinor,0)]]);
  const paid = new Map<string, number>();
  const currentDocuments: { key: string; amount: number }[] = [];
  const currentMovementKeys: string[] = [];
  const months = ['янв','фев','мар','апр','ма','июн','июл','авг','сент','окт','ноя','дек'];
  let accrued = 0, advances = 0;
  for (const movement of [...movements].sort((a,b) => (a.occurredAt ?? a.date).localeCompare(b.occurredAt ?? b.date) || a.sign-b.sign || a.key.localeCompare(b.key))) {
    if (movement.amountMinor < 0) return null;
    if (movement.sign === -1 && movement.kind === 'asset_liability_movement') {
      const match = /^\s*(?:проценты|зарплата|заработная плата)\s+за\s+([а-яё]+)(?:\s+(20\d{2}))?\s*$/iu.exec(movement.comment);
      const month = match ? months.findIndex(m => match[1].toLowerCase().startsWith(m)) + 1 : 0;
      const dated = isNovemberDocumentMonthlyPosting(movement) ? '2026-11'
        : payrollFirstPayoutPeriod(movement) ?? payrollSecondPayoutPeriod(movement);
      // A blank entry on the agreed final pay date can establish the month
      // only when it completes the approved accrual down to the kopeck.
      const scheduled = dated ?? (!movement.comment.trim() && approvedMinor && accrued + movement.amountMinor === approvedMinor
        && payrollPaymentDateColumn(period, movement.date) === 'second' ? period : null);
      if (!month && !scheduled) return null;
      const year = match?.[2] ? Number(match[2]) : Number(movement.date.slice(0,4)) - (month > Number(movement.date.slice(5,7)) ? 1 : 0);
      const key = scheduled ?? `${year}-${String(month).padStart(2,'0')}`;
      buckets.set(key, (buckets.get(key) ?? 0) + movement.amountMinor);
      if (key === period) {
        accrued += movement.amountMinor;
        currentMovementKeys.push(movement.key);
      }
    } else if (movement.sign === 1 && movement.kind === 'cash_expense') {
      const doc = matched.get(movement);
      if (!doc) return null;
      const payment = payrollPaymentMonth(employee, doc);
      const explicitPeriod = doc.advancePeriod ?? (payment?.basis === 'document' ? payment.period : null);
      if (doc.comment.trim() && !explicitPeriod) return null;
      let rest = movement.amountMinor, forPeriod = 0;
      // Confirmed payroll months take priority over the sequence of old debts.
      const keys = explicitPeriod ? [explicitPeriod] : [...buckets.keys()].sort();
      for (const key of keys) {
        const take = explicitPeriod ? rest : Math.min(rest, Math.max(0,buckets.get(key) ?? 0));
        buckets.set(key,(buckets.get(key) ?? 0)-take);
        paid.set(key,(paid.get(key) ?? 0)+take);
        rest -= take;
        if (key === period) forPeriod += take;
        if (!rest) break;
      }
      if (rest) {
        // A standard first/second issue may precede its accrual, after any
        // older open amounts have been cleared.
        if (payment?.basis !== 'schedule' || payment.period < period) return null;
        buckets.set(payment.period, (buckets.get(payment.period) ?? 0) - rest);
        paid.set(payment.period, (paid.get(payment.period) ?? 0) + rest);
        if (payment.period === period) forPeriod += rest;
      }
      if (forPeriod) currentDocuments.push({key:doc.key,amount:forPeriod/100});
      if (doc.advancePeriod === period) advances += forPeriod;
    } else return null;
  }
  const amounts = [...buckets];
  const closing = amounts.reduce((sum, [, value]) => sum + value, 0);
  if (accrued <= 0 || closing !== totalDebtMinor - totalCreditMinor
    || amounts.some(([month, value]) => month <= period && value < 0)) return null;
  return { remaining: (buckets.get(period) ?? 0)/100, accrued: accrued/100,
    paid: (paid.get(period) ?? 0)/100, advances: advances/100,
    olderDebt: [...buckets].reduce((s,[key,v]) => s+(key < period ? v : 0),0)/100, currentDocuments, currentMovementKeys };
}
