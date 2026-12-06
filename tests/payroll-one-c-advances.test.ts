import test from 'node:test';
import assert from 'node:assert/strict';
import { applyPayrollOneCAdvances, parsePayrollAdvanceComment, parsePayrollAdvanceResponse } from '../lib/payroll-one-c-advances';
import { FILM_TRAINEE_NAME } from '../lib/payroll-trainee';
import { buildPayrollEmployeeDirectory } from '../lib/payroll-calculation-engine';
import { prepareDailyPayrollInputs, buildDailyPayrollBase } from '../lib/payroll-daily-calculation';
import { resolvePayrollEmployeeSalaryType } from '../lib/payroll-employee-rules';
import { payrollPaymentMonth } from '../lib/payroll-settlement-month';

const expected = { periodKey: '2026-09', dateFrom: '2026-09-01', dateTo: '2026-09-17', checkedAt: '2026-09-17T12:00:00Z' };
const row = { document_ref: 'document-1', line_number: 1, document_number: '00OF-001697', document_date: '17.09.2026 14:43:41',
  employee_ref: 'employee-1', employee_name: 'СтажерРозница', employee_analytics_conflict: false, amount: 15000, document_comment: 'аванс 2026.09', line_comment: '' };
function payload(rows = [row]) { return { ok: true, complete: true, mode: 'read-only', write_operations: false, contract_version: 'payroll-cash-payments-v1',
  date_from: expected.dateFrom, date_to: expected.dateTo, rows, totals: { amount: rows.reduce((s,r) => s+r.amount,0) } }; }
const payroll = [{ manager: FILM_TRAINEE_NAME, advance: 0, grossPay: 35490, netPay: 35490 }];

test('Timur’s November receipts credit 56,000 in November and 9,000 in December', () => {
  const recipient = { employee_ref: 'c5f81026-e36a-11f1-95c1-002590803daf', employee_name: 'Назранов Тимур' };
  const earlier = { ...row, ...recipient, document_ref: '257197e1-e204-11f1-95c1-002590803daf',
    document_number: '00OF-002126', document_date: '25.10.2026 11:00:00', amount: 7000, document_comment: 'аванс 11,2026' };
  const later = { ...row, ...recipient, document_ref: 'ac3af8cd-ddcf-11f1-95c1-002590803daf',
    document_number: '00OF-002088', document_date: '11.11.2026 15:59:12', amount: 58000, document_comment: 'аванс 11.2026' };
  const window = { ...expected, dateFrom: '2026-10-25', dateTo: '2026-12-04' };
  const source = (rows = [earlier, later]) => ({ ...payload(rows), date_from: window.dateFrom, date_to: window.dateTo });
  const november = parsePayrollAdvanceResponse(source(), { ...window, periodKey: '2026-11' });
  const december = parsePayrollAdvanceResponse(source(), { ...window, periodKey: '2026-12' });
  assert.deepEqual(november.issues, []);
  assert.deepEqual(december.issues, []);
  assert.deepEqual(november.documents.map(document => document.amount), [7000, 49000]);
  assert.deepEqual(december.documents.map(document => [document.key, document.amount]), [[november.documents[1].key, 9000]]);
  assert.equal(applyPayrollOneCAdvances([{ manager: FILM_TRAINEE_NAME, advance: 0, netPay: 56084 }], november).rows[0].netPay, 84);
  assert.equal(parsePayrollAdvanceResponse(source([earlier, { ...later, amount: 58001 }]), { ...window, periodKey: '2026-12' }).documents.length, 0);
  assert.equal(later.amount, 58000);
});

test('confirmed Muhammad advance agrees across accruals and payments and is deducted once', () => {
  const window = {...expected,periodKey:'2026-10',dateFrom:'2026-10-01',dateTo:'2026-10-18'};
  const trainee = {...row,employee_ref:'70dbcdd8-ce99-11f0-a343-002590803daf',employee_name:'СтажерЗакупка',
    document_number:'00OF-001901',document_date:'16.10.2026 16:57:07',amount:7500,document_comment:''};
  const source = (change = {}) => ({...payload([{...trainee,...change}]),date_from:window.dateFrom,date_to:window.dateTo});
  const read = parsePayrollAdvanceResponse(source(),window);
  assert.deepEqual(read.issues,[]); assert.equal(read.documents.length,1);
  const base = [{manager:'Кумыков Мухаммед',grossPay:15000,netPay:15000,advance:0}];
  const applied = applyPayrollOneCAdvances(base,read);
  assert.deepEqual(applied.issues,[]);
  assert.equal(applied.rows[0].grossPay,15000);
  assert.equal(applied.rows[0].advance,7500); assert.equal(applied.rows[0].netPay,7500);
  assert.equal(applyPayrollOneCAdvances(applied.rows,read).rows[0].netPay,7500);
  assert.equal(parsePayrollAdvanceResponse(source(),{...window,periodKey:'2026-09'}).documents.length,0);
  const payment = {key:'document:1',employeeRef:trainee.employee_ref,employeeName:trainee.employee_name,
    documentNumber:trainee.document_number,documentDate:'2026-10-16',amount:7500,comment:'',advancePeriod:null,identityConfirmed:true};
  assert.equal(payrollPaymentMonth(base[0].manager,payment)?.advance,applied.rows[0].advance);
  for (const change of [{employeeRef:'other'},{amount:7501},{documentNumber:'other'},{comment:'пересмотрено'},{identityConfirmed:false}]) {
    assert.equal(payrollPaymentMonth(base[0].manager,{...payment,...change}),null);
  }
  for (const change of [{employee_ref:'other'},{amount:7501},{document_number:'other'},
    {employee_analytics_conflict:true},{employee_name:'Другой сотрудник'},{line_comment:'пересмотрено'}]) {
    assert.equal(parsePayrollAdvanceResponse(source(change),window).documents.length,0);
  }
  const cancelled = {...source(),rows:[],totals:{amount:0}};
  assert.equal(applyPayrollOneCAdvances(base,parsePayrollAdvanceResponse(cancelled,window)).rows[0].netPay,15000);
  const marked = parsePayrollAdvanceResponse(source({document_comment:'аванс 2026.10'}),window);
  assert.equal(applyPayrollOneCAdvances(base,marked).rows[0].advance,7500);
});

test('confirmed September mixed advance neither blocks nor reduces October payroll', () => {
  const window = {...expected,dateFrom:'2026-10-01',dateTo:'2026-10-18'};
  const mixed = {...row,document_number:'00OF-001802',document_date:'01.10.2026 17:31:26',
    employee_ref:'55161477-dada-11ea-971d-0025901e48ee',employee_name:'Ахобекова Залина Аслановна',
    amount:23000,document_comment:'',line_comment:'13000 аванс 09.2026'};
  const source = (change = {}) => ({...payload([{...mixed,...change}]),date_from:window.dateFrom,date_to:window.dateTo});
  const september = parsePayrollAdvanceResponse(source(),window);
  assert.deepEqual(september.issues,[]);
  assert.equal(september.documents[0].amount,13000);
  const october = parsePayrollAdvanceResponse(source(),{...window,periodKey:'2026-10'});
  assert.deepEqual(october.issues,[]); assert.equal(october.documents.length,0);
  const applied = applyPayrollOneCAdvances([{manager:'Ахобекова Залина',advance:0,netPay:50000}],september);
  assert.equal(applied.rows[0].advance,13000); assert.equal(applied.rows[0].netPay,37000);
  for (const change of [{amount:24000},{employee_ref:'another-person'},{employee_analytics_conflict:true},
    {document_comment:'аванс 2026.10'},{document_number:'other'},{line_comment:'13000 аванс 10.2026'}]) {
    assert.equal(parsePayrollAdvanceResponse(source(change),window).issues.length,1);
  }
});

test('accepts both approved period markers, rejects ambiguous text', () => {
  for (const text of ['аванс 2026.09', 'Аванс за 2026.09', 'Аванс за 2026-09', 'аванс 09.2026', 'Аванс за 09.2026', ' АВАНС 09-2026. ']) assert.equal(parsePayrollAdvanceComment(text), '2026-09');
  for (const text of ['не аванс 2026.09', 'аванс 2026.13', 'аванс сентябрь', 'аванс 2026.09 и 2026.10', 'аванс 13.2026', 'аванс 00.2026', 'аванс 09.26', 'не аванс 09.2026', 'аванс 09.2026 и 10.2026']) assert.equal(parsePayrollAdvanceComment(text), null);
});
test('month-first payment and equivalent document/line markers deduct once', () => {
  const read = parsePayrollAdvanceResponse(payload([{ ...row, employee_name: 'Абшаева Зухра', amount: 2000,
    document_comment: 'аванс 09.2026', line_comment: 'Аванс за 2026.09' }]), expected);
  assert.equal(read.documents.length, 1); assert.deepEqual(read.issues, []);
  const result = applyPayrollOneCAdvances([{ manager: 'Абшаева Зухра', grossPay: 10000, netPay: 10000, advance: 0 }], read);
  assert.equal(result.rows[0].advance, 2000); assert.equal(result.rows[0].netPay, 8000); assert.equal(result.rows[0].grossPay, 10000);
  const conflict = parsePayrollAdvanceResponse(payload([{ ...row, document_comment: 'аванс 09.2026', line_comment: 'аванс 2026.08' }]), expected);
  assert.equal(conflict.documents.length, 0); assert.equal(conflict.issues.length, 1);
  assert.equal(parsePayrollAdvanceResponse(payload([{ ...row, document_comment: 'аванс 08.2026' }]), expected).documents.length, 0);
});
test('actual trainee example preserves gross and deducts exactly once from fresh base', () => {
  const read = parsePayrollAdvanceResponse(payload(), expected);
  const first = applyPayrollOneCAdvances(payroll, read);
  assert.equal(first.rows[0].grossPay, 35490); assert.equal(first.rows[0].netPay, 20490);
  assert.equal(first.rows[0].advance, 15000); assert.deepEqual(first.issues, []);
  assert.deepEqual(applyPayrollOneCAdvances(payroll, read), first);
  const repeated = applyPayrollOneCAdvances(first.rows, read);
  assert.equal(repeated.rows[0].netPay, 20490); assert.equal(repeated.issues.length, 1);
});
test('changed or cancelled payment replaces the source rather than accumulating', () => {
  assert.equal(applyPayrollOneCAdvances(payroll, parsePayrollAdvanceResponse(payload([{ ...row, amount: 10000 }]), expected)).rows[0].netPay, 25490);
  assert.equal(applyPayrollOneCAdvances(payroll, parsePayrollAdvanceResponse(payload([]), expected)).rows[0].netPay, 35490);
});
test('other period and unmarked salary never deducted', () => {
  for (const comment of ['', 'зарплата за август', 'аванс 2026.08']) {
    assert.equal(parsePayrollAdvanceResponse(payload([{ ...row, document_comment: comment }]), expected).documents.length, 0);
  }
});
test('ambiguous comments and analytics are review-only', () => {
  for (const change of [{ line_comment: 'аванс 2026.08' }, { document_comment: 'не аванс 2026.09' }, { employee_analytics_conflict: true }, { amount: -1 }]) {
    const read = parsePayrollAdvanceResponse(payload([{ ...row, ...change }]), expected);
    assert.equal(read.documents.length, 0); assert.equal(read.issues.length, 1);
  }
});
test('duplicates, incomplete source, wrong window and totals fail closed', () => {
  for (const data of [payload([row,row]), { ...payload(), complete: false }, { ...payload(), date_to: '2026-09-16' },
    { ...payload(), totals: { amount: 1 } }, { ...payload(), write_operations: true }]) assert.throws(() => parsePayrollAdvanceResponse(data, expected));
});
test('manual advance is not added a second time even for equal amounts', () => {
  const read = parsePayrollAdvanceResponse(payload(), expected);
  const result = applyPayrollOneCAdvances([{ ...payroll[0], advance: 15000, netPay: 20490 }], read);
  assert.equal(result.rows[0].netPay, 20490); assert.equal(result.issues.length, 1);
});
test('trainee advances continue after September without matching Magomed', () => {
  const read = parsePayrollAdvanceResponse(payload(), expected);
  const result = applyPayrollOneCAdvances([{ ...payroll[0], manager: 'Костеренко Магомед' }], read);
  assert.equal(result.rows[0].advance, 0); assert.equal(result.issues.length, 1);
  const october = { ...read, documents: read.documents.map(d => ({ ...d, periodKey: '2026-10' })) };
  const applied = applyPayrollOneCAdvances(payroll, october);
  assert.equal(applied.issues.length, 0);
  assert.equal(applied.rows[0].advance, 15000);
  assert.equal(applied.rows[0].netPay, 20490);
});

test('legacy procurement rule retains Muhammad in October and applies his approved advance', () => {
  const name = 'Кумыков Мухаммед';
  const user = { id: 100, department: 'procurement', name: 'Кумыков Мухамед', payrollName: name, role: 'EMPLOYEE', isActive: true,
    payrollSalaryType: 'purchase_manager', payrollReportGroup: 'Закупки', payrollFixedSalary: null,
    payrollRuleFrom: null, payrollRuleThrough: null };
  const directory = buildPayrollEmployeeDirectory([user], '2026-10');
  assert.equal(directory[name]?.salaryType, 'purchase_daily');
  const manual = prepareDailyPayrollInputs({directory, manual: {}, attendance: null, periodKey: '2026-10', finboxAmount: null});
  const rows = buildDailyPayrollBase({periodKey: '2026-10', directory, users: [user], summaries: [], manual, fixed: {},
    purchase: {advance: '', deduction: '', comment: ''}, purchaseBase: 0});
  const window = {periodKey: '2026-10', dateFrom: '2026-10-01', dateTo: '2026-10-31', checkedAt: '2026-10-31T12:00:00Z'};
  const trainee = {...row, employee_ref: '70dbcdd8-ce99-11f0-a343-002590803daf', employee_name: 'СтажерЗакупка',
    document_number: '00OF-001901', document_date: '16.10.2026 16:57:07', amount: 7500, document_comment: ''};
  const read = parsePayrollAdvanceResponse({...payload([trainee]),date_from: window.dateFrom,date_to: window.dateTo},window);
  const applied = applyPayrollOneCAdvances(rows,read);
  assert.deepEqual(applied.issues, []);
  const muhammad = applied.rows.find(employee => employee.manager === name)!;
  assert.equal(muhammad.grossPay,24000); assert.equal(muhammad.advance,7500); assert.equal(muhammad.netPay,16500);
  assert.equal(muhammad.salesBonus,0); assert.equal(muhammad.disciplineBonus,0);
  assert.equal(muhammad.advanceDocuments.length,1);
  assert.equal(applyPayrollOneCAdvances(applied.rows,read).rows.find(employee => employee.manager === name)!.netPay,16500);
  assert.equal(buildPayrollEmployeeDirectory([user],'2026-09')[name],undefined);
  assert.equal(buildPayrollEmployeeDirectory([{...user,payrollRuleFrom:'2026-11'}],'2026-10')[name],undefined);
  assert.equal(buildPayrollEmployeeDirectory([{...user,payrollRuleThrough:'2026-09'}],'2026-10')[name],undefined);
  assert.equal(buildPayrollEmployeeDirectory([{...user,isActive:false}],'2026-10')[name],undefined);
  assert.equal(resolvePayrollEmployeeSalaryType('Тохов Астемир','purchase_manager'),'purchase_manager');
  assert.equal(resolvePayrollEmployeeSalaryType(name,'fixed_salary'),'fixed_salary');
  assert.equal(resolvePayrollEmployeeSalaryType(name,'purchase_manager','2026-09'),'purchase_manager');
});

test('Muhamed’s exact 16th receipt settles exits from the current month in both readers', () => {
  const window = { ...expected, periodKey: '2026-12', dateFrom: '2026-12-01', dateTo: '2026-12-16' };
  const receipt = { ...row, employee_ref: 'e046e927-d449-11f1-95c1-002590803daf', employee_name: 'Кумыков Мухамед',
    amount: 24000, document_date: '16.12.2026 15:43:15', document_comment: '', line_comment: '' };
  const source = (change: Partial<typeof receipt> = {}) => ({
    ...payload([{ ...receipt, ...change }]), date_from: window.dateFrom, date_to: window.dateTo,
  });
  assert.equal(parsePayrollAdvanceResponse(source(), window).documents[0]?.amount, 24000);
  assert.equal(parsePayrollAdvanceResponse(source({ document_comment: 'зарплата за 2026-12' }), window).documents.length, 1);
  assert.equal(parsePayrollAdvanceResponse(source({ document_comment: 'зарплата за 2026-11' }), window).documents.length, 0);
  assert.equal(parsePayrollAdvanceResponse(source({ employee_ref: 'other' }), window).documents.length, 0);
  assert.equal(parsePayrollAdvanceResponse(source({ employee_analytics_conflict: true }), window).documents.length, 0);
});

test('the agreed mixed 25,000 for Zalina agrees between cash settlement and payroll advance readers', () => {
  const window = { ...expected, periodKey: '2026-11', dateFrom: '2026-11-01', dateTo: '2026-12-01' };
  const receipt = { ...row, employee_ref: '55161477-dada-11ea-971d-0025901e48ee', employee_name: 'Ахобекова Залина',
    amount: 35500, document_date: '01.12.2026 15:43:15', document_comment: '', line_comment: '25000 аванс за 2026.11' };
  const source = { ...payload([receipt]), date_from: window.dateFrom, date_to: window.dateTo };
  const read = parsePayrollAdvanceResponse(source, window);
  assert.deepEqual(read.issues, []);
  assert.equal(read.documents[0]?.amount, 25000);
  assert.equal(parsePayrollAdvanceResponse(source, { ...window, periodKey: '2026-12' }).documents.length, 0);
});

test('an explicitly written advance month can use a comma as its separator', () => {
  assert.equal(parsePayrollAdvanceComment('аванс 11,2026'), '2026-11');
  assert.equal(parsePayrollAdvanceComment('аванс 2026,11'), '2026-11');
  assert.equal(parsePayrollAdvanceComment('не аванс 11,2026'), null);
});
