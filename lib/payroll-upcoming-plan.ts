import { payrollPaymentDateColumn, payrollPaymentMonth } from './payroll-settlement-month';
import { FILM_TRAINEE_NAME } from './payroll-trainee';
import { MUHAMED_SPLIT_FROM, muhamedDayRate, muhamedMidMonthAttendance } from './payroll-muhamed-schedule';
import { MUHAMED_PAYROLL_NAME } from './payroll-payment-breakdown';
import { ZALINA_AGREEMENT_NAME, ZALINA_ADVANCE_MINOR, ZALINA_ISSUE_LIMIT, zalinaAgreementPart, type ZalinaAgreementRead } from './payroll-zalina-agreement';
import type { PayrollCashRead } from './payroll-one-c-payments';

export const FIRST_PLANNED_PERIOD = '2026-11';
const FULL_FIRST = new Set(['Хурзокова Лиана', 'Абшаева Зухра', 'Кештова Бэла', 'Атабиева Марианна', 'Жамбекова Саида']);
type Document = PayrollCashRead['documents'][number];

export type PayrollPlanInput = {
  name: string;
  salaryType?: string;
  grossPay: number;
  dayPay: number;
  fixedDeduction: number;
  advance: number;
  documents: Document[] | null;
  midMonthAttendance?: Parameters<typeof muhamedMidMonthAttendance>[2];
  allocatedAmounts?: ReadonlyMap<string, number>;
};

function paymentRule(name: string, salaryType: string | undefined, period: string, total: number, days: number) {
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

  const split = name === FILM_TRAINEE_NAME || name === 'Назранов Тимур';
  const first = name === 'Тохов Астемир' ? Math.min(total, 3_000_000) : split ? Math.ceil(total / 2) : Math.min(total, days);
  const firstBasis = name === 'Тохов Астемир' ? '30 000 ₽ по договорённости'
    : split ? 'Первая половина' : name === MUHAMED_PAYROLL_NAME && period === '2026-11'
      ? 'Разовая сумма по согласованию' : 'Оплата выходов';
  return { first, second: total - first, other: 0, firstBasis,
    secondBasis: name === 'Тохов Астемир' ? 'Остаток зарплаты' : split ? 'Вторая половина' : 'Проценты и остальные начисления' };
}

export function buildEmployeePaymentPlan(input: PayrollPlanInput, period: string, agreement: ZalinaAgreementRead | null, asOf: string) {
  const minor = (value: number) => Math.round(value * 100);
  const total = Math.max(0, minor(input.grossPay) - minor(input.fixedDeduction));
  const rule = paymentRule(input.name, input.salaryType, period, total, Math.max(0, minor(input.dayPay)));
  const novemberMuhamed = input.name === MUHAMED_PAYROLL_NAME && period === '2026-11';
  const splitMuhamed = input.name === MUHAMED_PAYROLL_NAME && period >= MUHAMED_SPLIT_FROM;
  const planned = { first: rule.first, second: rule.second, other: rule.other };
  const display = {
    first: Boolean(rule.firstBasis),
    second: Boolean(rule.secondBasis) && !novemberMuhamed,
    other: input.name === 'Улубиев Марат',
  };
  const reasons: string[] = [];
  if (input.documents === null) reasons.push('Получатель или расходники не сверены с 1С');

  let advances = 0;
  let agreementPaid = 0;
  let regularFirstPaid = 0;
  let regularSecondPaid = 0;
  let otherPaid = 0;
  let unidentified = 0;
  const seen = new Set<string>();
  for (const document of input.documents ?? []) {
    if (seen.has(document.key)) continue;
    seen.add(document.key);
    const part = payrollPaymentMonth(input.name, document);
    const allocatedAmount = input.allocatedAmounts?.get(document.key);
    if (input.allocatedAmounts && allocatedAmount === undefined) continue;
    if (!part && allocatedAmount === undefined) {
      // A receipt on or after a scheduled payout may already settle this month.
      // Earlier unlabelled receipts remain visible in the factual table.
      if (document.documentDate >= (splitMuhamed ? `${period}-01` : display.other ? `${period}-25` : nextPayrollDate(period, 1))
          || /аванс/iu.test(document.comment)) unidentified++;
      continue;
    }
    if (allocatedAmount === undefined && part?.period !== period) continue;
    if (part && input.name === ZALINA_AGREEMENT_NAME && zalinaAgreementPart(document)) {
      agreementPaid += minor(part.advance);
      regularFirstPaid += minor(part.days);
      continue;
    }
    const amount = minor(allocatedAmount ?? document.amount);
    const advance = Math.min(amount, minor(part?.advance ?? 0));
    advances += advance;
    const issued = amount - advance;
    if (display.other) otherPaid += issued;
    else if (payrollPaymentDateColumn(period, document.documentDate) === 'second') regularSecondPaid += issued;
    else regularFirstPaid += issued;
  }
  if (unidentified) reasons.push(`Уточнить месяц выдачи в 1С · документов: ${unidentified}`);
  if (minor(input.advance) > advances + agreementPaid) reasons.push('Аванс в расчёте ещё не совпал с расходниками 1С');

  let agreementAdvance = 0;
  let issueNumber = 0;
  if (input.name === ZALINA_AGREEMENT_NAME) {
    if (!agreement) reasons.push('История временного аванса не загрузилась');
    else if (agreement.ambiguousPeriods.some(key => key <= period)) reasons.push('Проверьте расходники на временный аванс: документы не позволяют подтвердить одну выдачу');
    else {
      const earlierIssues = agreement.issuedPeriods.filter(key => key < period).length;
      if (earlierIssues < ZALINA_ISSUE_LIMIT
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
  const firstBalance = planned.first - advances - regularFirstPaid - excessReserved;
  const secondBalance = planned.second - regularSecondPaid + Math.min(0, firstBalance);
  const remaining = {
    first: Math.max(0, firstBalance + Math.min(0, secondBalance)) + Math.max(0, agreementAdvance - agreementPaid),
    second: Math.max(0, secondBalance),
    other: Math.max(0, planned.other - advances - otherPaid),
  };
  if (novemberMuhamed) {
    if (advances < 2_400_000) reasons.push('В 1С не подтверждён согласованный аванс 24 000 ₽ за ноябрь');
    // The owner set a single November issue after the 24,000 already issued.
    // The extra 8,000 is a one-off payment-plan instruction, not a rate change.
    remaining.first = Math.max(0, 5_400_000 - advances - regularFirstPaid - regularSecondPaid);
    remaining.second = 0;
  }
  const midAttendance = splitMuhamed ? muhamedMidMonthAttendance(period, asOf, input.midMonthAttendance) : null;
  const midOutstanding = midAttendance
    ? Math.max(0, midAttendance.amountMinor - advances - regularFirstPaid - regularSecondPaid) : null;
  const beforeMonthlySettlement = asOf < nextPayrollDate(period, 1);
  // Before the 1st, project the balance after the planned 16th. Once the
  // 1st arrives, only documented issues reduce the actual monthly balance.
  const projectedMidIssue = splitMuhamed && beforeMonthlySettlement ? midOutstanding ?? 0 : 0;
  if (projectedMidIssue) remaining.first = Math.max(0, remaining.first - projectedMidIssue);
  const midMonth = !splitMuhamed ? null : {
    amount: reasons.length || (beforeMonthlySettlement && midOutstanding === null)
      ? null : beforeMonthlySettlement ? midOutstanding : 0,
    basis: reasons.join(' · ') || (!beforeMonthlySettlement && (midOutstanding === null || midOutstanding > 0)
      ? 'Невыданная сумма входит в остаток на 1-е'
      : midAttendance
        ? `${midAttendance.days} вых. × ${muhamedDayRate(period).toLocaleString('ru-RU')} ₽ · выходы по ${midAttendance.through.slice(5).split('-').reverse().join('.')}${advances ? ' · учтены выдачи 1С' : ''}`
        : 'Нужно обновить подтверждённые выходы'),
  };
  const firstBasis = issueNumber ? `Выходы и временный аванс · выдача ${issueNumber} из ${ZALINA_ISSUE_LIMIT}`
    : projectedMidIssue ? 'Прогноз остатка после запланированной выдачи 16-го'
      : rule.firstBasis + (advances ? ' · учтён аванс 1С' : '');
  const otherBasis = otherPaid && remaining.other === 0 ? 'Выдано за текущий месяц по расходнику 1С'
    : asOf < `${period}-25` ? 'Оплата за текущий месяц' : 'Оплата за текущий месяц · срок 25-го';
  return { display, remaining, reasons, firstBasis, secondBasis: rule.secondBasis, otherBasis, midMonth, firstIsForecast: projectedMidIssue > 0 };
}

export function nextPayrollDate(period: string, day: 1 | 16) {
  const [year, month] = period.split('-').map(Number);
  return new Date(Date.UTC(year, month, day)).toISOString().slice(0, 10);
}
