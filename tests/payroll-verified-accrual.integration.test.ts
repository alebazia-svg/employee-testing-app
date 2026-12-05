import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import test from 'node:test';
import { PrismaClient } from '@prisma/client';
import { readPersonalCurrentResult, saveVerifiedPersonalAccruals } from '../lib/payroll-current-store';
import { getPayrollOneCSourceFingerprint } from '../lib/payroll-one-c-control-aggregate';
import { getRetailPromoRulesFingerprint, saveRefreshedRetailPromoProof } from '../lib/payroll-retail-promo-store';
import type { PayrollOneCControlSlice } from '../lib/payroll-one-c-control-snapshots';

const periodKey = '2026-12';
const now = new Date('2026-12-05T09:00:00Z');

function slice(date: string): PayrollOneCControlSlice {
  return {
    version: 2, dateFrom: date, dateTo: date,
    close: { date, ready: true, executionDate: date, finishedAt: date, costDocument: 'QA', blockingIssues: [] },
    source: { contractVersion: 'payroll-sales-facts-v2', checkedAt: date, extractedAt: date, pages: 1 },
    sales: { rows: [], managerKeys: [], summary: { sourceRows: 0, normalizedRows: 0, managerCount: 0, revenue: 0, cost: 0, grossProfit: 0,
      missingManagerRows: 0, missingCustomerRows: 0, missingProductRows: 0, costReviewRows: 0, costCalculationPendingRows: 0 } },
    purchases: { contractVersion: 'payroll-purchase-attribution-v1', employeeRef: 'QA', employeeName: 'Тохов Астемир', documentCount: 0,
      reviewDocumentCount: 0, ignoredOtherDocumentCount: 0, settlements: [] },
  };
}

test('December managers keep a dated accrual across a failed verification and recover automatically', {
  skip: !process.env.PAYROLL_VERIFIED_ACCRUAL_TEST_DATABASE_URL,
}, async () => {
  const url = new URL(process.env.PAYROLL_VERIFIED_ACCRUAL_TEST_DATABASE_URL!);
  assert.ok(['127.0.0.1', 'localhost'].includes(url.hostname));
  assert.equal(url.pathname, '/payroll_verified_accrual_local');
  const db = new PrismaClient({ datasources: { db: { url: url.toString() } } });
  const userIds: number[] = [];
  let ownedFixture = false;
  const dailyRows = () => db.payrollOneCControlSnapshot.findMany({ where: { periodKey, kind: 'DAILY' }, orderBy: { dateTo: 'asc' } });
  const publish = async () => {
    const rows = await dailyRows();
    assert.ok(await saveRefreshedRetailPromoProof(db, {
      version: 1, periodKey, verifiedThrough: rows.at(-1)!.dateTo, salesFingerprint: getPayrollOneCSourceFingerprint(rows),
      rulesFingerprint: getRetailPromoRulesFingerprint([]), result: { sales: [], returns: [], issues: [] }, accessory: [],
    }));
  };
  const addDay = (day: number) => {
    const date = `${periodKey}-0${day}`;
    return db.payrollOneCControlSnapshot.create({
      data: { periodKey, kind: 'DAILY', dateFrom: date, dateTo: date, payload: JSON.parse(JSON.stringify(slice(date))),
        contentHash: `test-${day}`, sourceCheckedAt: now },
    });
  };
  try {
    assert.equal(await db.payrollOneCControlSnapshot.count({ where: { periodKey } }), 0);
    assert.equal(await db.payrollRun.count({ where: { period: { periodKey } } }), 0);
    assert.equal(await db.payrollDraftRevision.count({ where: { periodKey } }), 0);
    assert.equal(await db.payrollAttendanceSnapshot.count({ where: { periodKey } }), 0);
    ownedFixture = true;
    const createUser = async (label: string, payrollSalaryType: string, payrollFixedSalary?: number) => {
      const login = 'payroll-verified-test-' + randomUUID();
      const user = await db.user.create({ data: { name: label, login, passwordHash: 'invalid-test-password', role: 'EMPLOYEE',
        portalArea: 'WORKDAY', department: 'retail', payrollName: label, payrollSalaryType, payrollFixedSalary } });
      userIds.push(user.id);
      return user;
    };
    const manager = await createUser('Проверка Начислений', 'retail_sales_bonus');
    const other = await createUser('Проверка Оклада', 'fixed_salary', 24_000);
    let advanceReads = 0;
    const read = (userId: number) => readPersonalCurrentResult(periodKey, userId, db, async () => { advanceReads++; return null; }, now);
    assert.deepEqual(await read(manager.id), { awaitingFirstEstimate: true });
    await db.payrollAttendanceSnapshot.create({ data: { periodKey, sourceCheckedAt: now, payload: {
      version: 1, period: { periodKey, year: 2026, monthIndex: 11 },
      attendanceMode: 'google-sheets', attendanceMessage: '', scheduleMode: 'not-configured', scheduleMessage: '',
      formSummaries: [{ employee: manager.name, formRows: 2, uniqueFormDates: 2, workedDays: 2, lateCount: 0 }], scheduleSummaries: [],
    } } });
    await db.payrollDraftRevision.create({ data: { periodKey, revision: 1, requestId: randomUUID(), createdByUserId: manager.id,
      payload: { manual: { [manager.name]: { workedDays: '2', lateCount: '0', advance: '', comment: '', source: 'manualCorrection' } },
        fixed: {}, purchase: { advance: '', deduction: '', comment: '' }, bonuses: [] },
    } });
    for (let day = 1; day <= 3; day++) await addDay(day);
    await publish();
    const original = await read(manager.id);
    assert.ok(original && 'grossPay' in original);
    assert.equal(original.verifiedThrough, '2026-12-03');
    assert.ok(original.grossPay > 0);
    const unchanged = await read(other.id);
    await saveVerifiedPersonalAccruals(periodKey, db, now);
    const snapshotCount = () => db.payrollOneCControlSnapshot.count({ where: { periodKey, kind: 'PERSONAL_VERIFIED_ACCRUAL' } });
    assert.equal(await snapshotCount(), 1);
    await addDay(4);
    // The nightly refresh can replace even previously verified source revisions.
    await db.payrollOneCControlSnapshot.updateMany({ where: { periodKey, kind: 'DAILY', dateTo: '2026-12-03' }, data: { revision: { increment: 1 } } });
    await saveVerifiedPersonalAccruals(periodKey, db, now);
    const calls = advanceReads;
    const fallback = await read(manager.id);
    assert.deepEqual(fallback, { ...original, sourceFallback: true, accrualOnly: true });
    assert.equal(advanceReads, calls, 'display-only accrual does not read or recreate cash entries');
    const otherDuringFailure = await read(other.id);
    assert.ok(otherDuringFailure && 'grossPay' in otherDuringFailure && unchanged && 'grossPay' in unchanged);
    assert.equal(otherDuringFailure.grossPay, unchanged.grossPay);
    assert.equal(await read(manager.id + 100000), null);
    await publish();
    const updated = await read(manager.id);
    assert.ok(updated && 'verifiedThrough' in updated && updated.verifiedThrough === '2026-12-04' && !updated.sourceFallback);
    await saveVerifiedPersonalAccruals(periodKey, db, now);
    assert.equal(await snapshotCount(), 1);
    await db.user.update({ where: { id: manager.id }, data: { payrollName: null } });
    assert.equal(await read(manager.id), null, 'the stored amount is hidden after payroll identity is revoked');
    assert.equal(await db.payrollRun.count({ where: { period: { periodKey } } }), 0);
    assert.equal(await db.payrollDraftRevision.count({ where: { periodKey } }), 1);
  } finally {
    if (ownedFixture) {
      await db.payrollOneCControlSnapshot.deleteMany({ where: { periodKey } });
      await db.payrollAttendanceSnapshot.deleteMany({ where: { periodKey } });
      await db.payrollDraftRevision.deleteMany({ where: { periodKey } });
    }
    await db.user.deleteMany({ where: { id: { in: userIds } } });
    await db.$disconnect();
  }
});
