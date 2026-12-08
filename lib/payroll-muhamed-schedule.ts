import { MUHAMED_DAY_NAME, MUHAMED_DAY_FROM } from './payroll-muhamed-day-source';
import type { PayrollAttendancePreviewResponse } from './payroll-calculation-engine';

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

export function muhamedConfirmedAttendance(period: string, preview?: PayrollAttendancePreviewResponse | null): AttendanceEvidence | undefined {
  if (period < MUHAMED_SPLIT_FROM || preview?.period.periodKey !== period
    || !Number.isFinite(Date.parse(preview.snapshot.sourceCheckedAt))) return;
  const source = preview.attendanceSources?.find(row => row.employee === MUHAMED_DAY_NAME
    && row.fromDate === MUHAMED_DAY_FROM && row.ownerConfirmedDates !== undefined);
  if (source) return {
    dates: [...source.appDates, ...(source.calendarConfirmedDates ?? [])]
      .filter(date => !source.calendarExcludedDates?.includes(date)),
    checkedThrough: new Intl.DateTimeFormat('sv-SE', { timeZone: 'Europe/Moscow' })
      .format(new Date(preview.snapshot.sourceCheckedAt)),
  };
}

export function muhamedMidMonthAttendance(period: string, asOf: string, evidence?: AttendanceEvidence) {
  const cutoff = `${period}-16`;
  const through = [cutoff, asOf].sort()[0];
  if (!evidence || evidence.checkedThrough < through || through < `${period}-01`) return null;
  const days = new Set(evidence.dates.filter(date => date.startsWith(period + '-') && date <= through)).size;
  return { days, through, amountMinor: days * muhamedDayRate(period) * 100 };
}
