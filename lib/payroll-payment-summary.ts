import { cashPayrollAccrualMinor, inferPayrollPlanInstallments, type PayrollPlanInput } from './payroll-upcoming-plan';
import { employeeSalaryBalance, type PayrollBalanceRead } from './payroll-one-c-balances';
import { resolvePayrollSettlementIdentities, type PayrollCashRead } from './payroll-one-c-payments';
import { payrollPostedAccrual, payrollPostedFirstPayout, type PayrollLedgerRead } from './payroll-one-c-ledger';
import { oldestPayrollDebt } from './payroll-oldest-debt';
import { FIRST_INFERRED_PAYROLL_PERIOD, reconcilePayrollPayments } from './payroll-payment-allocation';
export type Evidence = { periodKey: string; balance: PayrollBalanceRead; cash: PayrollCashRead; ledger?: PayrollLedgerRead; previousMonth?: { cash: PayrollCashRead; ledger: PayrollLedgerRead } };
export function paymentCardSummary(data: Evidence | null, employee: string, names: string[], plan?: Omit<PayrollPlanInput, 'documents'>) {
  if (!data) return null;
  const refs = resolvePayrollSettlementIdentities(employee, names, data.periodKey, data.cash, data.balance, data.ledger?.employees);
  // Single-recipient employees keep the original helper path unchanged.
  const identity = refs?.length === 1 ? refs[0] : refs;
  const balance = employeeSalaryBalance(data.balance, identity);
  if (!refs || !identity || !balance) return null;
  const currentDocuments = data.cash.documents.filter(d => d.identityConfirmed && refs.includes(d.employeeRef.toLowerCase()));
  const oldestDebt = refs.length === 1 ? oldestPayrollDebt(employee, refs[0], data.periodKey, data.ledger, data.cash, balance.remainingMinor) : null;
  const postedFirstPayout = payrollPostedFirstPayout(data.ledger, refs, data.periodKey);
  const postedInstallments = plan ? inferPayrollPlanInstallments(plan, data.periodKey, data.ledger, refs, postedFirstPayout) : undefined;
  const approvedAccrual = plan?.approvedAccrual ? { period: data.periodKey, amountMinor: cashPayrollAccrualMinor(plan) } : undefined;
  const previous = data.previousMonth;
  const previousParts = previous && reconcilePayrollPayments(employee, refs, previous.cash, previous.ledger,
    undefined, { forwardTo: data.periodKey }).parts;
  const previousAdvances = previous?.cash.documents.filter(document => {
    const part = previousParts?.get(document.key);
    return part?.period === data.periodKey && part.advance > 0;
  }) ?? [];
  const previousAdvanceMinor = previousAdvances.reduce((sum, document) =>
    sum + Math.round((previousParts?.get(document.key)?.advance ?? 0) * 100), 0);
  const carriedAdvance = previousAdvanceMinor ? { period: data.periodKey, amountMinor: previousAdvanceMinor } : undefined;
  const reconciliation = reconcilePayrollPayments(employee, refs, data.cash, data.ledger, postedInstallments?.matched,
    { approvedAccrual, carriedAdvance });
  const documents = [...previousAdvances, ...currentDocuments];
  const assignments = new Map(reconciliation.parts);
  for (const document of previousAdvances) assignments.set(document.key, previousParts?.get(document.key) ?? null);
  const allocations = documents.map(document => ({document, parts: assignments.get(document.key)}));
  const hasReconciledAdvance = reconciliation.complete && allocations.some(({parts}) =>
    parts?.period === data.periodKey && parts.basis === 'inferred' && parts.advance > 0);
  const monthly = carriedAdvance || hasReconciledAdvance && !oldestDebt?.olderDebt ? null : oldestDebt;
  const advances = allocations.reduce((sum, {parts}) => sum + (parts?.period === data.periodKey ? Math.round(parts.advance * 100) : 0), 0) / 100;
  const periodPaid = allocations.reduce((sum, {document,parts}) => sum + (parts?.period === data.periodKey ? Math.round(document.amount * 100) : 0), 0) / 100;
  // The November posting used the full month for these two employees.
  // Do not assume the same meaning for later first-day postings.
  const firstPayoutIsMonthly = data.periodKey === '2026-11' && refs.length === 1
    && (employee === 'Даудова Татьяна' || employee === 'Тохов Астемир');
  const accruedInOneC = payrollPostedAccrual(data.ledger, identity, data.periodKey, firstPayoutIsMonthly);
  const verifiedRemaining = data.periodKey >= FIRST_INFERRED_PAYROLL_PERIOD && reconciliation.complete && accruedInOneC !== null
    ? Math.max(0, Math.round((accruedInOneC - periodPaid) * 100) / 100) : null;
  const reconciliationIssue = data.periodKey >= FIRST_INFERRED_PAYROLL_PERIOD ? reconciliation.sourceIssue : undefined;
  return { balance, documents, monthly, assignments, allocationIssues: reconciliation.issues, reconciliationIssue, verifiedRemaining,
    accruedInOneC, postedFirstPayout, postedInstallments,
    advances: monthly?.advances ?? advances, periodPaid: monthly?.paid ?? periodPaid, unassigned: monthly ? 0 : reconciliation.issues.size,
    paid: documents.reduce((s, d) => s + Math.round(d.amount * 100), 0) / 100 };
}
