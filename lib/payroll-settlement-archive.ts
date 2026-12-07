import { createHash } from 'node:crypto';
import { payrollLedgerAccrualPeriod, payrollFirstPayoutPeriod, payrollSecondPayoutPeriod } from './payroll-one-c-ledger';
import { approvedCashRemainingMinor, paymentCardSummary, payrollPlanSource, verifiedHistoricalPayrollRemainingMinor, type Evidence } from './payroll-payment-summary';
import { buildEmployeePaymentPlan, cashPayrollAccrualMinor, displayedPayrollPayout, FIRST_PLANNED_PERIOD,
  monthlyPayrollRemainingMinor, nextPayrollDate, usesExactPayrollPayout, type PayrollPlanInput } from './payroll-upcoming-plan';
import { PAYROLL_PAYOUT_TOLERANCE_MINOR, payrollSettlementDetail, postedPayrollRemainingMinor, type PayrollSettlementDetail } from './payroll-settlement-tolerance';
import type { ZalinaAgreementRead } from './payroll-zalina-agreement';

export type PayrollSettlementEvidence = Evidence & { agreement?: ZalinaAgreementRead | null };
export type AdminPayrollSettlement = PayrollSettlementEvidence & {
  archive?: PayrollSettlementArchiveStatus | null;
  canArchive?: boolean;
  archivedRows?: ArchivedPayrollRow[];
  settlementComparison?: PayrollSettlementComparison;
  settlementDetails?: PayrollSettlementDetail[];
  settlementBlocked?: string[];
  automaticCloseHold?: PayrollAutomaticCloseHold;
  archiveSourceUnavailable?: boolean;
};

export type SavedAdminPayrollPayments = {
  evidence: AdminPayrollSettlement | null;
  approvedPlan?: {
    periodKey: string;
    runId: number;
    verifiedThrough?: string;
    accruals: Omit<PayrollPlanInput, 'documents'>[];
  };
};
export type PayrollSettlementArchiveStatus = {
  status: 'archived' | 'changed';
  revision: number;
  sealedAt: string;
  reviewedAt: string;
  auditFailedAt?: string;
  automatically?: boolean;
};
export type ArchivedPayrollRow = { name: string; paidMinor: number; advanceMinor: number; remainingMinor: number | null; priorCreditMinor?: number };
export type PayrollAutomaticCloseHold =
  | { reason: 'no-final' | 'source-incomplete' | 'unreconciled' | 'amount-mismatch' | 'awaiting-posting' | 'payout-date' | 'no-payments' | 'awaiting-check' }
  | { reason: 'remaining'; amountMinor: number };
const recorder = (key: string) => key.slice(0, key.lastIndexOf(':'));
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

function verifiedSettlementBalances({ ledger, balance }: PayrollSettlementEvidence) {
  if (!ledger?.allocationEvidence || ledger.dateTo !== balance.asOf) return false;
  const totals = new Map<string, number>();
  function add(row: { organizationRef: string; employeeRef: string }, amount: number) {
    const key = [row.organizationRef.toLowerCase(), row.employeeRef.toLowerCase()].join(':');
    totals.set(key, (totals.get(key) ?? 0) + amount);
  }
  for (const row of ledger.allocationEvidence.opening) add(row, row.signedMinor);
  for (const row of ledger.allocationEvidence.movements) add(row, row.sign * row.amountMinor);
  for (const row of balance.rows) add(row, -row.signedMinor);
  return [...totals.values()].every(total => total === 0);
}

export function inspectPayrollSettlement(evidence: PayrollSettlementEvidence, accruals: Omit<PayrollPlanInput, 'documents'>[], tolerance = false, recurring = tolerance) {
  const { periodKey: period, cash, ledger, agreement } = evidence;
  const names = accruals.map(row => row.name);
  const rows: PayrollArchiveRow[] = [];
  const documentsByKey = new Map([...cash.documents, ...(evidence.previousMonth?.cash.documents ?? [])].map(doc => [doc.key, doc]));
  const usedKeys = new Set<string>();
  const blocked: string[] = [];
  const balancesMatch = !tolerance || verifiedSettlementBalances(evidence);
  let unreconciled = !balancesMatch;
  let exactDisbursement = true;
  let awaitingPosting = false;
  const matchedInstallments = new Set<string>();
  const earlierReceipts = new Set<string>();
  const earlierCashMovements = new Set<string>();
  const settlementDetails: PayrollSettlementDetail[] = [];
  for (const accrual of accruals) {
    const name = accrual.name;
    const summary = paymentCardSummary(evidence, name, names, accrual);
    if (!summary || summary.unassigned || summary.reconciliationIssue) {
      unreconciled = true;
      blocked.push(name);
      continue;
    }
    if (recurring) for (const document of summary.documents) {
      const assignment = summary.assignments.get(document.key);
      if (assignment && assignment.period < period) {
        earlierReceipts.add(document.key);
        earlierCashMovements.add([document.employeeRef.toLowerCase(), recorder(document.key), document.documentDate].join(':'));
      }
    }
    const plan = period >= FIRST_PLANNED_PERIOD
      ? buildEmployeePaymentPlan({ ...accrual, ...payrollPlanSource(summary) }, period, agreement ?? null, cash.dateTo) : null;
    const planned = plan ? monthlyPayrollRemainingMinor(plan)
      : tolerance ? null : verifiedHistoricalPayrollRemainingMinor(summary, accrual, period);
    const approved = cashPayrollAccrualMinor(accrual);
    const paidMinor = Math.round(summary.periodPaid * 100);
    const rounded = displayedPayrollPayout(approved, usesExactPayrollPayout(accrual.name, period)) ?? approved;
    const detail = tolerance ? payrollSettlementDetail(accrual, summary, plan, period) : null;
    if (detail) settlementDetails.push(detail);
    if (recurring) {
      for (const key of summary.postedInstallments?.matched.keys() ?? []) matchedInstallments.add(key);
      for (const key of summary.monthly?.currentMovementKeys ?? []) matchedInstallments.add(key);
    }
    const needsPosting = tolerance && !detail?.final && (approved > 0 || paidMinor > 0);
    if (needsPosting) awaitingPosting = true;
    const payoutDifference = detail?.payoutDifferenceMinor;
    const payoutWithinTolerance = payoutDifference !== undefined && paidMinor > 0 && Math.abs(payoutDifference) <= PAYROLL_PAYOUT_TOLERANCE_MINOR;
    const disbursementMismatch = tolerance ? Boolean(detail?.final && (detail.needsReview || !payoutWithinTolerance && payoutDifference !== undefined && payoutDifference < 0))
      : paidMinor !== Math.min(approved, rounded);
    if (disbursementMismatch) exactDisbursement = false;
    const remainingMinor = payoutWithinTolerance ? 0 : postedPayrollRemainingMinor(detail, summary.priorCreditMinor)
      ?? (tolerance ? planned
        : planned === null ? null : Math.max(planned, approvedCashRemainingMinor(accrual, summary.periodPaid, period, summary.priorCreditMinor)));
    const allocated = summary.monthly ? summary.monthly.currentDocuments
      : summary.documents.filter(doc => summary.assignments.get(doc.key)?.period === period);
    let duplicate = false;
    const receipts = allocated.map(doc => {
      if (usedKeys.has(doc.key)) duplicate = true;
      usedKeys.add(doc.key);
      const rawAmount = summary.monthly ? doc.amount : summary.assignments.get(doc.key)?.allocatedAmount ?? doc.amount;
      const short = Math.round(rawAmount * 100);
      return { key: doc.key, amountMinor: short,
        advanceMinor: Math.min(short, Math.round((summary.assignments.get(doc.key)?.advance ?? 0) * 100)) };
    }).sort(keyOrder);
    rows.push({ name, paidMinor: Math.round(summary.periodPaid * 100),
      advanceMinor: Math.round(summary.advances * 100), remainingMinor, receipts,
      ...(summary.priorCreditMinor ? { priorCreditMinor: summary.priorCreditMinor } : {}) });
    const ambiguous = remainingMinor === null || duplicate
      || receipts.reduce((sum, receipt) => sum + receipt.amountMinor, 0) !== Math.round(summary.periodPaid * 100);
    if (ambiguous) unreconciled = true;
    if (remainingMinor !== 0 || ambiguous || needsPosting || tolerance && disbursementMismatch) blocked.push(name);
  }
  // Compare only evidence belonging to this payroll month, not an all-period
  // balance that will naturally change as later months are paid.
  const documents = [...usedKeys].sort().map(key => documentsByKey.get(key));
  const movements = (ledger?.allocationEvidence?.movements ?? []).filter(row =>
    matchedInstallments.has(row.key) || payrollLedgerAccrualPeriod(row) === period || (row.sign === -1 && payrollFirstPayoutPeriod(row) === period)).sort(keyOrder);
  // The next month reuses this calendar slice. A change to an early advance
  // for that next month must also invalidate the saved slice.
  const calendar = calendarPayrollEvidence(evidence);
  // A calendar slice also carries advances into the next cycle. Preserve
  // ambiguous and future cash, but do not make an earlier month's identified
  // documents part of this month's archive fingerprint.
  const calendarCash = calendar?.cash.documents.filter(row => !earlierReceipts.has(row.key)).sort(keyOrder);
  const calendarLedger = calendar?.ledger.allocationEvidence?.movements.filter(row => {
    if (!recurring) return true;
    if (row.kind === 'cash_expense') return !earlierCashMovements.has([row.employeeRef, recorder(row.key), row.date].join(':'));
    const allocation = payrollLedgerAccrualPeriod(row) ?? payrollFirstPayoutPeriod(row) ?? payrollSecondPayoutPeriod(row);
    return !allocation || allocation >= period;
  }).sort(keyOrder);
  const opening = calendar?.ledger.allocationEvidence?.opening.slice().sort((a, b) =>
    (a.employeeRef + ':' + a.organizationRef).localeCompare(b.employeeRef + ':' + b.organizationRef));
  const hash = createHash('sha256').update(JSON.stringify({ rows, documents, movements, calendarCash, calendarLedger, opening })).digest('hex');
  const complete = balancesMatch && names.length > 0 && blocked.length === 0 && rows.length === names.length;
  // An explicitly attributed receipt without a matched employee needs a human review.
  const scheduledDates = new Set([nextPayrollDate(period, 1), nextPayrollDate(period, 16)]);
  const unresolvedReceipt = [...documentsByKey.values()].some(doc => {
    if (usedKeys.has(doc.key)) return false;
    const explicitlyOurs = doc.advancePeriod === period
      || new RegExp(`^(?:зарплата|заработная плата) за ${period.replace('-', '[-.]')}[.]?$`, 'iu').test(doc.comment.trim());
    return explicitlyOurs || (!doc.identityConfirmed && !doc.comment.trim() && scheduledDates.has(doc.documentDate));
  });
  const remainingMinor = rows.reduce((sum, row) => sum + (row.remainingMinor ?? 0), 0);
  const automaticCloseHold: PayrollAutomaticCloseHold | undefined = !calendar ? { reason: 'source-incomplete' }
    : unreconciled || unresolvedReceipt ? { reason: 'unreconciled' }
      : remainingMinor > 0 ? { reason: 'remaining', amountMinor: remainingMinor }
        : !exactDisbursement ? { reason: 'amount-mismatch' }
          : awaitingPosting ? { reason: 'awaiting-posting' }
            : !rows.some(row => row.paidMinor > 0) ? { reason: 'no-payments' }
              : tolerance && cash.dateTo <= nextPayrollDate(period, 16) ? { reason: 'payout-date' } : undefined;
  return { rows, blocked, hash, complete, settlementDetails, automaticCloseHold,
    safeForAutomaticClose: complete && !automaticCloseHold };

}

type ComparedAmounts = Pick<ArchivedPayrollRow, 'paidMinor' | 'advanceMinor' | 'remainingMinor'>;
export type PayrollSettlementComparison = {
  checkedAt: string;
  rows: {
    name: string;
    before: ComparedAmounts | null;
    current: ComparedAmounts | null;
    receipts: { key: string; number: string; beforeMinor: number | null; currentMinor: number | null; advanceChanged: boolean; detailsChanged: boolean }[];
  }[];
};

export function compareArchivedPayrollSettlement(
  before: readonly (ArchivedPayrollRow & { receipts?: PayrollArchiveRow['receipts'] })[],
  beforeEvidence: PayrollSettlementEvidence,
  current: readonly PayrollArchiveRow[],
  liveEvidence: PayrollSettlementEvidence,
): PayrollSettlementComparison {
  const previousByName = new Map(before.map(row => [row.name, row]));
  const currentByName = new Map(current.map(row => [row.name, row]));
  const oldDocuments = new Map([
    ...beforeEvidence.cash.documents, ...(beforeEvidence.previousMonth?.cash.documents ?? []),
  ].map(doc => [doc.key, doc]));
  const newDocuments = new Map([
    ...liveEvidence.cash.documents, ...(liveEvidence.previousMonth?.cash.documents ?? []),
  ].map(doc => [doc.key, doc]));
  const rows: PayrollSettlementComparison['rows'] = [];
  for (const name of new Set([...previousByName.keys(), ...currentByName.keys()])) {
    const previous = previousByName.get(name);
    const now = currentByName.get(name);
    const receipts: PayrollSettlementComparison['rows'][number]['receipts'] = [];
    if (previous?.receipts && now) {
      const oldByKey = new Map(previous.receipts.map(row => [row.key, row]));
      const newByKey = new Map(now.receipts.map(row => [row.key, row]));
      for (const key of new Set([...oldByKey.keys(), ...newByKey.keys()])) {
        const old = oldByKey.get(key);
        const fresh = newByKey.get(key);
        const amountBefore = old?.amountMinor ?? null;
        const amountNow = fresh?.amountMinor ?? null;
        const advanceChanged = Boolean(old && fresh && old.advanceMinor !== fresh.advanceMinor);
        const oldDocument = oldDocuments.get(key);
        const newDocument = newDocuments.get(key);
        const detailsChanged = Boolean(oldDocument && newDocument
          && (oldDocument.documentNumber !== newDocument.documentNumber || oldDocument.documentDate !== newDocument.documentDate
            || oldDocument.comment !== newDocument.comment));
        if (amountBefore !== amountNow || advanceChanged || detailsChanged) {
          receipts.push({ key, number: newDocument?.documentNumber ?? oldDocument?.documentNumber ?? 'Номер недоступен',
            beforeMinor: amountBefore, currentMinor: amountNow, advanceChanged, detailsChanged });
        }
      }
    }
    if (!previous || !now || previous.paidMinor !== now.paidMinor || previous.advanceMinor !== now.advanceMinor
        || previous.remainingMinor !== now.remainingMinor || receipts.length) {
      const amounts = (row?: ArchivedPayrollRow) => row
        ? { paidMinor: row.paidMinor, advanceMinor: row.advanceMinor, remainingMinor: row.remainingMinor } : null;
      rows.push({ name, before: amounts(previous), current: amounts(now), receipts });
    }
  }
  return { checkedAt: liveEvidence.cash.checkedAt, rows };
}
