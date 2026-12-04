import { createHash } from 'node:crypto';
import { payrollLedgerAccrualPeriod, payrollFirstPayoutPeriod } from './payroll-one-c-ledger';
import { approvedCashRemainingMinor, paymentCardSummary, payrollPlanSource, verifiedHistoricalPayrollRemainingMinor, type Evidence } from './payroll-payment-summary';
import { buildEmployeePaymentPlan, FIRST_PLANNED_PERIOD, monthlyPayrollRemainingMinor, type PayrollPlanInput } from './payroll-upcoming-plan';
import type { ZalinaAgreementRead } from './payroll-zalina-agreement';

export type PayrollSettlementEvidence = Evidence & { agreement?: ZalinaAgreementRead | null };
export type PayrollSettlementArchiveStatus = {
  status: 'archived' | 'changed';
  revision: number;
  sealedAt: string;
  reviewedAt: string;
  auditFailedAt?: string;
};
export type ArchivedPayrollRow = { name: string; paidMinor: number; advanceMinor: number; remainingMinor: number | null; priorCreditMinor?: number };
type PayrollArchiveRow = ArchivedPayrollRow & { receipts: Array<{ key: string; amountMinor: number; advanceMinor: number }> };

export function payrollCalendarMonth(period: string) {
  const [year, month] = period.split('-').map(Number);
  return { from: period + '-01', to: new Date(Date.UTC(year, month, 0)).toISOString().slice(0, 10),
    previous: new Date(Date.UTC(year, month - 2, 1)).toISOString().slice(0, 7) };
}

const keyOrder = <T extends { key: string }>(a: T, b: T) => a.key.localeCompare(b.key);

export function calendarPayrollEvidence(evidence: PayrollSettlementEvidence): Evidence['previousMonth'] {
  const { from, to } = payrollCalendarMonth(evidence.periodKey);
  const { cash, ledger } = evidence;
  if (!ledger?.allocationEvidence || cash.dateFrom !== from || ledger.dateFrom !== from
    || cash.dateTo < to || ledger.dateTo < to) return undefined;
  const movements = ledger.allocationEvidence.movements.filter(row => row.date <= to);
  return {
    cash: { ...cash, dateTo: to, documents: cash.documents.filter(row => row.documentDate <= to) },
    ledger: { ...ledger, dateTo: to, movementCount: movements.length,
      allocationEvidence: { opening: ledger.allocationEvidence.opening, movements } },
  };
}

export function inspectPayrollSettlement(evidence: PayrollSettlementEvidence, accruals: Omit<PayrollPlanInput, 'documents'>[]) {
  const { periodKey: period, cash, ledger, agreement } = evidence;
  const names = accruals.map(row => row.name);
  const rows: PayrollArchiveRow[] = [];
  const documentsByKey = new Map([...cash.documents, ...(evidence.previousMonth?.cash.documents ?? [])].map(doc => [doc.key, doc]));
  const usedKeys = new Set<string>();
  const blocked: string[] = [];
  for (const accrual of accruals) {
    const name = accrual.name;
    const summary = paymentCardSummary(evidence, name, names, accrual);
    if (!summary || summary.unassigned || summary.reconciliationIssue) {
      blocked.push(name);
      continue;
    }
    const plan = period >= FIRST_PLANNED_PERIOD
      ? buildEmployeePaymentPlan({ ...accrual, ...payrollPlanSource(summary) }, period, agreement ?? null, cash.dateTo) : null;
    const planned = plan ? monthlyPayrollRemainingMinor(plan) : verifiedHistoricalPayrollRemainingMinor(summary, accrual, period);
    const remainingMinor = planned === null ? null : Math.max(planned,
      approvedCashRemainingMinor(accrual, summary.periodPaid, period, summary.priorCreditMinor));
    const allocated = summary.monthly ? summary.monthly.currentDocuments
      : summary.documents.filter(doc => summary.assignments.get(doc.key)?.period === period);
    let duplicate = false;
    const receipts = allocated.map(doc => {
      if (usedKeys.has(doc.key)) duplicate = true;
      usedKeys.add(doc.key);
      const short = Math.round(doc.amount * 100);
      return { key: doc.key, amountMinor: short,
        advanceMinor: Math.min(short, Math.round((summary.assignments.get(doc.key)?.advance ?? 0) * 100)) };
    }).sort(keyOrder);
    rows.push({ name, paidMinor: Math.round(summary.periodPaid * 100),
      advanceMinor: Math.round(summary.advances * 100), remainingMinor, receipts,
      ...(summary.priorCreditMinor ? { priorCreditMinor: summary.priorCreditMinor } : {}) });
    if (remainingMinor !== 0 || duplicate
      || receipts.reduce((sum, receipt) => sum + receipt.amountMinor, 0) !== Math.round(summary.periodPaid * 100)) blocked.push(name);
  }
  // Compare only evidence belonging to this payroll month, not an all-period
  // balance that will naturally change as later months are paid.
  const documents = [...usedKeys].sort().map(key => documentsByKey.get(key));
  const movements = (ledger?.allocationEvidence?.movements ?? []).filter(row =>
    payrollLedgerAccrualPeriod(row) === period || (row.sign === -1 && payrollFirstPayoutPeriod(row) === period)).sort(keyOrder);
  // The next month reuses this calendar slice. A change to an early advance
  // for that next month must also invalidate the saved slice.
  const calendar = calendarPayrollEvidence(evidence);
  const calendarCash = calendar?.cash.documents.slice().sort(keyOrder);
  const calendarLedger = calendar?.ledger.allocationEvidence?.movements.slice().sort(keyOrder);
  const opening = calendar?.ledger.allocationEvidence?.opening.slice().sort((a, b) =>
    (a.employeeRef + ':' + a.organizationRef).localeCompare(b.employeeRef + ':' + b.organizationRef));
  const hash = createHash('sha256').update(JSON.stringify({ rows, documents, movements, calendarCash, calendarLedger, opening })).digest('hex');
  return { rows, blocked, hash, complete: names.length > 0 && blocked.length === 0 && rows.length === names.length };
}
