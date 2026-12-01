export const MUHAMED_NOVEMBER_ACCRUAL = 54_000;
export const MUHAMED_NOVEMBER_ADJUSTMENT_LABEL = 'Доплата по решению руководителя';

export function muhamedNovemberAdjustment(agreedAccrual: number | undefined, workedDays: unknown, dayPay: number) {
  return agreedAccrual !== undefined && typeof workedDays === 'number' && Number.isInteger(workedDays)
    && workedDays > 0 && workedDays <= 30 ? agreedAccrual - dayPay : 0;
}

export const MUHAMED_SPLIT_FROM = '2026-12';
export const MUHAMED_DAY_RATE_FROM_DECEMBER = 2400;

export function muhamedDayRate(period: string) {
  return period >= MUHAMED_SPLIT_FROM ? MUHAMED_DAY_RATE_FROM_DECEMBER : 2000;
}

type AttendanceEvidence = { dates: string[]; checkedThrough: string };

export function muhamedMidMonthAttendance(period: string, asOf: string, evidence?: AttendanceEvidence) {
  const cutoff = `${period}-16`;
  const through = [cutoff, asOf].sort()[0];
  if (!evidence || evidence.checkedThrough < through || through < `${period}-01`) return null;
  const days = new Set(evidence.dates.filter(date => date.startsWith(period + '-') && date <= through)).size;
  return { days, through, amountMinor: days * muhamedDayRate(period) * 100 };
}
