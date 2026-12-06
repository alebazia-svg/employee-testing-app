import { payrollPaymentDateColumn, payrollPaymentMonth, type PaymentMonth } from './payroll-settlement-month';
import { FILM_NOVEMBER_CREDIT_PERIOD, FILM_PERSONAL_FROM, FILM_TRAINEE_NAME, isTimurEarlyNovemberAdvance, timurNovemberAdvanceSplit } from './payroll-trainee';
import { MUHAMED_SPLIT_FROM, muhamedDayRate, muhamedMidMonthAttendance } from './payroll-muhamed-schedule';
import { MUHAMED_PAYROLL_NAME } from './payroll-payment-breakdown';
import { ZALINA_AGREEMENT_NAME, ZALINA_ADVANCE_MINOR, ZALINA_ISSUE_LIMIT, zalinaAgreementPart, type ZalinaAgreementRead } from './payroll-zalina-agreement';
import { payrollLedgerAccrualPeriod, payrollSecondPayoutPeriod, type PayrollLedgerRead } from './payroll-one-c-ledger';
import type { PayrollCashRead } from './payroll-one-c-payments';

export const FIRST_PLANNED_PERIOD = '2026-11';
const FULL_FIRST = new Set(['Хурзокова Лиана', 'Абшаева Зухра', 'Кештова Бэла', 'Атабиева Марианна', 'Жамбекова Саида']);
const ASTEMIR_FIRST_PAYOUT_MINOR = 3_000_000;
type Document = PayrollCashRead['documents'][number];

export type PayrollPlanInput = {
  name: string;
  salaryType?: string;
  grossPay: number;
  approvedAccrual?: boolean;
  earnedToDate?: boolean;
  checkAdvanceDebt?: boolean;
  dayPay: number;
  fixedDeduction: number;
  partnerPaidAmount?: number;
  advance: number;
  priorCreditMinor?: number;
  documents: Document[] | null;
  midMonthAttendance?: Parameters<typeof muhamedMidMonthAttendance>[2];
  allocatedAmounts?: ReadonlyMap<string, number>;
  assignments?: ReadonlyMap<string, PaymentMonth | null>;
  allocationIssues?: ReadonlyMap<string, string>;
  reconciliationIssue?: string;
  postedFirstPayout?: { amount: number | null; issue?: string };
  postedInstallments?: ReturnType<typeof inferPayrollPlanInstallments>;
};

export function usesExactPayrollPayout(name: string, period: string) {
  return name === MUHAMED_PAYROLL_NAME && period >= MUHAMED_SPLIT_FROM;
}

function paymentRule(name: string, salaryType: string | undefined, period: string, total: number, days: number, earnedToDate?: boolean) {
  if (name === 'Улубиев Марат') return { first: 0, second: 0, other: total, firstBasis: '', secondBasis: '' };
  if (name === 'Кумахова Диана' || name === 'Даудова Татьяна') {
    return { first: 0, second: total, other: 0, firstBasis: '', secondBasis: name === 'Даудова Татьяна' ? 'Полный оклад' : 'Проценты за месяц' };
  }

  if (name === MUHAMED_PAYROLL_NAME && period >= MUHAMED_SPLIT_FROM) {
    return { first: total, second: 0, other: 0, firstBasis: 'Остаток за прошлый месяц', secondBasis: '' };
  }
  if (FULL_FIRST.has(name) || salaryType === 'fixed_salary') {
    return { first: total, second: 0, other: 0, firstBasis: 'Полная зарплата', secondBasis: '' };
  }
  if (name === 'Тохов Астемир') {
    const first = earnedToDate ? ASTEMIR_FIRST_PAYOUT_MINOR : Math.min(total, ASTEMIR_FIRST_PAYOUT_MINOR);
    return { first, second: Math.max(0, total - first), other: 0,
      firstBasis: '30 000 ₽ по договорённости', secondBasis: 'Остаток зарплаты' };
  }

  const split = name === FILM_TRAINEE_NAME || name === 'Назранов Тимур';
  const first = split ? Math.ceil(total / 2) : Math.min(total, days);
  const firstBasis = split ? 'Первая половина' : name === MUHAMED_PAYROLL_NAME && period === '2026-11'
      ? 'Разовая сумма по согласованию' : 'Оплата выходов';
  return { first, second: total - first, other: 0, firstBasis,
    secondBasis: split ? 'Вторая половина' : 'Проценты и остальные начисления' };
}

type PlanAccrual = Pick<PayrollPlanInput, 'name' | 'salaryType' | 'grossPay' | 'fixedDeduction' | 'partnerPaidAmount' | 'dayPay' | 'earnedToDate'>;

const minor = (value: number) => Math.round(value * 100);
export const cashPayrollAccrualMinor = (input: PlanAccrual) => Math.max(0,
  minor(input.grossPay) - minor(input.fixedDeduction) - minor(input.partnerPaidAmount ?? 0),
);

function creditByPayoutDate(rule: ReturnType<typeof paymentRule>, credit: number) {
  const first = Math.min(credit, rule.first);
  const second = Math.min(credit - first, rule.second);
  const other = Math.min(credit - first - second, rule.other);
  return { first, second, other };
}

function restoreCreditToPosting(postedMinor: number, plannedMinor: number, credit: number, exact: boolean) {
  // The accountant can post the net cash amount. An exact match to the net
  // installment must not cause the same credit to lower the payout again.
  const netAmount = plannedMinor - credit;
  return credit && (postedMinor === netAmount || postedMinor === displayedPayrollPayout(netAmount, exact))
    ? postedMinor + credit : postedMinor;
}

// A blank posting is usable when its exact date and amount identify a single
// scheduled installment. Keep unrecognized postings visible for review.
export function inferPayrollPlanInstallments(input: PlanAccrual, period: string, ledger: PayrollLedgerRead | undefined,
  refs: readonly string[], postedFirst: NonNullable<PayrollPlanInput['postedFirstPayout']>, priorCreditMinor = 0) {
  const matched = new Map<string, string>();
  const amounts: Partial<Record<'first' | 'second', number>> = {};
  const issues: string[] = [];
  const evidence = ledger?.allocationEvidence;
  if (!evidence || refs.length !== 1 || ledger.dateFrom > `${period}-01`
    || input.name === MUHAMED_PAYROLL_NAME || input.name === 'Улубиев Марат') return { matched, amounts, issues };
  const eligible = evidence.movements.filter(row => row.employeeRef === refs[0] && row.kind === 'asset_liability_movement');
  const sameMonth = eligible.some(row => row.sign === -1 && payrollLedgerAccrualPeriod(row) === period);
  const firstDate = nextPayrollDate(period, 1);
  const secondDate = nextPayrollDate(period, 16);
  const outsideSchedule = eligible.find(row => row.sign === -1 && !row.comment.trim()
    && row.date > firstDate && row.date < secondDate);
  if (outsideSchedule) issues.push(`Начисление от ${outsideSchedule.date.slice(8)}.${outsideSchedule.date.slice(5, 7)} в 1С проведено вне дат графика`);
  const total = cashPayrollAccrualMinor(input);
  const rule = paymentRule(input.name, input.salaryType, period, total, Math.round(input.dayPay * 100), input.earnedToDate);
  const monthlyFirst = isMonthlyFirstPosting(input.name, period, rule, postedFirst.amount, total);
  const credit = creditByPayoutDate(rule, input.name === FILM_TRAINEE_NAME && period === FILM_NOVEMBER_CREDIT_PERIOD ? priorCreditMinor : 0);
  for (const [slot, day] of [['first', 1], ['second', 16]] as const) {
    const date = nextPayrollDate(period, day);
    const expected = slot === 'second' && postedFirst.amount !== null
      ? monthlyFirst ? 0 : Math.max(0, total - restoreCreditToPosting(minor(postedFirst.amount), rule.first, credit.first, false))
      : rule[slot];
    const matchesSchedule = (amount: number) => amount === expected || amount === displayedPayrollPayout(expected, false)
      || Boolean(credit[slot] && restoreCreditToPosting(amount, rule[slot], credit[slot], false) !== amount);
    const rows = eligible.filter(row => row.date === date);
    const candidates = rows.filter(row => row.sign === -1 && (!row.comment.trim()
      || (slot === 'second' && payrollSecondPayoutPeriod(row) === period)));
    if (!candidates.length) continue;
    const [row] = candidates;
    const duplicateMonth = sameMonth || (postedFirst.amount !== null && (slot === 'first' || monthlyFirst));
    const openingDebt = evidence.opening.some(open => open.employeeRef === refs[0] && open.signedMinor < 0);
    const explicitlyDated = Boolean(row.comment.trim());
    const hasScheduledPart = rule[`${slot}Basis`] || (slot === 'second' && input.name === 'Кештова Бэла'
      && postedFirst.amount !== null && !monthlyFirst);
    if (rows.length !== 1 || duplicateMonth || !hasScheduledPart || row.amountMinor <= 0
      || (!explicitlyDated && (openingDebt || !expected || !matchesSchedule(row.amountMinor)))) {
      issues.push(`Начисление от ${date.slice(8)}.${date.slice(5, 7)} в 1С не сопоставилось с графиком`);
      continue;
    }
    amounts[slot] = row.amountMinor / 100;
    matched.set(row.key, period);
  }
  return { matched, amounts, issues };
}

function isMonthlyFirstPosting(name: string, period: string, rule: ReturnType<typeof paymentRule>, posted: number | null, draftTotal: number) {
  if (name === MUHAMED_PAYROLL_NAME) return false;
  if (name === 'Кештова Бэла' && posted !== null && minor(posted) < draftTotal) return false;
  return !rule.firstBasis || !rule.secondBasis || (name === 'Тохов Астемир'
    && (period === '2026-11' || posted !== null && Math.round(posted * 100) === draftTotal));
}

export function buildEmployeePaymentPlan(input: PayrollPlanInput, period: string, agreement: ZalinaAgreementRead | null, asOf: string) {
  const draftTotal = cashPayrollAccrualMinor(input);
  const days = Math.max(0, minor(input.dayPay));
  const novemberMuhamed = input.name === MUHAMED_PAYROLL_NAME && period === '2026-11';
  const splitMuhamed = usesExactPayrollPayout(input.name, period);
  const draftRule = paymentRule(input.name, input.salaryType, period, draftTotal, days, input.earnedToDate);
  const priorCreditMinor = input.name === FILM_TRAINEE_NAME && period === FILM_NOVEMBER_CREDIT_PERIOD ? input.priorCreditMinor ?? 0 : 0;
  const credit = creditByPayoutDate(draftRule, priorCreditMinor);
  const rawPostedPayout = input.postedFirstPayout?.amount == null ? null : minor(input.postedFirstPayout.amount);
  const installmentSecond = input.postedInstallments?.amounts.second;
  const cashPostingLimit = Math.max(draftTotal, displayedPayrollPayout(draftTotal, false) ?? 0);
  const postingAboveCashAccrual = Boolean(input.partnerPaidAmount)
    && Math.max(rawPostedPayout ?? 0, minor(installmentSecond ?? 0)) > cashPostingLimit;
  // Single-date schedules keep their agreed date. Astemir's entry represents
  // his monthly amount; his scheduled first part still has its agreed cap.
  const postedIsMonthly = isMonthlyFirstPosting(input.name, period, draftRule, input.postedFirstPayout?.amount ?? null, draftTotal);
  const postedPayout = postingAboveCashAccrual || rawPostedPayout === null ? null : postedIsMonthly
    ? restoreCreditToPosting(rawPostedPayout, draftTotal, credit.first + credit.second + credit.other, splitMuhamed)
    : restoreCreditToPosting(rawPostedPayout, draftRule.first, credit.first, splitMuhamed);
  const usePostedMonthly = postedIsMonthly && postedPayout !== null;
  const usePostedFirst = !postedIsMonthly && postedPayout !== null;
  const rule = usePostedMonthly ? paymentRule(input.name, input.salaryType, period, postedPayout, days) : draftRule;
  const planned = { first: rule.first, second: rule.second, other: rule.other };
  const belaPartialPosting = input.name === 'Кештова Бэла' && usePostedFirst;
  if (usePostedFirst && !novemberMuhamed && !splitMuhamed) {
    planned.second = period === '2026-11' && !belaPartialPosting
      ? Math.max(0, planned.second - Math.max(0, postedPayout - planned.first))
      : Math.max(0, draftTotal - postedPayout);
    planned.first = postedPayout;
  }
  const installmentFirst = input.postedInstallments?.amounts.first;
  if (installmentFirst !== undefined && postedPayout === null) {
    planned.first = restoreCreditToPosting(minor(installmentFirst), draftRule.first, credit.first, splitMuhamed);
    if (draftRule.secondBasis) planned.second = Math.max(0, draftTotal - planned.first);
  }
  if (installmentSecond !== undefined && !postingAboveCashAccrual) {
    planned.second = restoreCreditToPosting(minor(installmentSecond), draftRule.second, credit.second, splitMuhamed);
  }
  const scheduledTotal = planned.first + planned.second + planned.other;
  const checkAdvanceDebt = input.checkAdvanceDebt || input.name === FILM_TRAINEE_NAME && period === FILM_PERSONAL_FROM;
  const roundedScheduledTotal = !checkAdvanceDebt ? scheduledTotal : (['first', 'second', 'other'] as const).reduce((sum, slot) => {
    const posted = usePostedMonthly || (slot === 'first' && (usePostedFirst || installmentFirst !== undefined))
      || (slot === 'second' && installmentSecond !== undefined && !postingAboveCashAccrual);
    return sum + (displayedPayrollPayout(planned[slot], splitMuhamed || posted) ?? 0);
  }, 0);
  const display = {
    first: Boolean(rule.firstBasis),
    second: (Boolean(rule.secondBasis) || belaPartialPosting) && !novemberMuhamed,
    other: input.name === 'Улубиев Марат',
  };
  const reasons = [...(input.postedInstallments?.issues ?? [])];
  if (input.documents === null) reasons.push('Не удалось сопоставить получателя в 1С');
  if (input.reconciliationIssue) reasons.push(input.reconciliationIssue);
  if (input.postedFirstPayout?.issue) reasons.push(input.postedFirstPayout.issue);
  if (postingAboveCashAccrual) reasons.push('Начисление 1С превышает сумму к выдаче без агентских от партнёров');

  let advances = 0;
  let agreementPaid = 0;
  let regularFirstPaid = 0;
  let regularSecondPaid = 0;
  let otherPaid = 0;
  let otherDatePaid = 0;
  let firstPaid = 0;
  let secondPaid = 0;
  let midDatePaid = 0;
  let timurDocumentedAdvance = 0;
  let timurEarlierAdvance = false;
  const unidentified = new Set<string>();
  const seen = new Set<string>();
  for (const document of input.documents ?? []) {
    if (seen.has(document.key)) continue;
    seen.add(document.key);
    const part = input.assignments?.has(document.key) ? input.assignments.get(document.key) : payrollPaymentMonth(input.name, document);
    const allocatedAmount = input.allocatedAmounts?.get(document.key);
    if (input.allocatedAmounts && allocatedAmount === undefined) continue;
    if (!part && allocatedAmount === undefined) {
      // A receipt on or after a scheduled payout may already settle this month.
      // Earlier unlabelled receipts remain visible in the factual table.
      const couldAffectPeriod = document.documentDate.slice(0, 7) === period
        || document.documentDate >= (splitMuhamed ? `${period}-01` : display.other ? `${period}-25` : nextPayrollDate(period, 1))
        || /аванс/iu.test(document.comment);
      if (couldAffectPeriod) unidentified.add(document.key);
      continue;
    }
    if (allocatedAmount === undefined && part?.period !== period) continue;
    const column = payrollPaymentDateColumn(period, document.documentDate);
    const amount = minor(allocatedAmount ?? part?.allocatedAmount ?? document.amount);
    if (column === 'first') firstPaid += amount;
    if (column === 'second') secondPaid += amount;
    if (splitMuhamed && document.documentDate === `${period}-16`) midDatePaid += amount;
    if (display.other && document.documentDate === `${period}-25`) otherDatePaid += amount;
    if (part && period === '2026-11' && input.name === ZALINA_AGREEMENT_NAME && zalinaAgreementPart(document)) {
      agreementPaid += minor(part.advance);
      regularFirstPaid += minor(part.days);
      continue;
    }
    const advance = Math.min(amount, minor(part?.advance ?? 0));
    if (input.approvedAccrual && input.name === FILM_TRAINEE_NAME && period === FILM_PERSONAL_FROM && part?.period === period) {
      const split = timurNovemberAdvanceSplit(document);
      if (split && advance === minor(split.november)) timurDocumentedAdvance = minor(document.amount);
      if (isTimurEarlyNovemberAdvance(document) && advance === minor(document.amount)) timurEarlierAdvance = true;
    }
    advances += advance;
    const issued = amount - advance;
    if (display.other) otherPaid += issued;
    else if (column === 'second') regularSecondPaid += issued;
    else regularFirstPaid += issued;
  }
  if (unidentified.size && !input.reconciliationIssue) {
    const document = input.documents?.find(row => unidentified.has(row.key));
    const reason = document && input.allocationIssues?.get(document.key);
    reasons.push(unidentified.size === 1 && document
      ? `Расходник № ${document.documentNumber} · ${reason ?? 'Уточнить месяц выдачи в 1С'}`
      : `Уточнить месяц выдачи в 1С · документов: ${unidentified.size}`);
  }
  // The original FINAL saved the gross receipt, before the approved split into two months.
  const timurOriginalAdvanceMatched = timurEarlierAdvance && timurDocumentedAdvance === minor(input.advance);
  if (minor(input.advance) > advances + agreementPaid && !timurOriginalAdvanceMatched) reasons.push('Аванс в расчёте ещё не совпал с расходниками 1С');

  let agreementAdvance = 0;
  let issueNumber = 0;
  if (period === '2026-11' && input.name === ZALINA_AGREEMENT_NAME && usePostedFirst) {
    regularFirstPaid += agreementPaid;
    agreementPaid = 0;
  } else if (period === '2026-11' && input.name === ZALINA_AGREEMENT_NAME) {
    if (!agreement) reasons.push('История временного аванса не загрузилась');
    else {
      const earlierIssues = agreement.issuedPeriods.filter(key => key < period).length;
      if (earlierIssues < ZALINA_ISSUE_LIMIT && agreement.ambiguousPeriods.some(key => key <= period)) {
        reasons.push('Проверьте расходники по договорённости: выдачу не удалось подтвердить однозначно');
      } else if (earlierIssues < ZALINA_ISSUE_LIMIT
          && (agreement.issuedPeriods.length < ZALINA_ISSUE_LIMIT || agreement.issuedPeriods.includes(period))) {
        issueNumber = earlierIssues + 1;
        agreementAdvance = ZALINA_ADVANCE_MINOR;
      }
    }
  }

  // Consume the normal advance once, from the first scheduled part and then
  // the remainder. Zalina's temporary advance is funded from the 16th.
  const secondReserved = Math.min(planned.second, Math.max(agreementAdvance, agreementPaid));
  planned.second -= secondReserved;
  const excessReserved = Math.max(0, Math.max(agreementAdvance, agreementPaid) - secondReserved);
  if (agreementAdvance && excessReserved > 0) reasons.push('Вторая часть зарплаты меньше временного аванса');
  const unpaidAgreement = Math.max(0, agreementAdvance - agreementPaid);
  // An ordinary receipt can cover the full first-day plan without specifying
  // what it contains. The receipt still has its original classification.
  const regularFirstDue = planned.first - advances - excessReserved;
  const coveredAgreement = Math.min(unpaidAgreement, Math.max(0, regularFirstPaid - Math.max(0, regularFirstDue)));
  const firstBalance = regularFirstDue - (regularFirstPaid - coveredAgreement);
  const secondBalance = planned.second - regularSecondPaid + Math.min(0, firstBalance);
  const remaining = {
    first: Math.max(0, firstBalance + Math.min(0, secondBalance)) + unpaidAgreement - coveredAgreement,
    second: Math.max(0, secondBalance),
    other: Math.max(0, planned.other - advances - otherPaid),
  };
  if (novemberMuhamed) {
    if (advances < 2_400_000) reasons.push('В 1С не подтверждён согласованный аванс 24 000 ₽ за ноябрь');
    // The owner set a single November issue after the 24,000 already issued.
    // The extra 8,000 is a one-off payment-plan instruction, not a rate change.
    remaining.first = Math.max(0, (postedPayout ?? 5_400_000 - advances) - regularFirstPaid - regularSecondPaid);
    remaining.second = 0;
  } else if (splitMuhamed && usePostedFirst) {
    remaining.first = Math.max(0, postedPayout - regularFirstPaid - regularSecondPaid);
  }
  const firstDate = nextPayrollDate(period, 1);
  const continueOnSixteenth = (display.first && display.second || input.name === 'Кештова Бэла')
    && asOf > firstDate && firstPaid > 0;
  const carriedFirst = continueOnSixteenth ? remaining.first : 0;
  if (continueOnSixteenth) {
    display.second = true;
    remaining.second += carriedFirst;
    remaining.first = 0;
  }
  const midAttendance = splitMuhamed ? muhamedMidMonthAttendance(period, asOf, input.midMonthAttendance) : null;
  const midOutstanding = midAttendance
    ? Math.max(0, midAttendance.amountMinor - advances - regularFirstPaid - regularSecondPaid) : null;
  const beforeMonthlySettlement = asOf < firstDate;
  // Before the 1st, project the balance after the planned 16th. Once the
  // 1st arrives, only documented issues reduce the actual monthly balance.
  const projectedMidIssue = splitMuhamed && beforeMonthlySettlement ? midOutstanding ?? 0 : 0;
  if (projectedMidIssue && !usePostedFirst) remaining.first = Math.max(0, remaining.first - projectedMidIssue);
  const attendanceLabel = midAttendance ? `${midAttendance.days} вых. × ${muhamedDayRate(period).toLocaleString('ru-RU')} ₽` : undefined;
  const midMonth = !splitMuhamed ? null : {
    paid: midDatePaid,
    attendanceLabel,
    amount: reasons.length || (beforeMonthlySettlement && midOutstanding === null)
      ? null : beforeMonthlySettlement ? midOutstanding : 0,
    basis: reasons.join(' · ') || (!beforeMonthlySettlement && (midOutstanding === null || midOutstanding > 0)
      ? 'Невыданная сумма входит в остаток на 1-е'
      : midAttendance
        ? `${attendanceLabel} · выходы по ${midAttendance.through.slice(5).split('-').reverse().join('.')}${advances ? ' · учтены выдачи 1С' : ''}`
        : 'Нужно обновить подтверждённые выходы'),
  };
  const firstBasis = coveredAgreement ? ''
    : issueNumber ? `Выходы и временный аванс · выдача ${issueNumber} из ${ZALINA_ISSUE_LIMIT}`
    : projectedMidIssue ? 'Остаток за месяц после выдачи за выходы 16-го'
      : rule.firstBasis + (advances ? ' · учтён аванс 1С' : '');
  const otherBasis = otherPaid && remaining.other === 0 ? 'Выдано за текущий месяц по расходнику 1С'
    : asOf < `${period}-25` ? 'Оплата за текущий месяц' : 'Оплата за текущий месяц · срок 25-го';
  const paid = advances + agreementPaid + regularFirstPaid + regularSecondPaid + otherPaid;
  const totalForComparison = usePostedFirst && (novemberMuhamed || splitMuhamed) ? postedPayout + advances
    : novemberMuhamed ? 5_400_000 : scheduledTotal;
  const overpaid = input.earnedToDate ? 0 : Math.max(0, paid - totalForComparison);
  // A cash-friendly round-up or a partial 1C posting is not a new advance.
  const transferableOverpayment = checkAdvanceDebt ? Math.max(0, overpaid - Math.max(0,
    Math.max(draftTotal, roundedScheduledTotal) - totalForComparison)) : 0;
  const fromOneC = { first: usePostedFirst || usePostedMonthly || installmentFirst !== undefined,
    second: usePostedMonthly || installmentSecond !== undefined && !carriedFirst, other: usePostedMonthly };
  const secondBasis = carriedFirst || !rule.secondBasis && display.second ? 'Остаток зарплаты за месяц' : rule.secondBasis;
  const firstPaysFullSalary = draftRule.firstBasis === 'Полная зарплата' && !belaPartialPosting;
  return { display, remaining, reasons, firstPaysFullSalary, firstBasis, firstPaid, secondPaid, secondBasis, otherBasis, otherPaid, otherDatePaid, overpaid,
    transferableOverpayment, priorCreditMinor,
    midMonth, fromOneC, exactPayout: splitMuhamed, firstIsForecast: projectedMidIssue > 0 && !usePostedFirst,
    firstByAgreement: Boolean(input.earnedToDate && input.name === 'Тохов Астемир' && !fromOneC.first && remaining.first > 0) };
}

export function payrollPayoutForSlot(plan: ReturnType<typeof buildEmployeePaymentPlan>, slot: 'first' | 'second' | 'other' | 'midMonth') {
  if (plan.reasons.length) return null;
  if (!plan.priorCreditMinor) {
    return slot === 'midMonth' ? plan.midMonth?.amount ?? null
      : displayedPayrollPayout(plan.remaining[slot], plan.exactPayout || plan.fromOneC[slot]);
  }
  const amounts = {
    midMonth: plan.midMonth?.amount ?? null,
    first: plan.display.first ? plan.remaining.first : 0,
    second: plan.display.second ? plan.remaining.second : 0,
    other: plan.display.other ? plan.remaining.other : 0,
  };
  let credit = plan.priorCreditMinor;
  for (const date of ['midMonth', 'first', 'second', 'other'] as const) {
    const amount = amounts[date];
    if (date === slot) {
      if (amount === null) return null;
      const exact = date === 'midMonth' || plan.exactPayout || plan.fromOneC[date];
      return displayedPayrollPayout(Math.max(0, amount - credit), exact);
    }
    credit = Math.max(0, credit - (amount ?? 0));
  }
  return null;
}

export function monthlyPayrollRemainingMinor(plan: ReturnType<typeof buildEmployeePaymentPlan>) {
  if (plan.reasons.length) return null;
  const monthly = (['first', 'second', 'other'] as const).reduce((sum, slot) =>
    sum + (plan.display[slot] ? payrollPayoutForSlot(plan, slot) ?? 0 : 0), 0);
  // A forecast for the 1st already subtracts the planned issue on the 16th.
  const projected = plan.firstIsForecast ? payrollPayoutForSlot(plan, 'midMonth') ?? 0 : 0;
  return monthly + projected;
}

export function nextPayrollDate(period: string, day: 1 | 16) {
  const [year, month] = period.split('-').map(Number);
  return new Date(Date.UTC(year, month, day)).toISOString().slice(0, 10);
}

export function displayedPayrollPayout(amountMinor: number | null, fromOneC: boolean) {
  if (amountMinor === null || fromOneC) return amountMinor;
  const thousandMinor = 100_000;
  const remainder = amountMinor % thousandMinor;
  const base = amountMinor - remainder;
  if (remainder < 20_000) return base;
  if (remainder < 80_000) return base + 50_000;
  return base + thousandMinor;
}
