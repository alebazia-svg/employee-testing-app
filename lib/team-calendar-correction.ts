import 'server-only';
import { Prisma, type PrismaClient } from '@prisma/client';
import { calendarCorrectionSourceId, CALENDAR_CORRECTION_SOURCE, parseCalendarWorkingCorrection } from './team-calendar-fact';
import { PAYROLL_DAY_EXCLUSION_SOURCE, parsePayrollDayExclusion } from './payroll-calendar-corrections';
import { readPayrollAttendanceSnapshotPayload } from './payroll-attendance-snapshot';
import { getMoscowDateKey } from './workday';
import { APP_ATTENDANCE_FROM } from './team-attendance';
import { isValidScheduleDateKey } from './workday-schedule';

export async function markCalendarWorking(db: PrismaClient, input: {
  employeeId: number; date: string; reason: string; status: 'working' | 'reset' | 'exclude' | 'restore';
  requestId: string; expectedCorrectionId: string | null;
  actor: { id: number; name: string; role: string }; now?: Date;
}) {
  const now = input.now ?? new Date();
  if (input.actor.role !== 'ADMIN') throw new Error('CALENDAR_FORBIDDEN');
  const payrollOnly = input.status === 'exclude' || input.status === 'restore';
  const reason = typeof input.reason === 'string' ? input.reason.trim() : '';
  if (!reason || reason.length > 500 || typeof input.date !== 'string' || !isValidScheduleDateKey(input.date)
    || input.date < APP_ATTENDANCE_FROM || input.date > getMoscowDateKey(now)
    || !['working', 'reset', 'exclude', 'restore'].includes(input.status)
    || (payrollOnly && input.date >= getMoscowDateKey(now))
    || typeof input.requestId !== 'string' || !/^[a-f0-9-]{36}$/i.test(input.requestId)
    || !(input.expectedCorrectionId === null || typeof input.expectedCorrectionId === 'string')) throw new Error('CALENDAR_INVALID_CORRECTION');
  // Extend the existing immutable ADMIN repair-event audit. No receipts or
  // deliveries: calendar corrections never send inbox/push notifications.
  const sourceId = calendarCorrectionSourceId(input.employeeId, input.date);
  const sourceType = payrollOnly ? PAYROLL_DAY_EXCLUSION_SOURCE : CALENDAR_CORRECTION_SOURCE;
  const eventKey = `calendar-fact-correction:${input.requestId}`;
  for (let attempt = 0; attempt < 3; attempt++) {
    try {
      return await db.$transaction(async tx => {
        const employee = await tx.user.findFirst({ where: { id: input.employeeId, role: 'EMPLOYEE', isActive: true,
          department: { in: ['retail', 'wholesale', 'procurement'] } }, select: { id: true } });
        if (!employee) throw new Error('CALENDAR_EMPLOYEE_NOT_FOUND');
        const periodKey = input.date.slice(0, 7);
        await tx.$queryRaw`SELECT id FROM "PayrollPeriod" WHERE "periodKey" = ${periodKey} FOR UPDATE`;
        const closed = await tx.payrollPeriod.findFirst({
          where: { periodKey, OR: [{ status: 'CLOSED' }, { runs: { some: { status: 'FINAL' } } }] },
          select: { id: true },
        });
        await tx.$queryRaw`SELECT id FROM "User" WHERE id = ${employee.id} FOR UPDATE`;
        const existing = await tx.adminInboxEvent.findUnique({ where: { eventKey } });
        if (existing) {
          if (existing.sourceType !== sourceType || existing.sourceId !== sourceId) throw new Error('CALENDAR_INVALID_CORRECTION');
          return existing;
        }
        const latest = await tx.adminInboxEvent.findFirst({ where: { sourceType, sourceId }, orderBy: [{ occurredAt: 'desc' }, { id: 'desc' }] });
        if ((latest?.id ?? null) !== input.expectedCorrectionId) throw new Error('CALENDAR_STALE_CORRECTION');
        if (input.status === 'reset' && (!latest || parseCalendarWorkingCorrection(latest.body)?.status !== 'working')) throw new Error('CALENDAR_INVALID_CORRECTION');
        if (payrollOnly) {
          if (closed) throw new Error('CALENDAR_PAYROLL_CLOSED');
          const excluded = latest && parsePayrollDayExclusion(latest.body) === 'exclude';
          if (input.status === 'restore' && !excluded || input.status === 'exclude' && excluded) {
            throw new Error('CALENDAR_STALE_CORRECTION');
          }
          if (input.status === 'exclude') {
            const saved = await tx.payrollAttendanceSnapshot.findUnique({ where: { periodKey } });
            const payload = saved && readPayrollAttendanceSnapshotPayload(saved.payload, periodKey);
            const source = payload && payload.attendanceSources?.find(row => row.userId === employee.id);
            const reviewSource = payload && payload.dayReviewSources?.find(row => row.userId === employee.id);
            if (!source?.appDates.includes(input.date) && !source?.googleFallbackDates.includes(input.date)
              && !reviewSource?.dates.includes(input.date)) throw new Error('CALENDAR_PAYROLL_DAY_NOT_COUNTED');
          }
        }
        const titles = {
          working: 'Учтён рабочий день без QR', reset: 'Отменено ручное исправление дня',
          exclude: 'День исключён из расчёта зарплаты', restore: 'День возвращён в расчёт зарплаты',
        };
        return tx.adminInboxEvent.create({ data: {
          eventKey, type: payrollOnly ? 'workday.payroll_day_corrected' : 'workday.calendar_corrected', title: titles[input.status],
          body: JSON.stringify({ version: 1, userId: employee.id, date: input.date, status: input.status,
            countsForPayroll: !closed, actorId: input.actor.id, actorName: input.actor.name, reason, correctedAt: now.toISOString() }),
          href: `/admin/attendance?date=${input.date}`, sourceType,
          sourceId, occurredAt: now,
        } });
      }, { isolationLevel: Prisma.TransactionIsolationLevel.Serializable });
    } catch (error) {
      if (error instanceof Prisma.PrismaClientKnownRequestError && ['P2034', 'P2002'].includes(error.code) && attempt < 2) continue;
      throw error;
    }
  }
  throw new Error('CALENDAR_STALE_CORRECTION');
}
