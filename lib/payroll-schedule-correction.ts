import { validPayrollDate } from './payroll-day-review';

export type PayrollScheduleCorrection = {
  date: string;
  status: 'working' | 'reset' | 'exclude' | 'restore';
};

/** Corrections are supplied in save order, oldest first. */
export function applyPayrollScheduleCorrections(input: {
  periodKey: string;
  today: string;
  dates: readonly string[];
  corrections: readonly PayrollScheduleCorrection[];
  monthOpen: boolean;
}): string[] {
  const dates = new Set(input.dates);
  if (input.monthOpen) {
    const excludedDates = new Set<string>();
    for (const { date, status } of input.corrections) {
      if (!validPayrollDate(date) || !date.startsWith(input.periodKey + '-') || date >= input.today) continue;
      if (status === 'working') dates.add(date);
      else if (status === 'reset' && !input.dates.includes(date)) dates.delete(date);
      else if (status === 'exclude') excludedDates.add(date);
      else if (status === 'restore') excludedDates.delete(date);
    }
    for (const date of excludedDates) dates.delete(date);
  }
  return [...dates].sort();
}
