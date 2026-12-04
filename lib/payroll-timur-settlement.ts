import { payrollLedgerAccrualPeriod, type PayrollLedgerRead } from './payroll-one-c-ledger';
import type { PayrollCashRead } from './payroll-one-c-payments';
import { reconcilePayrollPayments } from './payroll-payment-allocation';
import { displayedPayrollPayout, nextPayrollDate } from './payroll-upcoming-plan';
import { FILM_PERSONAL_FROM, FILM_TRAINEE_NAME } from './payroll-trainee';

const month = FILM_PERSONAL_FROM;

/** Timur's full November posting can be identified by the first payout date and approved amount. */
export function resolveTimurNovemberPosting(ledger: PayrollLedgerRead, refs: readonly string[], approvedMinor: number) {
  const evidence = ledger.allocationEvidence;
  if (!evidence || !approvedMinor) return ledger;
  const postings = evidence.movements.filter(row => refs.includes(row.employeeRef) && row.sign === -1
    && row.kind === 'asset_liability_movement');
  if (postings.some(row => payrollLedgerAccrualPeriod(row) === month)) return ledger;
  const onFirst = postings.filter(row => row.date === nextPayrollDate(month, 1));
  if (onFirst.length !== 1) return ledger;
  const [posting] = onFirst;
  if (!/^(?:ноябрь(?:\s+2026)?)?$/iu.test(posting.comment.trim())
    || posting.amountMinor !== approvedMinor && posting.amountMinor !== displayedPayrollPayout(approvedMinor, false)) return ledger;
  return { ...ledger, allocationEvidence: { ...evidence, movements: evidence.movements.map(row => row === posting
    ? { ...row, comment: 'зарплата за ноябрь 2026' } : row) } };
}

/** Reconcile the signed opening credit and all prior-period movements before carrying the verified debt. */
export function timurNovemberPostedDebt(cash: PayrollCashRead, ledger: PayrollLedgerRead, refs: readonly string[], approvedMinor: number) {
  const evidence = ledger.allocationEvidence;
  if (!evidence || !approvedMinor || ledger.dateFrom !== `${month}-01`
    || cash.documents.some(doc => refs.includes(doc.employeeRef.toLowerCase()) && !doc.identityConfirmed)) return null;
  const movements = evidence.movements.filter(row => refs.includes(row.employeeRef));
  const postings = movements.filter(row => row.sign === -1 && payrollLedgerAccrualPeriod(row) === month);
  if (postings.length !== 1) return null;
  const [posting] = postings;
  if (posting.amountMinor !== approvedMinor && posting.amountMinor !== displayedPayrollPayout(approvedMinor, false)) return null;

  const reconciliation = reconcilePayrollPayments(FILM_TRAINEE_NAME, refs, cash, ledger, undefined,
    { approvedAccrual: { period: month, amountMinor: posting.amountMinor }, approvedRecipientPair: refs.length === 2 });
  if (!reconciliation.complete) return null;
  let olderMinor = evidence.opening.filter(row => refs.includes(row.employeeRef)).reduce((sum, row) => sum + row.signedMinor, 0);
  for (const row of movements) {
    const period = row.sign === -1 ? payrollLedgerAccrualPeriod(row) : null;
    if (period && period < month) olderMinor -= row.amountMinor;
  }
  let paidMinor = 0;
  let advancesMinor = 0;
  for (const doc of cash.documents) {
    const part = reconciliation.parts.get(doc.key);
    if (!part) continue;
    if (part.period < month) olderMinor += Math.round(doc.amount * 100);
    if (part.period === month) {
      paidMinor += Math.round(doc.amount * 100);
      advancesMinor += Math.round(part.advance * 100);
    }
  }
  const excess = paidMinor - posting.amountMinor;
  if (!Number.isSafeInteger(olderMinor + excess) || olderMinor < 0 || excess < 0 || advancesMinor < excess) return null;
  return { paidMinor, debtMinor: olderMinor + excess };
}
