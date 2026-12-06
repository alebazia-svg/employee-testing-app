import { getPayrollOneCSourceFingerprint } from './payroll-one-c-control-aggregate';
import { readEarlierRetailPromo, readStoredRetailPromo } from './payroll-retail-promo-store';
import { retailPromo } from './payroll-retail-promo';
import { overlayApprovedDays } from './payroll-day-review-store';
import { readPayrollAttendanceSnapshotPayload } from './payroll-attendance-snapshot';
import 'server-only';
import { prisma } from './prisma';
import type { Prisma, PrismaClient } from '@prisma/client';
import { calculateLastVerifiedPersonalPayroll, calculatePersonalCurrentPayroll, getPrivatePayrollBinding, type CurrentPayrollEvidence, type PersonalCurrentPayroll } from './payroll-current-read';
import { buildFixedPayrollRows, buildPayrollEmployeeDirectory } from './payroll-calculation-engine';
import { roundEmployeeEarnings } from './employee-payroll-estimate';
import type { PayrollSalesClassificationRule } from './payroll-sales-classification';
import { readPersonalPayrollAdvances } from './payroll-settlement-source';
import type { PayrollAdvanceRead } from './payroll-one-c-advances';
import { createHash } from 'node:crypto';
import type { PersonalPayrollSourceMemo } from './payroll-current-read';
import { employeePayrollMonthAt, employeePayrollMonths } from './employee-payroll-view';
import { payrollDraftForAutomaticEstimate } from './payroll-draft';

const memoHost = globalThis as typeof globalThis & { __moboPersonalSalesMemoV1?: Map<string, { fingerprint: string; value: PersonalPayrollSourceMemo }> };
const sourceMemos = memoHost.__moboPersonalSalesMemoV1 ??= new Map();

const personalSnapshotKey = (periodKey: string) => ({ periodKey, kind: 'PERSONAL_VERIFIED_ACCRUAL',
  dateFrom: `${periodKey}-01`, dateTo: `${periodKey}-01` });
type ArchivedAccrual = { identity: string; estimate: PersonalCurrentPayroll };
export type PersonalCurrentResult = PersonalCurrentPayroll | { awaitingFirstEstimate: true } | null;
export type PersonalMonthlySalary = { userId: number; periodKey: string; monthlySalary: number };
export const personalMonthlySalaryName = 'Атабиева Марианна';

async function personalPayrollPeriodIsOpen(tx: Prisma.TransactionClient, periodKey: string) {
  const period = await tx.payrollPeriod.findUnique({ where: { periodKey }, select: { status: true } });
  return period?.status !== 'CLOSED'
    && !(await tx.payrollRun.count({ where: { period: { periodKey }, status: 'FINAL' } }));
}

function readPayrollDirectoryUsers(tx: Prisma.TransactionClient) {
  return tx.user.findMany({ select: { id: true, name: true, role: true, department: true, isActive: true, portalArea: true, payrollName: true,
    payrollSalaryType: true, payrollReportGroup: true, payrollFixedSalary: true, payrollRuleFrom: true, payrollRuleThrough: true } });
}

/** The agreed monthly salary is available independently of sales and attendance. */
export async function readPersonalMonthlySalary(periodKey: string, userId: number, db: PrismaClient = prisma,
  now = new Date()): Promise<PersonalMonthlySalary | null> {
  if (periodKey !== employeePayrollMonthAt(now)) return null;
  return db.$transaction(async tx => {
    if (!await personalPayrollPeriodIsOpen(tx, periodKey)) return null;
    const users = await readPayrollDirectoryUsers(tx);
    const name = getPrivatePayrollBinding(users, userId);
    if (name !== personalMonthlySalaryName || users.find(user => user.id === userId)?.portalArea !== 'WORKDAY') return null;
    const employee = buildPayrollEmployeeDirectory(users, periodKey)[name];
    if (employee?.salaryType !== 'fixed_salary') return null;
    const salary = buildFixedPayrollRows({}, periodKey, { [name]: employee })[0]?.fixedSalary;
    if (salary === undefined || salary <= 0 || !Number.isSafeInteger(Math.round(salary * 100))) return null;
    return { userId, periodKey, monthlySalary: Math.round(salary * 100) / 100 };
  }, { isolationLevel: 'RepeatableRead' });
}

async function loadPersonalEvidence(tx: Prisma.TransactionClient, periodKey: string, userId?: number) {
  if (!await personalPayrollPeriodIsOpen(tx, periodKey)) return null;
  const [users, slices, attendance, draft, finbox, classificationRules, supplierRules] = await Promise.all([
    readPayrollDirectoryUsers(tx),
    tx.payrollOneCControlSnapshot.findMany({ where: { periodKey, kind: 'DAILY' }, orderBy: { dateFrom: 'asc' }, select: { kind: true, dateFrom: true, dateTo: true, contentHash: true, revision: true, payload: true } }),
    tx.payrollAttendanceSnapshot.findUnique({ where: { periodKey }, select: { payload: true, sourceCheckedAt: true, updatedAt: true } }),
    tx.payrollDraftRevision.findFirst({ where: { periodKey }, orderBy: { revision: 'desc' }, select: { payload: true, revision: true } }),
    tx.payrollFinboxRevision.findFirst({ where: { periodKey }, orderBy: { revision: 'desc' }, select: { amountCents: true } }),
    tx.payrollClassificationRule.findMany({ orderBy: [{ priority: 'asc' }, { id: 'asc' }] }),
    tx.payrollPurchaseSupplierRule.findMany({ orderBy: [{ isActive: 'desc' }, { supplierName: 'asc' }] }),
  ]);
  const retailPromo = await readStoredRetailPromo(tx, {
    periodKey, verifiedThrough: slices.at(-1)?.dateTo ?? '', salesFingerprint: getPayrollOneCSourceFingerprint(slices),
  }, classificationRules as unknown as PayrollSalesClassificationRule[]);
  const rawAttendance = attendance ? readPayrollAttendanceSnapshotPayload(attendance.payload, periodKey) : null;
  const personalAttendance = attendance && rawAttendance ? { ...attendance, payload: await overlayApprovedDays(tx, rawAttendance, userId) } : attendance;
  return { users, slices, retailPromo: retailPromo?.snapshot, retailPromoNeedsReview: retailPromo?.state === 'review', attendance: personalAttendance, draft: payrollDraftForAutomaticEstimate(periodKey, draft),
    finboxAmount: finbox ? (finbox.amountCents / 100).toFixed(2) : null,
    classificationRules: classificationRules as unknown as PayrollSalesClassificationRule[], supplierRules };
}

function sourceMemo(periodKey: string, evidence: CurrentPayrollEvidence) {
  const visible = employeePayrollMonths(employeePayrollMonthAt());
  for (const key of sourceMemos.keys()) if (!visible.includes(key)) sourceMemos.delete(key);
  const fingerprint = createHash('sha256').update(JSON.stringify([evidence.slices, evidence.classificationRules])).digest('hex');
  let memo = sourceMemos.get(periodKey);
  if (!memo || memo.fingerprint !== fingerprint) {
    memo = { fingerprint, value: new Map() };
    if (visible.includes(periodKey)) sourceMemos.set(periodKey, memo);
  }
  return memo.value;
}

function managerIdentity(users: NonNullable<Awaited<ReturnType<typeof loadPersonalEvidence>>>['users'], userId: number, periodKey: string) {
  const name = getPrivatePayrollBinding(users, userId);
  const user = users.find(value => value.id === userId);
  if (!name || user?.portalArea !== 'WORKDAY') return null;
  const salaryType = buildPayrollEmployeeDirectory(users, periodKey)[name]?.salaryType;
  if (salaryType !== 'retail_sales_bonus' && salaryType !== 'wholesale_percent') return null;
  return JSON.stringify([userId, name, salaryType, user.payrollRuleFrom, user.payrollRuleThrough, user.payrollReportGroup]);
}

function savedAccruals(value: unknown): ArchivedAccrual[] {
  const stored = value as { version?: number; entries?: ArchivedAccrual[] } | null;
  return stored?.version === 1 && Array.isArray(stored.entries)
    ? stored.entries.filter(row => row && typeof row.identity === 'string' && row.estimate) : [];
}

function isArchivedEstimate(value: PersonalCurrentPayroll, userId: number, periodKey: string, today: string) {
  const through = value.verifiedThrough;
  const date = new Date(`${through}T12:00:00Z`);
  return value.userId === userId && value.periodKey === periodKey && Number.isFinite(value.grossPay)
    && typeof through === 'string' && through.startsWith(`${periodKey}-`) && /^20\d{2}-\d{2}-\d{2}$/.test(through)
    && Number.isFinite(date.getTime()) && date.toISOString().slice(0, 10) === through
    && through <= today && Array.isArray(value.earnings)
    && value.earnings.every(row => row && typeof row.label === 'string' && typeof row.amount === 'number')
    && !!roundEmployeeEarnings(value.earnings);
}

/** Snapshot only the employee accrual. Neither 1C cash nor payroll runs are written here. */
export async function saveVerifiedPersonalAccruals(periodKey: string, db: PrismaClient = prisma, now = new Date()) {
  const today = new Intl.DateTimeFormat('sv-SE', { timeZone: 'Europe/Moscow' }).format(now);
  if (periodKey !== today.slice(0, 7)) return;
  const key = personalSnapshotKey(periodKey);
  const where = { periodKey_kind_dateFrom_dateTo: key };
  await db.$transaction(async tx => {
    const evidence = await loadPersonalEvidence(tx, periodKey);
    if (!evidence?.slices.length || !evidence.attendance || evidence.retailPromoNeedsReview) return;
    const existing = await tx.payrollOneCControlSnapshot.findUnique({ where, select: { payload: true, contentHash: true } });
    const previous = new Map(savedAccruals(existing?.payload).map(row => [row.identity, row.estimate]));
    const memo = sourceMemo(periodKey, evidence);
    const entries = evidence.users.flatMap(user => {
      const identity = managerIdentity(evidence.users, user.id, periodKey);
      if (!identity) return [];
      const saved = previous.get(identity);
      const old = saved && isArchivedEstimate(saved, user.id, periodKey, today) ? saved : undefined;
      const current = calculatePersonalCurrentPayroll(periodKey, user.id, evidence, now, memo);
      const estimate = current && isArchivedEstimate(current, user.id, periodKey, today)
        && (!old || current.verifiedThrough >= old.verifiedThrough) ? current : old;
      return estimate ? [{ identity, estimate: { ...estimate, advance: null } }] : [];
    }).sort((left, right) => left.estimate.userId - right.estimate.userId);
    if (!entries.length) return;
    const payload = JSON.parse(JSON.stringify({ version: 1, entries })) as Prisma.InputJsonValue;
    const contentHash = createHash('sha256').update(JSON.stringify(payload)).digest('hex');
    if (existing?.contentHash === contentHash) return;
    const data = { payload, contentHash, sourceCheckedAt: now };
    await tx.payrollOneCControlSnapshot.upsert({ where, create: { ...key, ...data }, update: { ...data, revision: { increment: 1 } } });
  }, { isolationLevel: 'Serializable', timeout: 15000 });
}

export async function checkpointVerifiedPersonalAccruals(periodKey: string) {
  try {
    await saveVerifiedPersonalAccruals(periodKey);
  } catch {
    // A snapshot cache must not fail the source refresh or publish a partial calculation.
    console.error('Failed to store verified personal payroll accruals');
  }
}

// Reads remain read-only, including ADMIN's preview.
export async function readPersonalCurrentResult(periodKey: string, userId: number, db: PrismaClient = prisma,
  readAdvances: (period: string) => Promise<PayrollAdvanceRead | null> = readPersonalPayrollAdvances,
  now = new Date()): Promise<PersonalCurrentResult> {
  const today = new Intl.DateTimeFormat('sv-SE', { timeZone: 'Europe/Moscow' }).format(now);
  const result = await db.$transaction(async tx => {
    const evidence = await loadPersonalEvidence(tx, periodKey, userId);
    if (!evidence) return null;
    const memo = sourceMemo(periodKey, evidence);
    const identity = managerIdentity(evidence.users, userId, periodKey);
    let calculation;
    try {
      calculation = calculateLastVerifiedPersonalPayroll(periodKey, userId, evidence, now, memo);
    } catch (error) {
      if (!identity) throw error;
      calculation = null;
    }
    if (!identity) return { evidence, memo, calculation };
    const archive = await tx.payrollOneCControlSnapshot.findUnique({
      where: { periodKey_kind_dateFrom_dateTo: personalSnapshotKey(periodKey) }, select: { payload: true },
    });
    const matches = savedAccruals(archive?.payload).filter(row => row.identity === identity
      && isArchivedEstimate(row.estimate, userId, periodKey, today));
    const saved = matches.length === 1 ? matches[0].estimate : null;
    if (calculation && !calculation.sourceFallback && (!saved || calculation.verifiedThrough >= saved.verifiedThrough)) {
      return { evidence, memo, calculation };
    }
    let earlier = null;
    if (evidence.retailPromoNeedsReview && (!saved || saved.verifiedThrough < evidence.slices.at(-1)!.dateTo)) {
      const promo = await readEarlierRetailPromo(tx, periodKey, evidence.slices, evidence.classificationRules);
      for (const proof of promo ? [promo, null] : [null]) {
        const slices = evidence.slices.filter(row => proof ? row.dateTo <= proof.verifiedThrough : row.dateTo < retailPromo.from);
        try {
          earlier = calculatePersonalCurrentPayroll(periodKey, userId, {
            ...evidence, slices, retailPromo: proof, retailPromoNeedsReview: false,
          }, now, memo);
        } catch {
          // A malformed earlier snapshot cannot be used as evidence.
        }
        if (earlier) break;
      }
    }
    const accrued = earlier && (!saved || earlier.verifiedThrough > saved.verifiedThrough) ? earlier : saved;
    if (accrued && (!calculation || accrued.verifiedThrough >= calculation.verifiedThrough)) {
      return { cached: { ...accrued, advance: null, sourceFallback: true, accrualOnly: true } as const };
    }
    return calculation ? { evidence, memo, calculation } : { awaitingFirstEstimate: true } as const;
  }, { isolationLevel: 'RepeatableRead' });
  if (!result) return null;
  if ('cached' in result && result.cached) return result.cached;
  if ('awaitingFirstEstimate' in result && result.awaitingFirstEstimate) return { awaitingFirstEstimate: true };
  const { calculation, evidence, memo } = result;
  // No external read for unknown/unbound employees or blocked calculations.
  if (!calculation || !evidence) return null;
  let advances: PayrollAdvanceRead | null;
  try { advances = await readAdvances(periodKey); } catch { advances = null; }
  const slices = evidence.slices.filter(row => row.dateTo <= calculation.verifiedThrough);
  const refreshed = calculatePersonalCurrentPayroll(periodKey, userId, { ...evidence, slices, advances }, now, memo);
  return refreshed ? { ...refreshed, ...(calculation.sourceFallback ? { sourceFallback: true } : {}) } : null;
}

export async function readStoredPersonalCurrentPayroll(...args: Parameters<typeof readPersonalCurrentResult>) {
  const result = await readPersonalCurrentResult(...args);
  return result && !('awaitingFirstEstimate' in result) ? result : null;
}
