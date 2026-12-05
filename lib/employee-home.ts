import { readEmployeeRetailPromoParticipant } from './employee-retail-promo-access';
import { retailPromoPeriodDates } from './payroll-retail-promo-period';
import { FILM_TRAINEE_NAME } from './payroll-trainee';
import { payrollFeatureState } from './payroll-features';
import { hasMuhamedPaidPayroll } from './muhamed-paid-payroll';
import 'server-only';
import { getEmployeeWorkdaySnapshot } from '@/lib/employee-workday-snapshot';
import { prisma } from '@/lib/prisma';
import { getMoscowDateKey, usesRetailCashHandover } from '@/lib/workday';
import { buildInitialScheduleRange } from '@/lib/workday-schedule';
import { serializeEmployeeVacation } from '@/lib/employee-vacation';

function serializeScheduleEntry(entry: {
  id: number;
  userId: number;
  date: string;
  department: string;
  status: string;
  user?: { id: number; name: string; department: string };
}) {
  return {
    id: entry.id,
    userId: entry.userId,
    date: entry.date,
    department: entry.department,
    status: entry.status,
    user: entry.user,
  };
}

export async function loadEmployeeHome(user: { id: number; name: string; department: string; qrScanMode?: string; portalArea?: string; workdayControlMode?: string; payrollName?: string | null; role?: string; isActive?: boolean }) {

  const today = getMoscowDateKey();
  const { dates, monthKey: initialScheduleMonth } = buildInitialScheduleRange(today);

  const [ownSchedule, departmentSchedule, departmentUsers, workdaySnapshot, ownVacations, departmentVacations] = await Promise.all([
    prisma.workScheduleEntry.findMany({
      where: { userId: user.id, date: { in: dates } },
      orderBy: { date: 'asc' },
    }),
    prisma.workScheduleEntry.findMany({
      where: { department: user.department, date: { in: dates } },
      include: { user: { select: { id: true, name: true, department: true } } },
      orderBy: [{ date: 'asc' }, { user: { name: 'asc' } }],
    }),
    prisma.user.findMany({
      where: { role: 'EMPLOYEE', isActive: true, department: user.department },
      select: { id: true, name: true, department: true },
      orderBy: { name: 'asc' },
    }),
    getEmployeeWorkdaySnapshot(user),
    prisma.employeeVacation.findMany({
      where: { userId: user.id, status: 'active', dateFrom: { lte: dates[dates.length - 1] }, dateTo: { gte: dates[0] } },
      orderBy: [{ dateFrom: 'asc' }, { createdAt: 'asc' }],
    }),
    prisma.employeeVacation.findMany({
      where: {
        department: user.department,
        status: 'active',
        dateFrom: { lte: dates[dates.length - 1] },
        dateTo: { gte: dates[0] },
        user: { role: 'EMPLOYEE', isActive: true, department: user.department },
      },
      include: { user: { select: { id: true, name: true, department: true } } },
      orderBy: [{ dateFrom: 'asc' }, { user: { name: 'asc' } }],
    }),
  ]);

  const payrollEnabled = payrollFeatureState().employeeEnabled;
  const payrollPaidHistory = payrollEnabled && hasMuhamedPaidPayroll(user);
  const retailPromoParticipant = payrollEnabled && today.startsWith(retailPromoPeriodDates.from.slice(0, 7))
    && !!await readEmployeeRetailPromoParticipant(user).catch(() => null);
  return {
    cashMetadataFirstEnabled: process.env.CASH_OPERATION_METADATA_FIRST_ENABLED !== '0',
    payrollEnabled: payrollPaidHistory || (user.department !== 'procurement' && (!usesRetailCashHandover(user) || user.payrollName === FILM_TRAINEE_NAME) && payrollEnabled),
    ...(payrollPaidHistory ? { payrollPaidHistory: true } : {}),
    retailPromoParticipant,
    user: { id: user.id, name: user.name, department: user.department, qrScanMode: user.qrScanMode, portalArea: user.portalArea, workdayControlMode: user.workdayControlMode },
    today: today,
    initialScheduleMonth,
    ownSchedule: ownSchedule.map(serializeScheduleEntry),
    departmentSchedule: departmentSchedule.map(serializeScheduleEntry),
    departmentUsers: departmentUsers,
    departmentWorkdays: workdaySnapshot.departmentWorkdays,
    todayWorkDay: workdaySnapshot.workDay,
    unfinishedWorkDay: workdaySnapshot.unfinishedWorkDay,
    shiftControl: workdaySnapshot.shiftControl,
    cashOperations: workdaySnapshot.cashOperations,
    requiredIssues: workdaySnapshot.requiredIssues,
    paymentChecks: workdaySnapshot.paymentChecks,
    closeExceptionRequest: workdaySnapshot.closeExceptionRequest,
    cashEncashmentExceptionRequest: workdaySnapshot.cashEncashmentExceptionRequest,
    shiftCorrection: workdaySnapshot.shiftCorrection,
    ownVacations: ownVacations.map(serializeEmployeeVacation),
    departmentVacations: departmentVacations.map(serializeEmployeeVacation),
  };
}
