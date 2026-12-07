import { FILM_PERSONAL_RECIPIENT_REF, FILM_TRAINEE_NAME, isTimurOctoberPersonalReceipt, timurNovemberAdvanceSplit } from './payroll-trainee';
import { MUHAMED_ONE_C_REF, MUHAMED_PAYROLL_NAME } from './payroll-payment-breakdown';
import { buildEmployeePaymentPlan, cashPayrollAccrualMinor, displayedPayrollPayout, inferPayrollPlanInstallments, nextPayrollDate, usesExactPayrollPayout, type PayrollPlanInput } from './payroll-upcoming-plan';
import { employeeSalaryBalance, type PayrollBalanceRead } from './payroll-one-c-balances';
import { resolvePayrollSettlementIdentities, type PayrollCashRead } from './payroll-one-c-payments';
import { isFullSalaryLedgerPosting, isTimurOctoberPersonalPosting, payrollLedgerAccrualPeriod, payrollPostedAccrual, payrollPostedComponents, payrollPostedFirstPayout, payrollPostedMuhamedNovember, type PayrollLedgerRead } from './payroll-one-c-ledger';
import { oldestPayrollDebt } from './payroll-oldest-debt';
import { FIRST_INFERRED_PAYROLL_PERIOD, reconcilePayrollPayments, type PayrollReceiptMonthChoice } from './payroll-payment-allocation';
import { FILM_NOVEMBER_CREDIT_PERIOD, FILM_PERSONAL_FROM, roundFilmNovemberAdvanceMinor } from './payroll-trainee';
import { resolveTimurNovemberPosting, timurNovemberPostedDebt } from './payroll-timur-settlement';

type Accrual = Omit<PayrollPlanInput, 'documents'>;
export type Evidence = { periodKey: string; balance: PayrollBalanceRead; cash: PayrollCashRead; ledger?: PayrollLedgerRead;
  previousMonth?: { cash: PayrollCashRead; ledger: PayrollLedgerRead };
  timurNovemberAccrual?: Accrual;
  receiptMonthChoices?: PayrollReceiptMonthChoice[];
};

function previousPayrollCredit(data: Evidence, employee: string, refs: readonly string[]) {
  if (employee !== FILM_TRAINEE_NAME || data.periodKey !== FILM_NOVEMBER_CREDIT_PERIOD) return 0;
  const previous = data.previousMonth;
  const prior = data.timurNovemberAccrual;
  if (!previous || previous.cash.dateFrom !== `${FILM_PERSONAL_FROM}-01` || prior?.name !== employee
    || !prior.approvedAccrual || !previous.ledger.allocationEvidence || !data.ledger?.allocationEvidence) return 0;
  const period = FILM_PERSONAL_FROM;
  // The next settlement cycle must not change the previous month's credit.
  const nextCycle = nextPayrollDate(data.periodKey, 1);
  const cash = { ...data.cash, dateFrom: previous.cash.dateFrom,
    documents: [...previous.cash.documents, ...data.cash.documents.filter(doc => doc.documentDate < nextCycle)] };
  const movements = [...previous.ledger.allocationEvidence.movements,
    ...data.ledger.allocationEvidence.movements.filter(row => row.date < nextCycle)];
  const approvedMinor = cashPayrollAccrualMinor(prior);
  const ledger = resolveTimurNovemberPosting({ ...data.ledger, dateFrom: previous.ledger.dateFrom, movementCount: movements.length,
    allocationEvidence: { opening: previous.ledger.allocationEvidence.opening, movements } }, refs, approvedMinor);
  const postedDebt = timurNovemberPostedDebt(cash, ledger, refs, approvedMinor);
  if (postedDebt) return postedDebt.debtMinor;
  const postedFirstPayout = payrollPostedFirstPayout(ledger, refs, period);
  const postedInstallments = inferPayrollPlanInstallments(prior, period, ledger, refs, postedFirstPayout);
  const accruedInOneC = payrollPostedAccrual(ledger, [...refs], period);
  const accruedMinor = Math.max(approvedMinor, Math.round((accruedInOneC ?? 0) * 100));
  // Resolve has already verified the single permitted pair of 1C recipients.
  const reconciled = reconcilePayrollPayments(employee, refs, cash, ledger, postedInstallments.matched,
    { approvedAccrual: { period, amountMinor: accruedMinor }, approvedRecipientPair: refs.length === 2 });
  if (!reconciled.complete) return 0;
  const documents = cash.documents.filter(doc => reconciled.parts.get(doc.key)?.period === period);
  const plan = buildEmployeePaymentPlan({ ...prior, documents, assignments: reconciled.parts, postedFirstPayout, postedInstallments },
    period, null, cash.dateTo);
  const paidMinor = documents.reduce((sum, document) => sum + Math.round(document.amount * 100), 0);
  const overpayment = plan.reasons.length ? 0 : Math.max(0, Math.min(plan.transferableOverpayment, paidMinor - accruedMinor));
  const advancesMinor = documents.reduce((sum, document) => sum + Math.round((reconciled.parts.get(document.key)?.advance ?? 0) * 100), 0);
  return advancesMinor >= overpayment ? roundFilmNovemberAdvanceMinor(employee, period, overpayment) : 0;
}
export function paymentCardSummary(data: Evidence | null, employee: string, names: string[], plan?: Omit<PayrollPlanInput, 'documents'>) {
  if (!data) return null;
  const prior = data.previousMonth;
  const priorEmployees = prior ? [...prior.ledger.employees, ...prior.cash.documents.filter(doc => doc.identityConfirmed)] : [];
  const refs = resolvePayrollSettlementIdentities(employee, names, data.periodKey, data.cash, data.balance, data.ledger?.employees, priorEmployees);
  // Single-recipient employees keep the original helper path unchanged.
  const identity = refs?.length === 1 ? refs[0] : refs;
  const balance = employeeSalaryBalance(data.balance, identity);
  if (!refs || !identity || !balance) return null;
  const novemberPlan = data.periodKey === FILM_PERSONAL_FROM ? plan : data.timurNovemberAccrual;
  const ledger = data.ledger && employee === FILM_TRAINEE_NAME && novemberPlan?.approvedAccrual
    ? resolveTimurNovemberPosting(data.ledger, refs, cashPayrollAccrualMinor(novemberPlan)) : data.ledger;
  const currentDocuments = data.cash.documents.filter(d => d.identityConfirmed && refs.includes(d.employeeRef.toLowerCase()));
  const approvedAccrual = plan?.approvedAccrual ? { period: data.periodKey, amountMinor: cashPayrollAccrualMinor(plan) } : undefined;
  const oldestDebt = refs.length === 1 ? oldestPayrollDebt(employee, refs[0], data.periodKey, data.ledger, data.cash, balance.remainingMinor, balance.creditMinor, approvedAccrual?.amountMinor) : null;
  const postedFirstPayout = payrollPostedFirstPayout(ledger, refs, data.periodKey);
  const receiptMonthChoices = data.receiptMonthChoices?.length ? new Map(data.receiptMonthChoices.map(choice => [choice.receiptKey, choice])) : undefined;
  const previous = data.previousMonth;
  const previousReconciliation = previous && reconcilePayrollPayments(employee, refs, previous.cash, previous.ledger,
    undefined, { forwardTo: data.periodKey, receiptMonthChoices });
  const previousParts = new Map(previousReconciliation?.parts);
  const transferredAdvance = employee === FILM_TRAINEE_NAME && data.periodKey === FILM_NOVEMBER_CREDIT_PERIOD
    && previousReconciliation?.cashMatched ? previous?.cash.documents.find(doc => refs.includes(doc.employeeRef.toLowerCase())
      && timurNovemberAdvanceSplit(doc)) : undefined;
  const transferredAdvanceMinor = transferredAdvance ? Math.round(timurNovemberAdvanceSplit(transferredAdvance)!.december * 100) : 0;
  const priorCreditMinor = transferredAdvanceMinor || previousPayrollCredit(data, employee, refs);
  const postedInstallments = plan ? inferPayrollPlanInstallments(plan, data.periodKey, ledger, refs, postedFirstPayout, priorCreditMinor) : undefined;
  const previousAdvances = previous?.cash.documents.filter(document => {
    const part = previousParts?.get(document.key);
    return part?.period === data.periodKey && part.advance > 0;
  }) ?? [];
  const previousAdvanceMinor = previousAdvances.reduce((sum, document) =>
    sum + Math.round((previousParts?.get(document.key)?.advance ?? 0) * 100), 0);
  const carriedAdvance = previousAdvanceMinor ? { period: data.periodKey, amountMinor: previousAdvanceMinor } : undefined;
  const octoberReceipt = employee === FILM_TRAINEE_NAME && data.periodKey === '2026-10'
    && refs.includes(FILM_PERSONAL_RECIPIENT_REF) ? currentDocuments.find(isTimurOctoberPersonalReceipt) : undefined;
  const confirmedOctoberPosting = Boolean(octoberReceipt && data.ledger?.allocationEvidence?.movements.some(isTimurOctoberPersonalPosting));
  const reconcile = (recipients: string[], choices = receiptMonthChoices) => reconcilePayrollPayments(employee, recipients, data.cash, ledger, postedInstallments?.matched,
    { approvedAccrual, carriedAdvance, receiptMonthChoices: choices });
  // In the confirmed October transfer the old and personal 1C accounts must reconcile separately.
  const [reconciliation, secondAccount] = confirmedOctoberPosting && refs.length === 2
    ? refs.map(ref => reconcile([ref])) : [reconcile(refs)];
  const allocationIssues = new Map([...reconciliation.issues, ...(secondAccount?.issues ?? [])]);
  const clarifications = new Map([...(reconciliation.clarifications ?? []), ...(secondAccount?.clarifications ?? [])]);
  let historicalReceiptOutsidePeriod = false;
  if (data.periodKey < FIRST_INFERRED_PAYROLL_PERIOD && !secondAccount && reconciliation.cashMatched && reconciliation.issues.size === 1) {
    const receiptKey = reconciliation.issues.keys().next().value;
    const clarification = receiptKey === undefined ? undefined : reconciliation.clarifications?.get(receiptKey);
    const selection = clarification?.selection;
    if (receiptKey !== undefined && selection && clarification?.reason === 'period' && clarification.periods.length === 2
      && clarification.periods.every(month => month !== data.periodKey)) {
      // Check both possible months without assigning the receipt or suppressing its clarification.
      historicalReceiptOutsidePeriod = clarification.periods.every(month => {
        const choices = new Map(receiptMonthChoices);
        choices.set(receiptKey, { receiptKey, month, ...selection });
        const candidate = reconcile(refs, choices);
        return candidate.complete && currentDocuments.every(({ key }) => {
          const before = reconciliation.parts.get(key);
          const after = candidate.parts.get(key);
          return before?.period !== data.periodKey && after?.period !== data.periodKey
            || before?.period === after?.period && before?.allocatedAmount === after?.allocatedAmount && before?.advance === after?.advance;
        });
      });
    }
  }
  const reconciliationComplete = (reconciliation.complete || historicalReceiptOutsidePeriod) && (secondAccount?.complete ?? true);
  const documents = [...previousAdvances, ...(transferredAdvance ? [transferredAdvance] : []), ...currentDocuments];
  const assignments = new Map([...reconciliation.parts, ...(secondAccount?.parts ?? [])]);
  for (const document of previousAdvances) assignments.set(document.key, previousParts?.get(document.key) ?? null);
  const allocations = documents.map(document => ({document, parts: assignments.get(document.key)}));
  const hasReconciledAdvance = reconciliationComplete && allocations.some(({parts}) =>
    parts?.period === data.periodKey && parts.basis === 'inferred' && parts.advance > 0);
  const monthly = carriedAdvance || hasReconciledAdvance && !oldestDebt?.olderDebt ? null : oldestDebt;
  const advances = allocations.reduce((sum, {parts}) => sum + (parts?.period === data.periodKey ? Math.round(parts.advance * 100) : 0), 0) / 100;
  const periodPaid = allocations.reduce((sum, {document,parts}) => sum + (parts?.period === data.periodKey ? Math.round((parts.allocatedAmount ?? document.amount) * 100) : 0), 0) / 100;
  // The November posting used the full month for these two employees.
  // Do not assume the same meaning for later first-day postings.
  const firstPayoutIsMonthly = data.periodKey === '2026-11' && refs.length === 1
    && (employee === 'Даудова Татьяна' || employee === 'Тохов Астемир');
  const muhamedNovemberPosting = data.periodKey === '2026-11' && employee === MUHAMED_PAYROLL_NAME && identity === MUHAMED_ONE_C_REF
    ? payrollPostedMuhamedNovember(data.ledger) : null;
  const accruedInOneC = muhamedNovemberPosting ?? payrollPostedAccrual(ledger, identity, data.periodKey, firstPayoutIsMonthly);
  const postedComponents = payrollPostedComponents(data.ledger, refs, data.periodKey);
  const hasMonthlyPosting = (confirmedOctoberPosting && accruedInOneC === octoberReceipt?.amount)
    || muhamedNovemberPosting !== null || firstPayoutIsMonthly || Boolean(data.ledger?.allocationEvidence?.movements.some(row =>
    row.sign === -1 && refs.includes(row.employeeRef) && payrollLedgerAccrualPeriod(row) === data.periodKey
    && isFullSalaryLedgerPosting(row)));
  const verifiedRemaining = data.periodKey >= FIRST_INFERRED_PAYROLL_PERIOD && reconciliationComplete && accruedInOneC !== null
    ? Math.max(0, Math.round((accruedInOneC - periodPaid) * 100) / 100) : null;
  const reconciliationIssue = data.periodKey >= FIRST_INFERRED_PAYROLL_PERIOD ? reconciliation.sourceIssue : undefined;
  return { balance, documents, monthly, assignments, allocationIssues, clarifications, reconciliationIssue, verifiedRemaining,
    accruedInOneC, hasMonthlyPosting, postedComponents, postedFirstPayout, postedInstallments, reconciliationComplete: Boolean(monthly) || reconciliationComplete, priorCreditMinor,
    carriedReceiptsMatched: previousAdvances.length === 0 || previousReconciliation?.cashMatched === true,
    advances: monthly?.advances ?? advances, periodPaid: monthly?.paid ?? periodPaid,
    unassigned: monthly || historicalReceiptOutsidePeriod ? 0 : allocationIssues.size,
    paid: documents.reduce((s, d) => s + Math.round(d.amount * 100), 0) / 100 };
}


export function payrollPlanSource(summary: ReturnType<typeof paymentCardSummary> | undefined) {
  return {
    documents: summary?.documents ?? null,
    assignments: summary?.assignments,
    allocationIssues: summary?.allocationIssues,
    reconciliationIssue: summary?.reconciliationIssue,
    postedFirstPayout: summary?.postedFirstPayout,
    postedInstallments: summary?.monthly && summary.postedInstallments?.issues.length ? undefined : summary?.postedInstallments,
    priorCreditMinor: summary?.priorCreditMinor,
    allocatedAmounts: summary?.monthly ? new Map(summary.monthly.currentDocuments.map(item => [item.key, item.amount])) : undefined,
  };
}


export function approvedCashRemainingMinor(accrual: Accrual, paid: number, period: string, priorCreditMinor = 0) {
  const approved = cashPayrollAccrualMinor(accrual);
  const exact = usesExactPayrollPayout(accrual.name, period);
  const rounded = displayedPayrollPayout(approved, exact) ?? approved;
  const remaining = Math.max(0, Math.min(approved, rounded) - Math.round(paid * 100) - priorCreditMinor);
  return priorCreditMinor ? displayedPayrollPayout(remaining, exact) ?? remaining : remaining;
}

export function verifiedHistoricalPayrollRemainingMinor(summary: ReturnType<typeof paymentCardSummary>,
  accrual: Omit<PayrollPlanInput, 'documents'>, period: string) {
  if (!summary || summary.unassigned || summary.reconciliationIssue) return null;
  const fromOneC = summary.monthly?.remaining ?? summary.verifiedRemaining
    ?? (summary.reconciliationComplete && summary.accruedInOneC !== null
      ? Math.max(0, summary.accruedInOneC - summary.periodPaid) : null);
  if (fromOneC === null) return null;
  // A partial posted accrual can be fully paid before the approved salary is.
  return Math.max(Math.round(fromOneC * 100), approvedCashRemainingMinor(accrual, summary.periodPaid, period));
}
