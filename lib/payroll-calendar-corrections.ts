import type { Prisma } from '@prisma/client';
import { CALENDAR_CORRECTION_SOURCE, parseCalendarWorkingCorrection } from './team-calendar-fact';
import type { PayrollScheduleCorrection } from './payroll-schedule-correction';
import { getMoscowDateKey } from './workday';

export const PAYROLL_DAY_EXCLUSION_SOURCE = 'workday_payroll_day_exclusion';

// These two calendar confirmations predate the payroll flag. The owner
// approved both existing records for the open December 2026 payroll.
const approvedLegacyMuhamedDays = new Map([
  ['cmx6qn96g005x1368ju5h6njg', '2026-12-02'],
  ['cmxdi0bus0028t46d7xnu6vuq', '2026-12-07'],
]);

export async function readCalendarPayrollCorrections(
  db: Pick<Prisma.TransactionClient, 'adminInboxEvent'>,
  periodKey: string,
  employeeId?: number,
) {
  const events = await db.adminInboxEvent.findMany({
    where: { sourceType: { in: [CALENDAR_CORRECTION_SOURCE, PAYROLL_DAY_EXCLUSION_SOURCE] },
      sourceId: employeeId === undefined ? { contains: `:${periodKey}-` } : { startsWith: `${employeeId}:${periodKey}-` } },
    orderBy: [{ occurredAt: 'asc' }, { id: 'asc' }],
    select: { body: true, id: true, sourceType: true, sourceId: true },
  });
  const today = getMoscowDateKey();
  return events.flatMap((event): Array<PayrollScheduleCorrection & { id: string; userId: number }> => {
    if (event.sourceType === PAYROLL_DAY_EXCLUSION_SOURCE) {
      const [employee, date] = event.sourceId?.split(':') ?? [];
      const status = parsePayrollDayExclusion(event.body);
      return status && date?.startsWith(periodKey + '-') && date < today
        ? [{ id: event.id, date, userId: Number(employee), status }] : [];
    }
    const row = parseCalendarWorkingCorrection(event.body);
    if (!row || row.date >= today) return [];
    const approvedLegacyDay = row.countsForPayroll === undefined
      && row.userId === 11 && row.status === 'working'
      && approvedLegacyMuhamedDays.get(event.id) === row.date;
    return row.countsForPayroll === true || approvedLegacyDay
      ? [{ id: event.id, date: row.date, userId: row.userId, status: row.status }] : [];
  });
}

export function parsePayrollDayExclusion(body: string): 'exclude' | 'restore' | null {
  try {
    const { status } = JSON.parse(body);
    return status === 'exclude' || status === 'restore' ? status : null;
  } catch {
    return null;
  }
}
