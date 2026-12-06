import { getPrivatePayrollBinding } from './payroll-current-read';
import type { PayrollDirectoryUser } from './payroll-calculation-engine';
import type { PersonalPayrollRun } from './employee-payroll-read';
import { resolvePayrollSettlementIdentities, type PayrollCashRead } from './payroll-one-c-payments';
import type { PayrollLedgerRead } from './payroll-one-c-ledger';
import { payrollPostedAccrual, payrollLedgerAccrualPeriod, payrollPostedFirstPayout } from './payroll-one-c-ledger';
import { payrollPaymentMonth } from './payroll-settlement-month';
import { reconcilePayrollPayments } from './payroll-payment-allocation';
import { buildEmployeePaymentPlan, cashPayrollAccrualMinor, FIRST_PLANNED_PERIOD, inferPayrollPlanInstallments, monthlyPayrollRemainingMinor, type PayrollPlanInput } from './payroll-upcoming-plan';
import { paymentCardSummary, payrollPlanSource } from './payroll-payment-summary';
import type { ArchivedPayrollRow, PayrollSettlementEvidence } from './payroll-settlement-archive';
import { readZalinaAgreement, ZALINA_AGREEMENT_NAME } from './payroll-zalina-agreement';
import { FILM_NOVEMBER_CREDIT_PERIOD, FILM_PERSONAL_FROM, FILM_PERSONAL_RECIPIENT_REF, FILM_TRAINEE_NAME, isApprovedFilmRecipientPair,
  isConfirmedFilmLegacyRecipient, isFilmPersonalName, isTimurEarlyNovemberAdvance, roundFilmNovemberAdvanceMinor, timurNovemberAdvanceSplit } from './payroll-trainee';
import { resolveTimurNovemberPosting, timurNovemberPostedDebt } from './payroll-timur-settlement';
import { payrollSettlementDetail, verifiedPostedPayrollRemainingMinor } from './payroll-settlement-tolerance';

// Legacy FINAL rows lack userId. An explicit, unique ADMIN payrollName owns a
// named person's history; shared/reused trainee labels never grant access.
// This is a read projection only: immutable saved rows are not rebound in DB.
export function bindPersonalPayrollHistory(run: PersonalPayrollRun, users: PayrollDirectoryUser[], userId: number) {
  const name = getPrivatePayrollBinding(users, userId);
  const user = users.find(row => row.id === userId);
  const period = run.period.periodKey;
  const confirmedTimur = name === FILM_TRAINEE_NAME && user && isFilmPersonalName(user.name) && period >= FILM_PERSONAL_FROM;
  if (!name || !user || (!confirmedTimur && /стаж[её]р|тест|администратор/iu.test(name))
    || (user.payrollRuleFrom && period < user.payrollRuleFrom)
    || (user.payrollRuleThrough && period > user.payrollRuleThrough)) return null;
  const rows = run.employeeResults.filter(row => row.userId === userId || row.employeeName === name);
  if (rows.length !== 1 || rows[0].employeeName !== name
    || (rows[0].userId !== null && rows[0].userId !== userId)) return null;
  return { name, run: { ...run, employeeResults: [{ ...rows[0], userId }] } };
}

// Never net money between organizations, infer an earning month from ledger
// dates, or use an unmatched cash movement to manufacture a prior credit.
function earlierPayrollCreditMinor(period: string, name: string, ref: string, cash: PayrollCashRead, ledger: PayrollLedgerRead) {
  const evidence = ledger.allocationEvidence;
  if (!evidence || ledger.dateFrom !== cash.dateFrom) return null;
  const opening = evidence.opening.filter(row => row.employeeRef === ref);
  const movements = evidence.movements.filter(row => row.employeeRef === ref);
  if (new Set([...opening, ...movements].map(row => row.organizationRef)).size !== 1) return null;
  // 1C document-table row numbers and accounting-register line numbers are
  // different domains. Bind the unique document/person/date/amount, not line N.
  const recorder = (key: string) => key.includes(':') ? key.slice(0, key.lastIndexOf(':')) : key;
  const matchesCash = (document: PayrollCashRead['documents'][number], row: typeof movements[number]) =>
    document.employeeRef.toLowerCase() === ref && document.identityConfirmed
    && row.sign === 1 && row.kind === 'cash_expense'
    && recorder(document.key) === recorder(row.key) && document.documentDate === row.date
    && Math.round(document.amount * 100) === row.amountMinor;
  if (cash.documents.filter(document => document.employeeRef.toLowerCase() === ref).some(document =>
    movements.filter(row => matchesCash(document, row)).length !== 1)) return null;
  let credit = opening.reduce((sum, row) => sum + row.signedMinor, 0);
  const seen = new Set<string>();
  for (const row of movements) {
    if (seen.has(row.key) || !Number.isSafeInteger(row.amountMinor) || row.amountMinor < 0) return null;
    seen.add(row.key);
    if (row.sign === -1 && row.kind === 'asset_liability_movement') {
      const assigned = payrollLedgerAccrualPeriod(row);
      if (!assigned) return null;
      if (assigned < period) credit -= row.amountMinor;
    } else if (row.sign === 1 && row.kind === 'cash_expense') {
      const documents = cash.documents.filter(document => matchesCash(document, row));
      if (documents.length !== 1) return null;
      const assigned = payrollPaymentMonth(name, documents[0]);
      if (!assigned) return null;
      if (assigned.period < period) credit += row.amountMinor;
    } else return null;
    if (!Number.isSafeInteger(credit)) return null;
  }
  return Math.max(0, credit);
}

export type PersonalSettlement = { accrued: number; paid: number | null; remaining: number | null;
  reconciledAccrued?: number;
  paymentBasis?: 'statement'; creditedFromEarlier?: number; creditedToNextMonth?: number; confirmedAdvanceDebt?: number;
  remainingAdvanceDebt?: number; sourceFallback?: boolean; checkedAt?: string };

type ApprovedDebtPlan = Pick<PayrollPlanInput, 'name' | 'grossPay' | 'salaryType' | 'dayPay' | 'advance' | 'fixedDeduction' | 'partnerPaidAmount'>;

function confirmedAdvanceDebt(period: string, ref: string, cash: PayrollCashRead, ledger: PayrollLedgerRead, approved: ApprovedDebtPlan) {
  if (period < FIRST_PLANNED_PERIOD || !approved.salaryType
    || cash.documents.some(doc => doc.employeeRef.toLowerCase() === ref && !doc.identityConfirmed)) return 0;
  const postedFirstPayout = payrollPostedFirstPayout(ledger, [ref], period);
  const postedInstallments = inferPayrollPlanInstallments(approved, period, ledger, [ref], postedFirstPayout);
  const postedAccrual = payrollPostedAccrual(ledger, ref, period);
  const accrualMinor = Math.max(cashPayrollAccrualMinor(approved), Math.round((postedAccrual ?? 0) * 100));
  const reconciled = reconcilePayrollPayments(approved.name, [ref], cash, ledger, postedInstallments.matched,
    { approvedAccrual: { period, amountMinor: accrualMinor } });
  if (!reconciled.complete) return 0;
  const documents = cash.documents.filter(doc => reconciled.parts.get(doc.key)?.period === period);
  const paidMinor = documents.reduce((sum, doc) => sum + Math.round(doc.amount * 100), 0);
  if (paidMinor <= accrualMinor) return 0;
  const advances = documents.reduce((sum, doc) => sum + Math.round((reconciled.parts.get(doc.key)?.advance ?? 0) * 100), 0);
  const agreement = period === '2026-11' && approved.name === ZALINA_AGREEMENT_NAME ? readZalinaAgreement(cash) : null;
  const plan = buildEmployeePaymentPlan({ ...approved, documents, assignments: reconciled.parts, postedFirstPayout, postedInstallments,
    approvedAccrual: true, checkAdvanceDebt: true }, period, agreement, cash.dateTo);
  const debt = Math.min(paidMinor - accrualMinor, plan.transferableOverpayment);
  return !plan.reasons.length && advances >= debt ? debt / 100 : 0;
}

function projectFilmSettlement(period: string, cash: PayrollCashRead, ledger: PayrollLedgerRead, accrued: number,
  grossPay: number, novemberCredit?: number, novemberAccruedMinor?: number): PersonalSettlement {
  const pending = { accrued, paid: null, remaining: null };
  const rows = [...ledger.employees, ...cash.documents];
  const identified = (row: typeof rows[number]) => isConfirmedFilmLegacyRecipient(row) || isFilmPersonalName(row.employeeName);
  const matched = rows.filter(identified);
  const refs = [...new Set(matched.map(row => row.employeeRef.toLowerCase()))];
  if (!refs.length || (refs.length > 1 && !isApprovedFilmRecipientPair(matched, period))
    || rows.some(row => refs.includes(row.employeeRef.toLowerCase()) && !identified(row))) return pending;
  const approvedMinor = Math.round(grossPay * 100);
  const priorApproved = period === FILM_PERSONAL_FROM ? approvedMinor : novemberAccruedMinor;
  const resolvedLedger = priorApproved ? resolveTimurNovemberPosting(ledger, refs, priorApproved) : ledger;
  const postedDebt = period === FILM_PERSONAL_FROM ? timurNovemberPostedDebt(cash, resolvedLedger, refs, approvedMinor) : null;
  if (postedDebt) return { accrued, paid: postedDebt.paidMinor / 100, remaining: 0, paymentBasis: 'statement',
    ...(postedDebt.debtMinor ? { creditedToNextMonth: postedDebt.debtMinor / 100 } : {}) };
  const reconciled = reconcilePayrollPayments(FILM_TRAINEE_NAME, refs, cash, resolvedLedger, undefined,
    { approvedAccrual: { period, amountMinor: Math.round(grossPay * 100) }, approvedRecipientPair: refs.length === 2 });
  if (!reconciled.complete) return pending;
  const paidMinor = cash.documents.reduce((sum, document) => sum + (reconciled.parts.get(document.key)?.period === period
    ? Math.round(document.amount * 100) : 0), 0);
  const balance = Math.round(accrued * 100) - paidMinor;
  const overpayment = Math.max(0, paidMinor - Math.round(grossPay * 100));
  const advancesMinor = cash.documents.reduce((sum, document) => {
    const part = reconciled.parts.get(document.key);
    return sum + (part?.period === period ? Math.round(part.advance * 100) : 0);
  }, 0);
  const transferred = roundFilmNovemberAdvanceMinor(FILM_TRAINEE_NAME, period, overpayment);
  if (balance < 0 && (period !== FILM_PERSONAL_FROM || transferred !== -balance || advancesMinor < overpayment)) return pending;
  // When December closes, keep the same verified November advance in history.
  const previousDebt = period === FILM_NOVEMBER_CREDIT_PERIOD ? Math.round((novemberCredit ?? 0) * 100) : 0;
  const credit = Math.min(Math.max(0, balance), previousDebt);
  return { accrued, paid: paidMinor / 100, remaining: Math.max(0, balance - credit) / 100,
    ...(credit > 0 ? { creditedFromEarlier: credit / 100 } : {}),
    ...(previousDebt > credit ? { remainingAdvanceDebt: (previousDebt - credit) / 100 } : {}),
    ...(balance < 0 ? { creditedToNextMonth: transferred / 100 } : {}) };
}

function samePersonalPayrollName(value: string, name: string) {
  const normalize = (text: string) => text.trim().toLocaleLowerCase('ru-RU').replace(/ё/g, 'е');
  const source = normalize(value), target = normalize(name);
  return source === target || (target.split(' ').length === 2 && source.startsWith(`${target} `)
    && source.split(' ').length === 3);
}

/** Project just the authenticated employee's cash figures from the ADMIN calculation. */
export function projectPersonalPayrollStatement(evidence: PayrollSettlementEvidence, approved: ApprovedDebtPlan,
  names: string[], accrued: number, archivedRows?: ArchivedPayrollRow[], settlementRulesEnabled = false): PersonalSettlement | null {
  const { name } = approved;
  const { cash, ledger, balance, periodKey: period, previousMonth } = evidence;
  const timurNovember = name === FILM_TRAINEE_NAME && period === FILM_PERSONAL_FROM && settlementRulesEnabled;
  if (!ledger || period < FIRST_PLANNED_PERIOD || name === FILM_TRAINEE_NAME && !timurNovember
    || names.filter(candidate => candidate === name).length !== 1) return null;
  const priorIdentities = previousMonth ? [...previousMonth.ledger.employees, ...previousMonth.cash.documents] : [];
  const refs = resolvePayrollSettlementIdentities(name, names, period, cash, balance, ledger.employees, priorIdentities);
  const identities = [...ledger.employees, ...cash.documents, ...balance.rows, ...priorIdentities];
  // 1C still records the verified fixed-salary recipient under her first name.
  const confirmedTatyana = name === 'Даудова Татьяна' && refs?.[0] === 'b1f3de63-a3cd-11e9-b160-0025901e48ee';
  if (!refs?.length || !timurNovember && refs.length !== 1 || identities.some(row => {
    const ref = row.employeeRef.toLowerCase();
    if (!refs.includes(ref)) return false;
    const matches = timurNovember ? isConfirmedFilmLegacyRecipient(row) || ref === FILM_PERSONAL_RECIPIENT_REF && isFilmPersonalName(row.employeeName)
      : samePersonalPayrollName(row.employeeName, name) || confirmedTatyana && row.employeeName.trim() === 'Татьяна';
    return !matches || ('identityConfirmed' in row && !row.identityConfirmed);
  })) return null;

  const debt = timurNovember ? 0 : confirmedAdvanceDebt(period, refs[0], cash, ledger, approved);
  if (debt > 0) return { accrued, paid: null, remaining: null, confirmedAdvanceDebt: debt };
  let archived: PersonalSettlement | null = null;
  if (archivedRows) {
    const rows = archivedRows.filter(row => row.name === name);
    const row = rows[0];
    if (rows.length !== 1 || !Number.isSafeInteger(row.paidMinor) || row.paidMinor < 0 || row.remainingMinor !== 0) return null;
    archived = { accrued, paid: row.paidMinor / 100, remaining: 0, paymentBasis: 'statement' };
  }
  const possibleSalaryCorrection = settlementRulesEnabled && period === '2026-11' && name === 'Атабиева Марианна';
  if (archived && !timurNovember && !possibleSalaryCorrection) return archived;
  const planInput = { ...approved, approvedAccrual: true };
  const summary = paymentCardSummary(evidence, name, names, planInput);
  if (!summary || summary.unassigned || summary.reconciliationIssue || (!summary.monthly && !summary.reconciliationComplete)) {
    return timurNovember ? null : archived;
  }
  const plan = buildEmployeePaymentPlan({ ...planInput, ...payrollPlanSource(summary) }, period, evidence.agreement ?? null, cash.dateTo);
  const detail = settlementRulesEnabled ? payrollSettlementDetail(planInput, summary, plan, period) : null;
  const settledRemaining = verifiedPostedPayrollRemainingMinor(detail, summary.priorCreditMinor);
  if (timurNovember) {
    let decemberCredit = 0;
    for (const document of summary.documents) {
      const split = timurNovemberAdvanceSplit(document);
      const assignment = summary.assignments.get(document.key);
      if (split && assignment?.period === period && assignment.allocatedAmount === split.november) {
        decemberCredit = split.december;
        break;
      }
    }
    const earlierAdvance = summary.documents.some(document =>
      isTimurEarlyNovemberAdvance(document) && summary.assignments.get(document.key)?.period === period
      && summary.assignments.get(document.key)?.advance === document.amount);
    if (!detail || settledRemaining !== 0 || detail.paidMinor !== detail.postedMinor || !decemberCredit || !earlierAdvance
      || archived && archived.paid !== summary.periodPaid) return null;
    return { accrued, reconciledAccrued: detail.postedMinor / 100, paid: summary.periodPaid, remaining: 0,
      paymentBasis: 'statement', creditedToNextMonth: decemberCredit };
  }
  const reconciledAccrued = detail?.savedApprovedMinor !== undefined && settledRemaining === 0
    && (!archived || archived.paid === summary.periodPaid) ? detail.approvedMinor / 100 : undefined;
  if (archived) return { ...archived, ...(reconciledAccrued !== undefined ? { reconciledAccrued } : {}) };
  const remaining = settledRemaining ?? monthlyPayrollRemainingMinor(plan);
  return remaining === null ? null : { accrued, ...(reconciledAccrued !== undefined ? { reconciledAccrued } : {}),
    paid: summary.periodPaid, remaining: remaining / 100, paymentBasis: 'statement' };
}

export function projectPersonalSettlement(period: string, name: string, cash: PayrollCashRead, ledger: PayrollLedgerRead,
  finalAccrued?: number, options?: { grossPay: number; novemberCredit?: number; novemberAccruedMinor?: number;
    approvedDebtPlan?: ApprovedDebtPlan }): PersonalSettlement | null {
  if (cash.dateFrom > `${period}-01` || ledger.dateFrom > `${period}-01` || cash.dateTo !== ledger.dateTo) return null;
  if (name === FILM_TRAINEE_NAME && period >= FILM_PERSONAL_FROM && finalAccrued !== undefined && options) {
    return projectFilmSettlement(period, cash, ledger, finalAccrued, options.grossPay, options.novemberCredit, options.novemberAccruedMinor);
  }
  // Strict personal identity, not the ADMIN's broader reviewed alias resolver.
  const samePerson = (value: string) => samePersonalPayrollName(value, name);
  const matches = [...ledger.employees, ...cash.documents].filter(row => samePerson(row.employeeName));
  const refs = new Set(matches.map(row => row.employeeRef.toLowerCase()));
  if (refs.size !== 1) return null;
  const ref = [...refs][0];
  if ([...ledger.employees, ...cash.documents].some(row => row.employeeRef.toLowerCase() === ref && !samePerson(row.employeeName))) return null;
  const accrued = finalAccrued ?? payrollPostedAccrual(ledger, ref, period);
  if (accrued === null || !Number.isFinite(accrued) || accrued < 0) return null;
  const pending = { accrued, paid: null, remaining: null };
  const pendingWithDebt = () => {
    const approved = options?.approvedDebtPlan;
    const debt = approved?.name === name && finalAccrued !== undefined ? confirmedAdvanceDebt(period, ref, cash, ledger, approved) : 0;
    return debt > 0 ? { ...pending, confirmedAdvanceDebt: debt } : pending;
  };
  let paidMinor = 0;
  const seen = new Set<string>();
  for (const document of cash.documents.filter(row => row.employeeRef.toLowerCase() === ref)) {
    const allocation = payrollPaymentMonth(name, document);
    if (!allocation || seen.has(document.key) || !Number.isFinite(document.amount) || document.amount <= 0) return pendingWithDebt();
    seen.add(document.key);
    if (allocation.period === period) paidMinor += Math.round(document.amount * 100);
  }
  if (!Number.isSafeInteger(paidMinor)) return pending;
  if (paidMinor > Math.round(accrued * 100)) return pendingWithDebt();
  const difference = Math.round(accrued * 100) - paidMinor;
  const earlierCredit = difference > 0 ? earlierPayrollCreditMinor(period, name, ref, cash, ledger) : 0;
  if (earlierCredit === null) return { accrued, paid: null, remaining: null };
  const credit = Math.min(difference, earlierCredit);
  return { accrued, paid: paidMinor / 100, remaining: (difference - credit) / 100,
    ...(credit > 0 ? { creditedFromEarlier: credit / 100 } : {}) };
}
