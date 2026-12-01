import assert from 'node:assert/strict';
import test from 'node:test';
import { buildEmployeePaymentPlan, nextPayrollDate, type PayrollPlanInput } from '../lib/payroll-upcoming-plan';
import { readZalinaAgreement, type ZalinaAgreementRead } from '../lib/payroll-zalina-agreement';
import { payrollPaymentMonth } from '../lib/payroll-settlement-month';
import type { PayrollCashRead } from '../lib/payroll-one-c-payments';

const period = '2026-11';
const asOf = '2026-11-30';
const emptyAgreement = { issuedPeriods: [], ambiguousPeriods: [] };
const zalinaRef = '55161477-dada-11ea-971d-0025901e48ee';

function doc(fields: Partial<PayrollCashRead['documents'][number]> = {}): PayrollCashRead['documents'][number] {
  return {
    key: 'cash:1', employeeRef: zalinaRef, employeeName: 'Ахобекова Залина',
    documentNumber: 'test', documentDate: '2026-12-01',
    amount: 25_000, comment: 'Аванс 2026-11', advancePeriod: period,
    identityConfirmed: true, ...fields,
  };
}

function plan(fields: Partial<PayrollPlanInput>, agreement: ZalinaAgreementRead | null = emptyAgreement, selected = period) {
  return buildEmployeePaymentPlan({
    name: 'Чеченова Милана', dayPay: 10_800, grossPay: 65_874.57,
    fixedDeduction: 0, advance: 0, documents: [], ...fields,
  }, selected, agreement, asOf);
}

test('standard schedule keeps exits on 1st, rest on 16th and consumes an advance once', () => {
  const ordinaryAdvance = doc({ amount: 12_000, documentDate: '2026-11-25' });
  assert.deepEqual(plan({}).remaining, { first: 1_080_000, second: 5_507_457, other: 0 });
  assert.deepEqual(plan({ documents: [ordinaryAdvance, ordinaryAdvance], advance: 12_000 }).remaining,
    { first: 0, second: 5_387_457, other: 0 });
  assert.equal(nextPayrollDate('2026-12', 1), '2027-01-01');
});

test('owner exceptions settle Astemir, Muhamed, Diana, Bela and Tatyana on their dates', () => {
  const advance = doc({ amount: 50_000, documentDate: '2026-11-29' });
  assert.deepEqual(plan({ name: 'Тохов Астемир', grossPay: 100_000, documents: [advance], advance: 50_000 }).remaining,
    { first: 0, second: 5_000_000, other: 0 });
  const muh = plan({ name: 'Кумыков Мухаммед', dayPay: 46_000, grossPay: 46_000, advance: 24_000,
    documents: [doc({ amount: 24_000, documentDate: '2026-11-20' })] });
  assert.deepEqual(muh.remaining, { first: 3_000_000, second: 0, other: 0 });
  assert.equal(muh.display.second, false);
  assert.equal(plan({ name: 'Кумахова Диана' }).display.first, false);
  assert.equal(plan({ name: 'Даудова Татьяна' }).remaining.second, 6_587_457);
  assert.equal(plan({ name: 'Кештова Бэла' }).remaining.first, 6_587_457);
});

test('Marat has a current-month 25th and a matched receipt settles it exactly once', () => {
  const receipt = doc({ employeeRef: '830a355a-aeab-11df-8fe6-00241d5a8bc3',
    documentDate: '2026-11-25', documentNumber: '00OF-002217',
    amount: 10_000, comment: '', advancePeriod: null });
  assert.equal(payrollPaymentMonth('Улубиев Марат', receipt)?.period, period);
  assert.equal(payrollPaymentMonth('Улубиев Марат', { ...receipt, documentDate: '2026-10-25' }), null);
  const fields = { name: 'Улубиев Марат', grossPay: 10_000 };
  assert.deepEqual(plan(fields).display, { first: false, second: false, other: true });
  assert.equal(plan(fields).remaining.other, 1_000_000);
  assert.equal(plan({ ...fields, documents: [receipt] }).remaining.other, 0);
});

test('Zalina is projected once, subtracts from the 16th, and a posted mixed receipt closes the first', () => {
  const fields = { name: 'Ахобекова Залина', grossPay: 110_836.26, dayPay: 10_500 };
  assert.deepEqual(plan(fields).remaining, { first: 3_550_000, second: 7_533_626, other: 0 });
  const mixed = doc({ amount: 35_500, advancePeriod: null, comment: '25000 аванс за 2026.11' });
  const agreement = readZalinaAgreement({ documents: [mixed, mixed], dateFrom: '2026-11-01', dateTo: '2026-12-01', checkedAt: '' });
  assert.deepEqual(agreement, { issuedPeriods: [period], ambiguousPeriods: [] });
  assert.deepEqual(plan({ ...fields, documents: [mixed] }, agreement).remaining,
    { first: 0, second: 7_533_626, other: 0 });
});

test('three distinct posted periods end the temporary agreement even when a month was skipped', () => {
  const dates = ['2026-12-01', '2027-02-02', '2027-03-01'];
  const months = ['2026-11', '2027-01', '2027-02'];
  const documents = dates.map((documentDate, index) => doc({ documentDate, key: `cash:${index}`, advancePeriod: months[index] }));
  const agreement = readZalinaAgreement({ documents, dateFrom: '2026-11-01', dateTo: '2027-03-01', checkedAt: '' });
  assert.deepEqual(agreement.issuedPeriods, months);
  const fields = { name: 'Ахобекова Залина', grossPay: 110_836.26, dayPay: 10_500 };
  assert.equal(plan(fields, agreement, '2027-03').remaining.first, 1_050_000);
  assert.equal(plan(fields, agreement, '2026-12').remaining.first, 1_050_000);
});

test('missing history, competing receipts and unverified advances require review', () => {
  const fields = { name: 'Ахобекова Залина', grossPay: 110_836.26, dayPay: 10_500 };
  const duplicate = readZalinaAgreement({ documents: [doc(), doc({ key: 'different:1' })],
    dateFrom: '2026-11-01', dateTo: '2026-12-01', checkedAt: '' });
  assert.deepEqual(duplicate.ambiguousPeriods, [period]);
  assert.match(plan(fields, duplicate).reasons.join(), /Проверьте расходники/);
  const unlabelled = readZalinaAgreement({ documents: [doc({ advancePeriod: null, comment: '' })],
    dateFrom: '2026-11-01', dateTo: '2026-12-01', checkedAt: '' });
  assert.deepEqual(unlabelled, { issuedPeriods: [], ambiguousPeriods: [period] });
  assert.match(plan(fields, null).reasons.join(), /не загрузилась/);
  assert.match(plan({ advance: 100 }).reasons.join(), /не совпал/);
  assert.match(plan({ documents: [doc({ advancePeriod: null, comment: 'уточнить' })] }).reasons.join(), /Уточнить месяц/);
});

test('Bela only deducts the part applied to this month by the existing ledger reconciliation', () => {
  const receipt = doc({ amount: 80_000, advancePeriod: null, documentDate: '2026-12-01', comment: '' });
  assert.equal(plan({ name: 'Кештова Бэла', grossPay: 100_000, documents: [receipt],
    allocatedAmounts: new Map([[receipt.key, 20_000]]) }).remaining.first, 8_000_000);
  assert.equal(plan({ name: 'Кештова Бэла', grossPay: 100_000, documents: [receipt],
    allocatedAmounts: new Map() }).remaining.first, 10_000_000);
});

test('actual first and late monthly receipts reduce only the salary still to issue', () => {
  const first = doc({ amount: 10_800, advancePeriod: null, documentDate: '2026-12-01', comment: '' });
  const late = doc({ key: 'cash:2', amount: 15_000, advancePeriod: null, documentDate: '2026-12-18',
    comment: 'Зарплата за 2026-11' });
  assert.deepEqual(plan({ documents: [first] }).remaining, { first: 0, second: 5_507_457, other: 0 });
  assert.deepEqual(plan({ documents: [first, late] }).remaining, { first: 0, second: 4_007_457, other: 0 });
});

test('a late posted temporary advance uses its marked salary month, not its issue month', () => {
  const late = doc({ documentDate: '2027-01-03', advancePeriod: '2026-11' });
  const agreement = readZalinaAgreement({ documents: [late], dateFrom: '2026-11-01', dateTo: '2027-01-04', checkedAt: '' });
  assert.deepEqual(agreement, { issuedPeriods: ['2026-11'], ambiguousPeriods: [] });
});

test('Muhamed earns the current 16th and next 1st in the same payroll month', () => {
  const name = 'Кумыков Мухаммед';
  const december = '2026-12';
  const evidence = { dates: Array.from({ length: 10 }, (_, i) => `2026-12-${String(i + 1).padStart(2, '0')}`)
    .concat('2026-12-17'), checkedThrough: '2026-12-31' };
  const draft: PayrollPlanInput = { name, grossPay: 55_200, dayPay: 55_200,
    fixedDeduction: 0, advance: 0, documents: [], midMonthAttendance: evidence };
  const before = buildEmployeePaymentPlan(draft, december, null, '2026-12-16');
  assert.equal(before.midMonth?.amount, 2_400_000);
  assert.equal(before.display.second, false);
  assert.equal(before.remaining.first, 3_120_000);
  assert.match(before.firstBasis, /Прогноз остатка/);
  const missed = buildEmployeePaymentPlan(draft, december, null, '2027-01-01');
  assert.equal(missed.remaining.first, 5_520_000);
  assert.equal(missed.midMonth?.amount, 0);

  const payment = doc({ employeeRef: 'e046e927-d449-11f1-95c1-002590803daf', employeeName: name,
    amount: 24_000, documentDate: '2026-12-16', comment: '', advancePeriod: null });
  assert.equal(payrollPaymentMonth(name, payment)?.period, december);
  assert.equal(payrollPaymentMonth(name, payment)?.advance, 24_000);
  const paid = buildEmployeePaymentPlan({ ...draft, documents: [payment, payment], advance: 24_000 }, december, null, '2026-12-31');
  assert.equal(paid.midMonth?.amount, 0);
  assert.equal(paid.remaining.first, 3_120_000);

  const finalReceipt = { ...payment, key: 'cash:2', documentDate: '2027-01-01', amount: 31_200 };
  const settled = buildEmployeePaymentPlan({ ...draft, documents: [payment, finalReceipt], advance: 24_000 }, december, null, '2027-01-01');
  assert.equal(settled.midMonth?.amount, 0);
  assert.equal(settled.remaining.first, 0);
});

test('the 16th needs fresh exit evidence and cannot be inferred for a different recipient', () => {
  const name = 'Кумыков Мухаммед';
  const receipt = doc({ documentDate: '2026-12-16', advancePeriod: null, comment: '' });
  assert.equal(payrollPaymentMonth(name, receipt), null);
  const result = buildEmployeePaymentPlan({ name, grossPay: 2400, dayPay: 2400, fixedDeduction: 0,
    advance: 0, documents: [], midMonthAttendance: { dates: ['2026-12-12'], checkedThrough: '2026-12-13' } },
  '2026-12', null, '2026-12-16');
  assert.equal(result.midMonth?.amount, null);
  assert.equal(result.remaining.first, 240_000);
});
