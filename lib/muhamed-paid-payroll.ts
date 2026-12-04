import type { EmployeePayrollView } from './employee-payroll-view';
import { reconcilePayrollPayments } from './payroll-payment-allocation';
import { MUHAMED_ONE_C_REF, MUHAMED_PAYROLL_NAME, muhamedCurrentMonthIssue } from './payroll-payment-breakdown';
import type { PayrollCashRead } from './payroll-one-c-payments';
import type { PayrollLedgerRead } from './payroll-one-c-ledger';

export function hasMuhamedPaidPayroll(user: { id: number; payrollName?: string | null; portalArea?: string; role?: string; isActive?: boolean }) {
  // Verified account and explicit payroll binding. The name alone grants no access.
  return user.id === 11 && user.isActive === true && user.role === 'EMPLOYEE' && user.portalArea === 'WORKDAY'
    && user.payrollName?.trim() === MUHAMED_PAYROLL_NAME;
}

export function muhamedPaidPayrollView(month: string, accrued: number, cash: PayrollCashRead, ledger: PayrollLedgerRead,
  previous?: { cash: PayrollCashRead; ledger: PayrollLedgerRead }): EmployeePayrollView {
  const unavailable = { month, state: 'unavailable' as const };
  const refs = [MUHAMED_ONE_C_REF];
  const prior = previous && reconcilePayrollPayments(MUHAMED_PAYROLL_NAME, refs, previous.cash, previous.ledger, undefined, { forwardTo: month });
  if (prior?.sourceIssue || prior?.issues.size || (prior && !previous?.ledger.allocationEvidence)) return unavailable;
  const earlier = previous?.cash.documents.filter(doc => doc.employeeRef.toLowerCase() === MUHAMED_ONE_C_REF
    && prior?.parts.get(doc.key)?.period === month) ?? [];
  const personDocuments = cash.documents.filter(doc => doc.employeeRef.toLowerCase() === MUHAMED_ONE_C_REF);
  if (cash.dateFrom > `${month}-01` || ledger.dateFrom !== cash.dateFrom || ledger.dateTo !== cash.dateTo
    || !ledger.allocationEvidence || !Number.isFinite(accrued) || accrued < 0
    || personDocuments.some(doc => !doc.identityConfirmed || !Number.isFinite(doc.amount) || doc.amount <= 0)
    || new Set(personDocuments.map(doc => doc.key)).size !== personDocuments.length) return unavailable;
  const approvedAccrual = { period: month, amountMinor: Math.round(accrued * 100) };
  const earlierTotal = earlier.reduce((sum, doc) => sum + Math.round(doc.amount * 100), 0);
  const carriedAdvance = earlierTotal ? { period: month, amountMinor: earlierTotal } : undefined;
  const result = reconcilePayrollPayments(MUHAMED_PAYROLL_NAME, refs, cash, ledger, undefined, { approvedAccrual, carriedAdvance });
  if (result.sourceIssue || result.issues.size) return unavailable;
  const receipts = [...earlier, ...personDocuments].flatMap(doc => {
    const part = result.parts.get(doc.key) ?? prior?.parts.get(doc.key);
    return part?.period === month ? [{ date: doc.documentDate, amount: doc.amount,
      advance: part.advance > 0 && muhamedCurrentMonthIssue(doc) !== month }] : [];
  }).sort((a, b) => a.date.localeCompare(b.date));
  const paidMinor = receipts.reduce((total, item) => total + Math.round(item.amount * 100), 0);
  if (!Number.isSafeInteger(paidMinor) || paidMinor > approvedAccrual.amountMinor) return unavailable;
  return { month, state: 'confirmed', accrued, paid: paidMinor / 100,
    remaining: (approvedAccrual.amountMinor - paidMinor) / 100, receipts };
}
