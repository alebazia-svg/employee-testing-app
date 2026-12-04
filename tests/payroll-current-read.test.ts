import assert from 'node:assert/strict';
import { test } from 'node:test';
import { calculateLastVerifiedPersonalPayroll, calculatePersonalCurrentPayroll, getPrivatePayrollBinding, type CurrentPayrollEvidence, type PersonalPayrollSourceMemo } from '../lib/payroll-current-read';
import type { PayrollOneCControlSlice } from '../lib/payroll-one-c-control-snapshots';
import { payrollDraftForAutomaticEstimate } from '../lib/payroll-draft';
import { prepareDailyPayrollInputs } from '../lib/payroll-daily-calculation';
import { buildDailyPayrollBase } from '../lib/payroll-daily-calculation';
import * as engine from '../lib/payroll-calculation-engine';

function evidence(periodKey = '2026-10'): CurrentPayrollEvidence {
  const date = periodKey + '-01';
  const slice: PayrollOneCControlSlice = {
    version: 2, dateFrom: date, dateTo: date,
    close: { date, ready: true, executionDate: date, finishedAt: `${date} 22:00:00`, costDocument: 'test', blockingIssues: [] },
    source: { contractVersion: 'payroll-sales-facts-v2', checkedAt: date, extractedAt: date, pages: 1 },
    sales: { rows: [], managerKeys: [], summary: { sourceRows: 0, normalizedRows: 0, managerCount: 0, revenue: 0, cost: 0, grossProfit: 0,
      missingManagerRows: 0, missingCustomerRows: 0, missingProductRows: 0, costReviewRows: 0, costCalculationPendingRows: 0 } },
    purchases: { contractVersion: 'payroll-purchase-attribution-v1', employeeRef: 'test', employeeName: 'Тохов Астемир', documentCount: 0,
      reviewDocumentCount: 0, ignoredOtherDocumentCount: 0, settlements: [] },
  };
  return {
    users: [{ id: 7, name: 'Зухра', role: 'EMPLOYEE', department: 'retail', isActive: true, payrollName: 'Абшаева Зухра',
      payrollSalaryType: 'retail_sales_bonus', payrollReportGroup: null, payrollFixedSalary: null, payrollRuleFrom: null, payrollRuleThrough: null }],
    slices: [{ dateFrom: date, dateTo: date, payload: slice }],
    draft: { revision: 1, payload: { manual: { 'Абшаева Зухра': { workedDays: '2', lateCount: '0', advance: '', comment: '', source: 'manualCorrection' } },
      fixed: {}, purchase: { advance: '', deduction: '', comment: '' }, bonuses: [] } },
    attendance: { sourceCheckedAt: new Date('2026-10-02T08:00:00Z'), updatedAt: new Date('2026-10-02T08:00:00Z'),
      payload: { version: 1, period: { monthIndex: Number(periodKey.slice(5)) - 1, year: 2026, periodKey }, attendanceMode: 'google-sheets', attendanceMessage: '',
        scheduleMode: 'not-configured', scheduleMessage: '', formSummaries: [], scheduleSummaries: [] } },
    finboxAmount: null, classificationRules: [], supplierRules: [],
  };
}
test('server uses persisted correction and exact binding; never mutates evidence', () => {
  const input = evidence(); const before = JSON.stringify(input);
  const result = calculatePersonalCurrentPayroll('2026-10', 7, input);
  assert.ok(result); assert.equal(result.userId, 7); assert.equal(result.verifiedThrough, '2026-10-01');
  assert.equal(result.grossPay, 4200); // 2 × 600 plus unchanged 3000 discipline formula, not exposed separately.
  assert.deepEqual(result.earnings?.filter(row => row.amount), [{ label: 'Выходы', amount: 1200 }]);
  assert.equal(JSON.stringify(input), before);
});
test('reused aliases, duplicate binding, missing binding, inactive or wrong viewer fail closed', () => {
  for (const mutate of [
    (input: CurrentPayrollEvidence) => { input.users[0].payrollName = null; },
    (input: CurrentPayrollEvidence) => { input.users[0].isActive = false; },
    (input: CurrentPayrollEvidence) => { input.users.push({ ...input.users[0], id: 8, isActive: false }); },
    (input: CurrentPayrollEvidence) => { input.users.push({ ...input.users[0], id: 8, payrollName: null, name: 'Абшаева Зухра' }); },
  ]) {
    const input = evidence(); mutate(input); assert.equal(getPrivatePayrollBinding(input.users, 7), null);
    assert.equal(calculatePersonalCurrentPayroll('2026-10', 7, input), null);
  }
  assert.equal(calculatePersonalCurrentPayroll('2026-10', 8, evidence()), null);
});
test('missing persistence or attendance, unverified source and date gaps never become zero', () => {
  for (const mutate of [
    (input: CurrentPayrollEvidence) => { input.draft = null; },
    (input: CurrentPayrollEvidence) => { input.attendance = null; },
    (input: CurrentPayrollEvidence) => { input.slices = []; },
    (input: CurrentPayrollEvidence) => { input.slices.push(input.slices[0]); },
    (input: CurrentPayrollEvidence) => { input.slices[0].dateFrom = input.slices[0].dateTo = '2026-10-02'; Object.assign(input.slices[0].payload as object, { dateFrom: '2026-10-02', dateTo: '2026-10-02' }); },
  ]) { const input = evidence(); mutate(input); assert.equal(calculatePersonalCurrentPayroll('2026-10', 7, input), null); }
});
test('non-payroll-impacting raw cost flags do not override shared ADMIN classification', () => {
  const input = evidence();
  const summary = (input.slices[0].payload as PayrollOneCControlSlice).sales.summary;
  summary.costReviewRows = 192; summary.costCalculationPendingRows = 16;
  assert.equal(calculatePersonalCurrentPayroll('2026-10', 7, input)?.grossPay, 4200);
});
test('cost-dependent credit remuneration remains blocked until cost is calculated', () => {
  const input = evidence();
  const sales = (input.slices[0].payload as PayrollOneCControlSlice).sales;
  sales.rows = [{ manager: 'Абшаева Зухра', managerRef: 'manager', client: 'Кредит/Рассрочка', clientRef: 'client',
    category: 'Смартфоны (хар-ки)', categoryRef: 'category', item: 'iPhone 17', productRef: 'product', article: '',
    quantity: 1, revenue: 120000, cost: 100000, grossProfit: 20000, sourceRows: 1, costReviewRows: 0, costCalculationPendingRows: 1 }];
  sales.summary.costCalculationPendingRows = 1;
  assert.equal(calculatePersonalCurrentPayroll('2026-10', 7, input), null);
});
test('the last checked cutoff is contiguous: never omit a disputed day and include later sales', () => {
  const input = evidence();
  const day = (date: string) => {
    const row = structuredClone(input.slices[0]);
    row.dateFrom = row.dateTo = date;
    Object.assign(row.payload as object, { dateFrom: date, dateTo: date });
    return row;
  };
  const disputed = day('2026-10-02');
  (disputed.payload as PayrollOneCControlSlice).sales.rows = [{ manager: 'Абшаева Зухра', managerRef: 'manager', client: 'Кредит/Рассрочка', clientRef: 'client',
    category: 'Смартфоны (хар-ки)', categoryRef: 'category', item: 'iPhone 17', productRef: 'product', article: '',
    quantity: 1, revenue: 120000, cost: 100000, grossProfit: 20000, sourceRows: 1, costReviewRows: 0, costCalculationPendingRows: 1 }];
  input.slices.push(disputed, day('2026-10-03'));
  const before = JSON.stringify(input);
  assert.equal(calculatePersonalCurrentPayroll('2026-10', 7, input), null);
  const memo: PersonalPayrollSourceMemo = new Map();
  const previous = calculateLastVerifiedPersonalPayroll('2026-10', 7, input, new Date(), memo);
  assert.equal(previous?.sourceFallback, true);
  assert.equal(previous?.verifiedThrough, '2026-10-01');
  assert.equal(previous?.advance, null, 'fallback does not invent a verified advance');
  assert.deepEqual(calculateLastVerifiedPersonalPayroll('2026-10', 7, input, new Date(), memo), previous);
  assert.equal(JSON.stringify(input), before);
  input.users[0].payrollName = null;
  assert.equal(calculateLastVerifiedPersonalPayroll('2026-10', 7, input, new Date(), memo), null, 'memo cannot grant an obsolete identity access');
});
test('fallback cannot repair missing, duplicate or malformed source days', () => {
  for (const mutate of [
    (input: CurrentPayrollEvidence) => { input.slices.push(structuredClone(input.slices[0])); },
    (input: CurrentPayrollEvidence) => { input.attendance = null; },
  ]) { const input = evidence(); mutate(input); assert.equal(calculateLastVerifiedPersonalPayroll('2026-10', 7, input), null); }
  const mismatch = evidence(); mismatch.slices[0].dateTo = '2026-10-03';
  assert.throws(() => calculateLastVerifiedPersonalPayroll('2026-10', 7, mismatch), /Source date mismatch/);
});
test('missing personal day inputs do not trigger pointless historical source recalculations', () => {
  const input = evidence();
  (input.draft!.payload as any).manual = {};
  const second = structuredClone(input.slices[0]);
  second.dateFrom = second.dateTo = '2026-10-02';
  Object.assign(second.payload as object, { dateFrom: second.dateFrom, dateTo: second.dateTo });
  input.slices.push(second);
  const memo: PersonalPayrollSourceMemo = new Map();
  assert.equal(calculateLastVerifiedPersonalPayroll('2026-10', 7, input, new Date(), memo), null);
  assert.equal(memo.size, 1);
});
test('automatic preparation does not mutate input even when attendance is missing', () => {
  const manual = { 'Кумыков Мухаммед': { workedDays: '', lateCount: '', advance: '', comment: '' } };
  const before = JSON.stringify(manual);
  const result = prepareDailyPayrollInputs({ periodKey: '2026-10', manual, attendance: null, finboxAmount: '100',
    directory: { 'Кумыков Мухаммед': { name: 'Кумыков Мухаммед', department: 'Закупки', position: 'Помощник', salaryType: 'purchase_daily', agreedDays: 16 } } });
  assert.equal(result['Кумыков Мухаммед'].workedDays, '16'); assert.equal(JSON.stringify(manual), before);
});
test('advances are separate from gross and require a recent complete source, not an assumed zero', () => {
  const now = new Date('2026-10-22T09:00:00Z');
  const input = evidence();
  const read = { version: 1, periodKey: '2026-10', dateFrom: '2026-10-01', dateTo: '2026-10-22', checkedAt: now.toISOString(), documents: [
    { key: 'doc:1', employeeRef: 'zukhra', employeeName: 'Абшаева Зухра', documentNumber: 'QA', documentDate: '2026-10-22', amount: 2000, periodKey: '2026-10' },
  ], issues: [] };
  input.advances = read;
  const result = calculatePersonalCurrentPayroll('2026-10', 7, input, now);
  assert.equal(result?.advance, 2000); assert.equal(result?.grossPay, 4200);
  for (const patch of [{ checkedAt: '2026-10-21T09:00:00Z' }, { dateTo: '2026-10-21' }, { issues: ['review'] },
    { documents: [...read.documents, ...read.documents] }, { periodKey: '2026-09' }]) {
    input.advances = { ...read, ...patch };
    const changed = calculatePersonalCurrentPayroll('2026-10', 7, input, now);
    assert.equal(changed?.advance, null); assert.equal(changed?.grossPay, 4200);
  }
  input.advances = { ...read, documents: [] };
  assert.equal(calculatePersonalCurrentPayroll('2026-10', 7, input, now)?.advance, 0, 'verified empty source is really zero');
  (input.draft!.payload as any).manual['Абшаева Зухра'].advance = '2000';
  assert.equal(calculatePersonalCurrentPayroll('2026-10', 7, input, now)?.advance, null, 'manual draft is not evidence of cash issued in 1C');
});
test('shared ADMIN/server assembly preserves the previous full component composition exactly', () => {
  const directory = engine.buildPayrollEmployeeDirectory([], '2026-10');
  const summaries = [{ ...engine.buildEmptyManagerSummary(directory['Абшаева Зухра']), techBonus: 1234.56, totalBonus: 1234.56 }];
  const manual = Object.fromEntries(Object.values(directory).map(employee => [employee.name, { workedDays: '12', lateCount: '0', advance: '2000', comment: '' }]));
  const fixed = { 'Улубиев Марат': { bonus: '500', advance: '100', deduction: '200', comment: '' } };
  const purchase = { advance: '800', deduction: '500', comment: '' };
  const sales = engine.buildSalesPayrollSummaries(summaries, directory)
    .map(summary => engine.buildFullPayrollRow(summary, engine.getPayrollManualInput(summary.manager, manual), directory));
  const expected = engine.applyBelaPercentRule([
    ...sales, ...engine.buildFixedPayrollRows(fixed, '2026-10', directory),
    engine.buildPurchasePayrollRow(purchase, { fileName: 'Автоматические данные 1С', base: 1234567, sourceRow: null }, directory),
    ...engine.buildUnconfiguredPayrollRows([], directory, '2026-10', new Set(sales.map(row => row.manager))),
  ], '2026-10');
  assert.deepEqual(buildDailyPayrollBase({ periodKey: '2026-10', directory, users: [], summaries, manual, fixed, purchase, purchaseBase: 1234567 }), expected);
});

function dianaEvidence() {
  const input = evidence();
  input.users[0].payrollName = 'Кумахова Диана';
  (input.draft!.payload as any).manual = {};
  const sales = (input.slices[0].payload as PayrollOneCControlSlice).sales;
  sales.rows = [{ manager: 'Кумахова Диана', managerRef: 'manager', client: 'Кредит/Рассрочка', clientRef: 'client',
    category: 'Смартфоны (хар-ки)', categoryRef: 'category', item: 'iPhone 17', productRef: 'product', article: '',
    quantity: 1, revenue: 120000, cost: 100000, grossProfit: 20000, sourceRows: 1, costReviewRows: 0, costCalculationPendingRows: 0 }];
  return input;
}
test('Diana sees only known earnings when personal inputs are missing; evidence and ADMIN stay unchanged', () => {
  const input = dianaEvidence(); const before = JSON.stringify(input);
  const result = calculatePersonalCurrentPayroll('2026-10', 7, input);
  assert.ok(result); assert.equal(result.daysUnmarked, true);
  assert.ok(!result.earnings?.some(row => row.label === 'Выходы' || row.label === 'Финбокс'));
  assert.equal(result.earnings?.find(row => row.label === 'Телефоны и техника')?.amount, 1820);
  assert.equal(result.advance, null); assert.equal(JSON.stringify(input), before);
  assert.ok(calculateLastVerifiedPersonalPayroll('2026-10', 7, input));
  input.users[0].payrollName = 'Абшаева Зухра';
  assert.equal(calculatePersonalCurrentPayroll('2026-10', 7, input), null);
});
test('Diana recovered days, explicit owner zero and entered Finbox feed the same component calculation', () => {
  const input = dianaEvidence();
  const manual = (input.draft!.payload as any).manual;
  manual['Кумахова Диана'] = { workedDays: '2', lateCount: '', advance: '', comment: '', source: 'manualCorrection' };
  input.finboxAmount = '1234.56';
  const result = calculatePersonalCurrentPayroll('2026-10', 7, input)!;
  assert.equal(result.daysUnmarked, undefined);
  assert.equal(result.earnings?.find(row => row.label === 'Выходы')?.amount, 1200);
  assert.equal(result.earnings?.find(row => row.label === 'Финбокс')?.amount, 1234.56);
  assert.equal(Math.round(result.earnings!.reduce((sum,row) => sum + row.amount,0) * 100), 425456);
  manual['Кумахова Диана'].workedDays = '0';
  assert.equal(calculatePersonalCurrentPayroll('2026-10', 7, input)?.daysUnmarked, undefined);
  manual['Кумахова Диана'].source = 'schedule';
  assert.equal(calculatePersonalCurrentPayroll('2026-10', 7, input)?.daysUnmarked, true);
});
test('Diana is paid by percentage from December and no longer has a missing-days notice', () => {
  const input: CurrentPayrollEvidence = JSON.parse(JSON.stringify(dianaEvidence()).replaceAll('2026-10', '2026-12').replace('"monthIndex":9', '"monthIndex":11'));
  input.attendance!.sourceCheckedAt = new Date('2026-12-02T08:00:00Z');
  input.attendance!.updatedAt = new Date('2026-12-02T08:00:00Z');
  input.finboxAmount = '1234.56';
  const result = calculatePersonalCurrentPayroll('2026-12', 7, input);
  assert.ok(result);
  assert.equal(result.daysUnmarked, undefined);
  assert.equal(result.dayPay, 0);
  assert.ok(!result.earnings?.some(row => row.label === 'Выходы'));
  assert.equal(result.earnings?.find(row => row.label === 'Финбокс')?.amount, 1234.56);
});
test('Diana partial view never bypasses source, identity, attendance or invalid personal value checks', () => {
  for (const mutate of [
    (e: CurrentPayrollEvidence) => { e.attendance = null; },
    (e: CurrentPayrollEvidence) => { e.draft = null; },
    (e: CurrentPayrollEvidence) => { e.users[0].isActive = false; },
    (e: CurrentPayrollEvidence) => { e.users.push({...e.users[0],id:8}); },
    (e: CurrentPayrollEvidence) => { e.slices.push(e.slices[0]); },
    (e: CurrentPayrollEvidence) => { (e.slices[0].payload as PayrollOneCControlSlice).close.blockingIssues.push('not closed'); },
    (e: CurrentPayrollEvidence) => { e.finboxAmount = '-1'; },
    (e: CurrentPayrollEvidence) => { e.finboxAmount = 'invalid'; },
  ]) { const input = dianaEvidence(); mutate(input); assert.equal(calculatePersonalCurrentPayroll('2026-10', 7, input), null); }
});

test('automatic month preview follows refreshed attendance and retains existing rounding without an ADMIN save',async()=>{
 const input=evidence();
 const now=new Date('2026-10-02T12:00:00Z');
 input.draft=payrollDraftForAutomaticEstimate('2026-10',null,now);
 const attendance=input.attendance!.payload as {formSummaries:unknown[]};
 attendance.formSummaries=[{employee:'Абшаева Зухра',formRows:2,uniqueFormDates:2,workedDays:2,lateCount:0}];
 const first=calculatePersonalCurrentPayroll('2026-10',7,input,now);assert.ok(first);assert.equal(first.draftRevision,0);
 const {readEmployeePayroll}=await import('../lib/employee-payroll-read');
 const read=()=>readEmployeePayroll({id:7,role:'EMPLOYEE',isActive:true,portalArea:'WORKDAY'},new URLSearchParams('month=2026-10'),{currentPeriod:()=> '2026-10',findFinal:async()=>null,findCurrent:async()=>calculatePersonalCurrentPayroll('2026-10',7,input,now)});
 const before=await read();assert.equal(before.body.state,'current_estimate');assert.equal('estimatedAccrued' in before.body&&before.body.estimatedAccrued,1200);
 attendance.formSummaries=[{employee:'Абшаева Зухра',formRows:3,uniqueFormDates:3,workedDays:3,lateCount:0}];
 const after=await read();assert.equal('estimatedAccrued' in after.body&&after.body.estimatedAccrued,1800);
 assert.equal(input.draft?.revision,0);
 input.draft=evidence().draft;
 assert.equal(calculatePersonalCurrentPayroll('2026-10',7,input,now)?.dayPay,1200,'saved manual correction wins over refreshed days');
});


test('December promotion verification does not interrupt a personal calculation outside retail', () => {
  const input = evidence('2026-12');
  input.users.push({ ...input.users[0], id: 8, name: 'Тестовый оклад', department: 'purchases',
    payrollName: 'Тестовый оклад', payrollSalaryType: 'fixed_salary', payrollFixedSalary: 12000 });
  const other = calculatePersonalCurrentPayroll('2026-12', 8, input);
  assert.ok(other);
  assert.ok(calculatePersonalCurrentPayroll('2026-12', 7, input));
  assert.equal(calculatePersonalCurrentPayroll('2026-12', 7, { ...input, retailPromoNeedsReview: true }), null);
  assert.deepEqual(calculatePersonalCurrentPayroll('2026-12', 8, { ...input, retailPromoNeedsReview: true }), other);
});
