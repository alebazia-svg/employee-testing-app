import type { Prisma } from '@prisma/client';
import { CALENDAR_CORRECTION_SOURCE, parseCalendarWorkingCorrection } from './team-calendar-fact';
import { getMoscowDateKey } from './workday';

export async function readCalendarPayrollCorrections(
  db: Pick<Prisma.TransactionClient, 'adminInboxEvent'>,
  periodKey: string,
  employeeId?: number,
) {
  const events = await db.adminInboxEvent.findMany({
    where: { sourceType: CALENDAR_CORRECTION_SOURCE,
      sourceId: employeeId === undefined ? { contains: `:${periodKey}-` } : { startsWith: `${employeeId}:${periodKey}-` } },
    orderBy: [{ occurredAt: 'asc' }, { id: 'asc' }],
    select: { body: true, id: true },
  });
  const today = getMoscowDateKey();
  return events.flatMap(event => {
    const row = parseCalendarWorkingCorrection(event.body);
    return row && row.countsForPayroll === true && row.date < today
      ? [{ id: event.id, date: row.date, userId: row.userId, status: row.status }] : [];
  });
}
