import assert from 'node:assert/strict';
import test from 'node:test';
import { buildEmployeePaymentPlan, displayedPayrollPayout, nextPayrollDate, payrollPayoutForSlot, type PayrollPlanInput } from '../lib/payroll-upcoming-plan';
import { readZalinaAgreement, type ZalinaAgreementRead } from '../lib/payroll-zalina-agreement';
import { payrollPaymentMonth } from '../lib/payroll-settlement-month';
import type { PayrollCashRead } from '../lib/payroll-one-c-payments';
import { FILM_TRAINEE_NAME } from '../lib/payroll-trainee';
import { MUHAMED_ONE_C_REF, MUHAMED_PAYROLL_NAME } from '../lib/payroll-payment-breakdown';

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

test('only preliminary payouts use the cash thresholds within each thousand', () => {
  assert.equal(displayedPayrollPayout(null, false), null);
  assert.equal(displayedPayrollPayout(0, false), 0);
  assert.equal(displayedPayrollPayout(5_487_457, false), 5_500_000);
  assert.equal(displayedPayrollPayout(24_406_600, false), 24_400_000);
  assert.equal(displayedPayrollPayout(8_023_700, false), 8_050_000);
  assert.equal(displayedPayrollPayout(8_005_700, false), 8_000_000);
  assert.equal(displayedPayrollPayout(8_019_999, false), 8_000_000);
  assert.equal(displayedPayrollPayout(8_020_000, false), 8_050_000);
  assert.equal(displayedPayrollPayout(8_079_999, false), 8_050_000);
  assert.equal(displayedPayrollPayout(8_080_000, false), 8_100_000);
  assert.equal(displayedPayrollPayout(5_487_457, true), 5_487_457);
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
  assert.deepEqual(unlabelled, { issuedPeriods: [], ambiguousPeriods: [] });
  assert.match(plan(fields, null).reasons.join(), /не загрузилась/);
  assert.match(plan({ advance: 100 }).reasons.join(), /не совпал/);
  assert.match(plan({ documents: [doc({ advancePeriod: null, comment: 'уточнить' })] }).reasons.join(), /Уточнить месяц/);
});

test('from December Zalina has a regular schedule and an extra amount on the 1st reduces the 16th', () => {
  const fields = { name: 'Ахобекова Залина', grossPay: 7_586, dayPay: 1_000 };
  const december = '2026-12';
  const initial = plan(fields, null, december);
  assert.deepEqual(initial.reasons, []);
  assert.deepEqual(initial.remaining, { first: 100_000, second: 658_600, other: 0 });
  const posted = doc({ documentDate: '2027-01-01', amount: 3_000, advancePeriod: null, comment: '' });
  const updated = buildEmployeePaymentPlan({ ...fields, fixedDeduction: 0, advance: 0, documents: [posted] }, december, null, '2027-01-01');
  assert.equal(updated.firstPaid, 300_000);
  assert.deepEqual(updated.remaining, { first: 0, second: 458_600, other: 0 });
});

test('one unmarked receipt covers the first-day plan without changing its classification', () => {
  const receipt = doc({ amount: 45_500, advancePeriod: null, comment: '' });
  const agreement = readZalinaAgreement({ documents: [receipt], dateFrom: '2026-11-01', dateTo: '2026-12-01', checkedAt: '' });
  assert.deepEqual(agreement, { issuedPeriods: [], ambiguousPeriods: [] });
  assert.equal(payrollPaymentMonth('Ахобекова Залина', receipt)?.advance, 0);
  const fields = { name: 'Ахобекова Залина', grossPay: 110_836.26, dayPay: 10_500, documents: [receipt] };
  assert.deepEqual(plan(fields, agreement).remaining, { first: 0, second: 6_533_626, other: 0 });
  assert.equal(plan(fields, agreement).firstPaid, 4_550_000);
  assert.deepEqual(plan({ ...fields, documents: [{ ...receipt, amount: 20_500 }] }, agreement).remaining,
    { first: 1_500_000, second: 7_533_626, other: 0 });
  assert.deepEqual(plan(fields, agreement).reasons, []);
  const postedPayout = { amount: 45_500 };
  assert.deepEqual(plan({ ...fields, postedFirstPayout: postedPayout }, null).remaining,
    { first: 0, second: 6_533_626, other: 0 });
  const completed = { issuedPeriods: ['2026-11', '2026-12', '2027-01'], ambiguousPeriods: ['2027-02'] };
  assert.equal(plan({ ...fields, documents: [] }, completed, '2027-02').remaining.first, 1_050_000);
  assert.deepEqual(plan({ ...fields, documents: [] }, completed, '2027-02').reasons, []);
});

test('a later unmarked extra reduces the second part by the exact amount already paid', () => {
  const basic = doc({ amount: 10_800, advancePeriod: null, documentDate: '2027-01-01', comment: '' });
  const extra = doc({ ...basic, amount: 10_000, key: 'cash:2' });
  const result = plan({ documents: [basic, extra, extra] }, emptyAgreement, '2026-12');
  assert.deepEqual(result.remaining, { first: 0, second: 4_507_457, other: 0 });
  assert.equal(result.firstPaid, 2_080_000);
});

test('posted 1C salaries replace draft amounts, while the agreed dates and advance treatment are respected', () => {
  const liana = plan({ name: 'Хурзокова Лиана', grossPay: 110_336.26, postedFirstPayout: { amount: 116_000 },
    documents: [doc({ amount: 116_000, advancePeriod: null, comment: '' })] });
  assert.equal(liana.remaining.first, 0);
  assert.equal(liana.overpaid, 0);
  assert.equal(liana.fromOneC.first, true);
  const marianna = plan({ name: 'Атабиева Марианна', grossPay: 30_000, postedFirstPayout: { amount: 50_000 } });
  assert.equal(marianna.remaining.first, 5_000_000);
  const tatyana = plan({ name: 'Даудова Татьяна', grossPay: 14_000, postedFirstPayout: { amount: 15_000 } });
  assert.equal(tatyana.display.first, false);
  assert.equal(tatyana.remaining.second, 1_500_000);
  const previousAdvance = doc({ key: 'cash:2', employeeRef: MUHAMED_ONE_C_REF, amount: 24_000, documentDate: '2026-11-20' });
  const muh = plan({ name: MUHAMED_PAYROLL_NAME, grossPay: 46_000, postedFirstPayout: { amount: 30_000 }, advance: 24_000,
    documents: [previousAdvance, doc({ employeeRef: MUHAMED_ONE_C_REF, amount: 30_000, advancePeriod: null, comment: '' })] });
  assert.equal(muh.remaining.first, 0);
  assert.equal(muh.overpaid, 0);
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
  assert.match(before.firstBasis, /Остаток за месяц после выдачи за выходы 16-го/);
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

test('Diana’s lender-paid Finbox commission is outside the company cash payout', () => {
  const diana = { name:'Кумахова Диана', grossPay:108_004.12, partnerPaidAmount:95_892.62, dayPay:0 };
  const result = plan(diana);
  assert.equal(result.display.first, false);
  assert.equal(result.remaining.second, 1_211_150);
  assert.equal(displayedPayrollPayout(result.remaining.second, result.fromOneC.second), 1_200_000);
  const cashPosting = plan({ ...diana, postedFirstPayout:{amount:12_000} });
  assert.equal(cashPosting.remaining.second, 1_200_000);
  const fullPosting = plan({ ...diana, postedFirstPayout:{amount:108_000} });
  assert.equal(fullPosting.remaining.second, 1_211_150);
  assert.match(fullPosting.reasons.join(' '), /без агентских/);
});


test('the payout table keeps the first before the sixteenth after the first date passes', async () => {
  const { default: React } = await import('react');
  const { renderToStaticMarkup } = await import('react-dom/server');
  const { buildMonthlyPaymentPlans, PayrollMonthlyPlan } = await import('../app/(dashboard)/admin/payroll/PayrollMonthlyPlan');
  Object.assign(globalThis, { React });
  const accruals = [{name:'Кештова Бэла',grossPay:100_000,dayPay:0,advance:0,fixedDeduction:0}];
  const evidence = {asOf:'2026-12-02',cashCheckedAt:'2026-12-02T09:00:00Z',agreement:null,
    documentsFor:() => ({documents:[doc({amount:50_000,advancePeriod:null,comment:''})]})};
  const html = renderToStaticMarkup(React.createElement(PayrollMonthlyPlan, {
    period, approved:true, accrualsOutdated:false, onEmployee:() => {},
    accruals, evidence, plans:buildMonthlyPaymentPlans(accruals, period, evidence),
  }));
  const header = html.slice(html.indexOf('<thead'), html.indexOf('</thead>'));
  assert.match(header, /1 декабря 2026 г\..*Остаток с этой даты.*16 декабря 2026 г\..*Осталось выдать/);
  const body = html.slice(html.indexOf('<tbody'), html.indexOf('</tbody>'));
  assert.match(body, /Выдано 50\u00a0000\u00a0₽.*50\u00a0000\u00a0₽/);
  assert.doesNotMatch(body, />0\u00a0₽/);
  const totals = html.slice(html.indexOf('<tfoot'));
  assert.match(totals, /Итого к выдаче.*>0\u00a0₽/);
  assert.match(totals, /Выдано по 1С<\/th><td[^>]*><span[^>]*>50\u00a0000\u00a0₽<\/span><\/td><td[^>]*><\/td>/);
  assert.doesNotMatch(body, /Нет по графику/);
  assert.doesNotMatch(body, /—/);
});

test('the payout table clears a rounding balance only after 1C confirms full payment', async () => {
  const { default: React } = await import('react');
  const { renderToStaticMarkup } = await import('react-dom/server');
  const { buildMonthlyPaymentPlans, PayrollMonthlyPlan } = await import('../app/(dashboard)/admin/payroll/PayrollMonthlyPlan');
  Object.assign(globalThis, { React });
  const name = 'Хурзокова Лиана';
  const accruals = [{ name, grossPay: 116_257.64, dayPay: 0, advance: 0, fixedDeduction: 0 }];
  const evidence = { asOf: '2026-12-05', cashCheckedAt: '2026-12-05T09:00:00Z', agreement: null,
    documentsFor: () => ({ documents: [doc({ amount: 116_000, advancePeriod: null, comment: '' })] }) };
  const detail = { name, final: true, needsReview: false, approvedMinor: 11_625_764, postedMinor: 11_600_000, paidMinor: 11_600_000 };
  const [unreconciled] = buildMonthlyPaymentPlans(accruals, period, evidence);
  assert.equal(payrollPayoutForSlot(unreconciled.plan, 'first'), 50_000);
  for (const candidate of [{ ...detail, final: false }, { ...detail, needsReview: true }, { ...detail, postedMinor: 11_610_000 }]) {
    const [pending] = buildMonthlyPaymentPlans(accruals, period, evidence, new Map([[name, candidate]]));
    assert.equal(payrollPayoutForSlot(pending.plan, 'first'), 50_000);
  }
  const plans = buildMonthlyPaymentPlans(accruals, period, evidence, new Map([[name, detail]]));
  assert.equal(payrollPayoutForSlot(plans[0].plan, 'first'), 0);
  const html = renderToStaticMarkup(React.createElement(PayrollMonthlyPlan, {
    period, approved: true, accrualsOutdated: false, onEmployee: () => {}, accruals, evidence, plans,
  }));
  assert.match(html, /title="Остаток сверён с 1С"[^>]*><strong[^>]*>0\u00a0₽<\/strong><span[^>]*>Выдано 116\u00a0000\u00a0₽/);
  assert.match(html.slice(html.indexOf('<tfoot')), /Итого к выдаче.*>0\u00a0₽/);
});

test('the live statement shows the payroll balance, and flags only employees whose amount is blocked', async () => {
  const { default: React } = await import('react');
  const { renderToStaticMarkup } = await import('react-dom/server');
  const { default: PayrollLivePayments } = await import('../app/(dashboard)/admin/payroll/PayrollLivePayments');
  Object.assign(globalThis, { React });
  const name = 'Кештова Бэла', checkedAt = '2026-12-02T09:00:00Z';
  const dateFrom = '2026-11-01', dateTo = '2026-12-02';
  const receipt = doc({employeeName:name,amount:50_000,advancePeriod:null,comment:''});
  const data = {periodKey:period, cash:{dateFrom,dateTo,checkedAt,documents:[receipt]},
    balance:{version:1 as const,asOf:dateTo,checkedAt,rows:[]}};
  const accrual = {name,grossPay:100_000,dayPay:0,advance:0,fixedDeduction:0};
  const unknown = {...accrual,name:'Несопоставленный сотрудник'};
  const render = (accruals: (typeof accrual)[]) => renderToStaticMarkup(React.createElement(PayrollLivePayments, {
    enabled:true, initialTab:'payments', names:accruals.map(row => row.name), periodPicker:null,
    onEmployee:() => {}, children:null, read:{data,error:'',retry:() => {}},
    plan:{period,approved:true,accrualsOutdated:false,accruals},
  })).split('id="payroll-actual-payments"')[1];

  const ready = render([accrual]);
  assert.match(ready, /Осталось выдать.*50\u00a0000.*По ведомости и расходникам 1С/);
  assert.doesNotMatch(ready, /Пока не сверен|итоговые начисления|Не удалось посчитать|Частичный итог/);
  const partial = render([accrual, unknown]);
  assert.match(partial, /50\u00a0000.*Частичный итог/);
  assert.match(partial, /Не удалось посчитать остаток для 1 из 2/);
  assert.match(partial, /Не удалось сопоставить получателя в 1С/);
  const blocked = render([unknown]);
  assert.match(blocked, /Сумма недоступна/);
  assert.doesNotMatch(blocked, /Частичный итог/);
});

test('the 16 December column includes the current-month exit payment once and labels its period', async () => {
  const { default: React } = await import('react');
  const { renderToStaticMarkup } = await import('react-dom/server');
  const { PayrollMonthlyPlan, buildMonthlyPaymentPlans } = await import('../app/(dashboard)/admin/payroll/PayrollMonthlyPlan');
  Object.assign(globalThis, { React });
  const accruals = [{ name: 'Чеченова Милана', dayPay: 0, grossPay: 61_000, fixedDeduction: 0, advance: 0 }];
  const evidence = { asOf: '2026-12-07', cashCheckedAt: '2026-12-07T10:00:00Z', agreement: null, documentsFor: () => ({ documents: [] }) };
  const plans = buildMonthlyPaymentPlans(accruals, period, evidence);
  const render = (amount: number | null, paidAmount?: number) => renderToStaticMarkup(React.createElement(PayrollMonthlyPlan, {
    period, plans, accruals, evidence, approved: true, accrualsOutdated: false, layoutReview: true, onEmployee: () => {},
    alongsidePayment: { date: '2026-12-16', name: MUHAMED_PAYROLL_NAME, amount, paidAmount, basis: '5 выходов', onOpen: () => {} },
  }));
  const due = render(1_200_000);
  assert.match(due, /Кумыков Мухамед.*12\u00a0000\u00a0₽.*За выходы декабря/);
  assert.match(due, /Итого к выдаче.*73\u00a0000\u00a0₽/);
  assert.doesNotMatch(due, /<h3[^>]*>16 декабря/);
  assert.match(render(null), /Кумыков Мухамед.*Сумма уточняется.*За выходы декабря/);
  assert.match(render(0, 1_200_000), /Кумыков Мухамед.*Выдано 12\u00a0000\u00a0₽.*За выходы декабря/);
});

test('the payout schedule heading changes only when the selected month is closed', async () => {
  const { default: React } = await import('react');
  const { renderToStaticMarkup } = await import('react-dom/server');
  const { default: PayrollLivePayments } = await import('../app/(dashboard)/admin/payroll/PayrollLivePayments');
  Object.assign(globalThis, { React });
  const checkedAt = '2026-12-17T09:00:00Z';
  const dateTo = '2026-12-17';
  const render = (status?: 'archived' | 'changed', selected = period) =>
    renderToStaticMarkup(React.createElement(PayrollLivePayments, {
      enabled: true, initialTab: 'payments', layoutReview: true, names: [], periodPicker: null, onEmployee: () => {}, children: null,
      plan: { period: selected, approved: true, accrualsOutdated: false, accruals: [] },
      read: { error: '', retry: () => {}, data: {
        periodKey: period, cash: { dateFrom: '2026-11-01', dateTo, checkedAt, documents: [] },
        balance: { version: 1, asOf: dateTo, checkedAt, rows: [] },
        archive: status ? { status, revision: 1, sealedAt: checkedAt, reviewedAt: checkedAt } : null,
      } },
    }));

  const heading = /<h2 id="upcoming-payments"[^>]*>([^<]+)<\/h2>/;
  assert.equal(render().match(heading)?.[1], 'Предстоящие выплаты');
  assert.equal(render('archived').match(heading)?.[1], 'Выплаты по графику');
  assert.equal(render('archived', '2026-12').match(heading)?.[1], 'Предстоящие выплаты');
  assert.equal(render('changed').match(heading)?.[1], 'Предстоящие выплаты');
});

test('the payout screen shows receipt dates, an inline 25th, and a compact overpayment', async () => {
  const { default: React } = await import('react');
  const { renderToStaticMarkup } = await import('react-dom/server');
  const { default: PayrollLivePayments } = await import('../app/(dashboard)/admin/payroll/PayrollLivePayments');
  Object.assign(globalThis, { React });
  const checkedAt = '2026-12-02T09:00:00Z', dateFrom = '2026-11-01', dateTo = '2026-12-02';
  const astemir = 'Тохов Астемир', timur = FILM_TRAINEE_NAME, marat = 'Улубиев Марат';
  const documents = [
    doc({key:'cash-1:1', employeeName:astemir, employeeRef:'26a3dbc8-c37a-43fd-ab54-ff24d88c1001', documentDate:'2026-11-29', amount:50_000}),
    doc({key:'cash-2:1', employeeName:'Назранов Тимур', employeeRef:'15e2dbc8-c37a-43fd-ab54-ff24d88c1001', documentDate:'2026-11-28', amount:58_000}),
    doc({key:'cash-3:1', employeeName:marat, employeeRef:'830a355a-aeab-11df-8fe6-00241d5a8bc3',
      documentDate:'2026-11-25', documentNumber:'00OF-002217', amount:10_000, advancePeriod:null, comment:''}),
  ];
  const accruals = [{ name:astemir,grossPay:100_000,advance:50_000 }, { name:timur,grossPay:56_084,advance:58_000 },
    { name:marat,grossPay:10_000,advance:0 }].map(row => ({ ...row, dayPay:0, fixedDeduction:0 }));
  const html = renderToStaticMarkup(React.createElement(PayrollLivePayments, {
    enabled:true, initialTab:'payments', names:[astemir,timur,marat], periodPicker:null, onEmployee:() => {}, children:null,
    read:{error:'',retry:() => {},data:{periodKey:period,cash:{dateFrom,dateTo,checkedAt,documents},
      balance:{version:1,asOf:dateTo,checkedAt,rows:[{employeeRef:documents[0].employeeRef,
        employeeName:astemir, organizationRef:'organization', signedMinor:-7_600_000}]}}},
    plan:{period,approved:true,accrualsOutdated:false,accruals},
  }));
  const [upcoming, actual] = html.split('id="payroll-actual-payments"');
  assert.match(upcoming, /1 декабря.*16 декабря.*25 ноября.*Отдельный график/);
  assert.match(upcoming, /Улубиев Марат.*Выдано 10\u00a0000\u00a0₽/);
  assert.doesNotMatch(upcoming, /<h3[^>]*>25 ноября|Нет остатка/);
  assert.match(upcoming, /whitespace-nowrap[^>]*>Сверх расчёта 1\u00a0916\u00a0₽/);
  assert.match(actual, /Тохов Астемир.*50\u00a0000\u00a0₽.*<time dateTime="2026-11-29"[^>]*>29 ноября/);
  assert.doesNotMatch(actual, /Выдач: |Всего за все месяцы|76\u00a0000|Нет выдач|0,00/);
  assert.match(actual, /<td[^>]*data-label="01.12.2026" data-empty=""[^>]*><\/td>/);
  assert.match(actual, /data-label="Выдано за месяц"[^>]*>50\u00a0000\u00a0₽/);
  assert.match(actual, /data-label="Осталось выдать"[^>]*>0\u00a0₽/);
});

test('payment dates and their emphasis follow the settlement calendar across the new year', async () => {
  const { default: React } = await import('react');
  const { renderToStaticMarkup } = await import('react-dom/server');
  const { buildMonthlyPaymentPlans, PayrollMonthlyPlan } = await import('../app/(dashboard)/admin/payroll/PayrollMonthlyPlan');
  Object.assign(globalThis, { React });
  const accruals = [{ name: 'Чеченова Милана', grossPay: 100_000, dayPay: 20_000, fixedDeduction: 0, advance: 0 }];
  const first = doc({ key: 'first:1', amount: 20_000, documentDate: '2027-01-01', advancePeriod: null, comment: '' });
  const second = doc({ key: 'second:1', amount: 80_000, documentDate: '2027-01-16', advancePeriod: null, comment: '' });
  const atDate = (periodKey: string, asOf: string, documents: (typeof first)[]) => {
    const evidence = { asOf, cashCheckedAt: asOf + 'T09:00:00Z', agreement: null, documentsFor: () => ({ documents }) };
    const plans = buildMonthlyPaymentPlans(accruals, periodKey, evidence);
    const html = renderToStaticMarkup(React.createElement(PayrollMonthlyPlan, { period: periodKey, accruals, evidence,
      plans, onEmployee: () => {}, approved: true, accrualsOutdated: false }));
    return { header: html.slice(html.indexOf('<thead'), html.indexOf('</thead>')), remaining: plans[0].plan.remaining };
  };
  const before = atDate('2026-12', '2026-12-31', []);
  assert.match(before.header, /data-payment-date="next"[^>]*><span[^>]*>1 января 2027/);
  assert.deepEqual(before.remaining, { first: 2_000_000, second: 8_000_000, other: 0 });
  const midMonth = atDate('2026-12', '2027-01-02', [first]);
  assert.match(midMonth.header, /data-payment-date="past"[^>]*><span[^>]*>1 января 2027/);
  assert.match(midMonth.header, /data-payment-date="next"[^>]*><span[^>]*>16 января 2027/);
  assert.deepEqual(midMonth.remaining, { first: 0, second: 8_000_000, other: 0 });
  const closed = atDate('2026-12', '2027-01-17', [first, second]);
  assert.doesNotMatch(closed.header, /data-payment-date="next"/);
  assert.deepEqual(closed.remaining, { first: 0, second: 0, other: 0 });
  const next = atDate('2027-01', '2027-01-17', [first, second]);
  assert.match(next.header, /data-payment-date="next"[^>]*><span[^>]*>1 февраля 2027/);
  assert.deepEqual(next.remaining, before.remaining);
});
