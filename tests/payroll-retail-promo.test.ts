import assert from 'node:assert/strict';
import test from 'node:test';
import { buildEmptyManagerSummary, payrollEmployees } from '../lib/payroll-calculation-engine';
import { buildDailyPayrollBase } from '../lib/payroll-daily-calculation';
import { moscowDateKey } from '../lib/one-c-date';
import { buildRetailPromoBreakdown, readRetailPromoBreakdown, readSavedRetailPromoBreakdown } from '../lib/payroll-retail-promo-breakdown';
import { getRetailPromoStatus } from '../lib/payroll-retail-promo-period';
import { employeeRetailPromoTotal, pendingRetailPromo, retailPromoSalesSummary, unseenEmployeeRetailPromoSales } from '../lib/payroll-retail-promo-live-view';
import { roundEmployeeEarnings } from '../lib/employee-payroll-estimate';
import { applyVerifiedRetailPromoPayroll, calculateRetailPromo, linkRetailPromoRealizationReturns, retailPromo } from '../lib/payroll-retail-promo';

type Fact = Parameters<typeof calculateRetailPromo>[0][number];
const [magomed, milana, zukhra] = Object.keys(retailPromo.employees);
const original: Fact = {
  period: '2026-12-03T17:59:35+03:00',
  recorderRef: '2420a993-ef2a-11f1-95c2-002590803daf',
  recorderName: '00OF-014386',
  recorderType: 'Реализация товаров и услуг',
  lineNumber: 2,
  managerRef: magomed,
  warehouseRef: retailPromo.warehouseRef,
  productRef: '3f3eddec-12de-11f1-b9b3-002590803daf',
  productName: 'Защитное стекло iPhone 18 Pro Max / 17 Pro Max Supglass SG-07 антиблик',
  characteristicRef: '',
  quantity: 1,
  revenue: 800,
};
const next = { ...original, period: '2026-12-03T18:05:46+03:00', recorderRef: '041668c0-ef2b-11f1-95c2-002590803daf', recorderName: '00OF-014388' };
const saleKey = `${original.recorderRef}:2`;
const lens: Fact = { ...original, recorderRef: 'lens-sale', productRef: 'supglass-lens',
  period: '2026-12-06T12:22:19+03:00',
  productName: 'Защитные линзы iPhone 17 Pro / 17 Pro Max на камеру ТРФТ Supglass Sg-31 серебристый' };

test('Supglass glass earns 100 RUB alongside lenses when the name joins the brand to the model number', () => {
  const glass: Fact = { ...lens, recorderRef: 'ipad-glass', productRef: '70261ce4-87c9-11f0-a244-002590803daf',
    productName: 'Защитное стекло для iPad Miuni 6 / 7Supglass SG-20 8.3" прозрачный' };
  const alternateName = { ...glass, recorderRef: 'alternate-order', productRef: 'another-glass', productName: 'Стекло защитное Supglass SG-20' };
  const anotherBrand = { ...glass, recorderRef: 'similar-name', productRef: 'different-product', productName: 'Защитное стекло MegaSupglass' };
  const caseForGlass = { ...glass, recorderRef: 'unrelated-item', productRef: 'phone-case', productName: 'Чехол с защитным стеклом Supglass' };
  const result = calculateRetailPromo([lens, glass, alternateName, anotherBrand, caseForGlass], '2026-12-06');
  assert.deepEqual(result.sales.map(row => [row.product, row.bonus]), [['supglassLens', 100], ['supglass', 100], ['supglass', 100]]);
  assert.equal(result.sales.reduce((sum, row) => sum + row.bonus, 0), 300);
  assert.deepEqual(result.issues, []);
});

test('changes the campaign badge at midnight Moscow time on 11 December', () => {
  const status = (instant: string) => getRetailPromoStatus(moscowDateKey(new Date(instant)));
  assert.equal(status('2026-12-02T20:59:59Z'), 'Запланирована');
  assert.equal(status('2026-12-02T21:00:00Z'), 'Действует');
  assert.equal(status('2026-12-10T20:59:59Z'), 'Действует');
  assert.equal(status('2026-12-10T21:00:00Z'), 'Завершена');
});

test('replays the two documented sales and ignores zero-unit register lines', () => {
  const rows = [original, next].flatMap(row => [row, { ...row, lineNumber: 3, quantity: 0, revenue: 0 }]);
  const result = calculateRetailPromo(rows, '2026-12-03');
  assert.deepEqual(result.sales.map(({ document, employee, quantity, revenue, bonus }) => ({ document, employee, quantity, revenue, bonus })),
    ['00OF-014386', '00OF-014388'].map(document => ({ document, employee: 'Костеренко Магомед', quantity: 1, revenue: 800, bonus: 100 })));
  assert.deepEqual(result.issues, []);
});

test('uses Moscow dates, exact employee/store scope and the exact Samsung product', () => {
  const result = calculateRetailPromo([
    { ...original, recorderRef: 'before', period: '2026-12-02T20:59:59Z' },
    { ...original, recorderRef: 'start', period: '2026-12-02T21:00:00Z', managerRef: zukhra },
    { ...original, recorderRef: 'end', period: '2026-12-10T20:59:59Z', managerRef: milana, productRef: retailPromo.samsungRef, productName: 'Сетевая зарядка 1Type-C Samsung 60W Оригинал Черный', quantity: 2 },
    { ...original, recorderRef: 'after', period: '2026-12-10T21:00:00Z' },
    { ...original, recorderRef: 'wholesale', warehouseRef: 'wholesale' },
    { ...original, recorderRef: 'installer', managerRef: 'd20e6a0f-e36a-11f1-95c1-002590803daf' },
    { ...original, recorderRef: 'charger', productName: 'Сетевая зарядка Samsung 60W' },
    { ...original, recorderRef: 'other-glass', productName: 'Защитное стекло iPhone Remax' },
  ], '2026-12-10');
  assert.deepEqual(result.sales.map(row => [row.date, row.employee, row.quantity, row.bonus]), [
    ['2026-12-03', 'Абшаева Зухра', 1, 100],
    ['2026-12-10', 'Чеченова Милана', 2, 1000],
  ]);
});

test('only a verified linked return reverses the original seller, once per sold unit', () => {
  const returned = { ...original, period: '2026-12-11T12:00:00+03:00', recorderType: 'Возврат товаров от клиента',
    recorderRef: 'return-1', managerRef: milana, quantity: -1, revenue: -800 };
  const extra = { ...returned, recorderRef: 'return-2' };
  const result = calculateRetailPromo([returned, extra, original], '2026-12-11', new Map([
    ['return-1:2', saleKey], ['return-2:2', saleKey],
  ]));
  assert.deepEqual(result.returns.map(row => [row.employee, row.originalSaleKey, row.quantity, row.bonus]),
    [['Костеренко Магомед', saleKey, -1, -100]]);
  assert.deepEqual(result.issues, [{ key: 'return-2:2', reason: 'invalid-return' }]);
  assert.deepEqual(calculateRetailPromo([original, returned], '2026-12-10').returns, []);
  const otherWarehouse = calculateRetailPromo([original, { ...returned, warehouseRef: 'returns-warehouse' }],
    '2026-12-11', new Map([['return-1:2', saleKey]]));
  assert.equal(otherWarehouse.returns[0]?.bonus, -100);
  const unresolved = calculateRetailPromo([original, returned], '2026-12-11');
  assert.deepEqual(unresolved.returns, []);
  assert.deepEqual(unresolved.issues, [{ key: 'return-1:2', reason: 'unlinked-return' }]);
});

test('Supglass lenses are a separate 100 RUB item, and their refunds follow the original sale', () => {
  const refund = { ...lens, recorderRef: 'lens-refund', recorderType: 'Возврат товаров от клиента',
    period: '2026-12-07T10:00:00+03:00', managerRef: milana, quantity: -1, revenue: -800 };
  const result = calculateRetailPromo([original, lens, refund,
    { ...lens, recorderRef: 'another-brand', productName: 'Защитные линзы iPhone 17 Pro Keephone' },
    { ...lens, recorderRef: 'another-category', productName: 'Чехол iPhone 17 Pro Supglass' },
    { ...lens, recorderRef: 'before-campaign', period: '2026-12-02T12:00:00+03:00' },
  ], '2026-12-07', new Map([['lens-refund:2', 'lens-sale:2']]));
  assert.deepEqual(result.sales.map(row => [row.product, row.bonus]), [['supglass', 100], ['supglassLens', 100]]);
  assert.deepEqual(result.returns.map(row => [row.product, row.employee, row.bonus]),
    [['supglassLens', 'Костеренко Магомед', -100]]);
  assert.deepEqual(result.issues, []);
  const lines = buildRetailPromoBreakdown([...result.sales, ...result.returns], 'Костеренко Магомед');
  assert.deepEqual(readRetailPromoBreakdown(lines, 100), [
    { product: 'supglass', sold: 1, returned: 0, unitBonus: 100 },
    { product: 'supglassLens', sold: 1, returned: 1, unitBonus: 100 },
  ]);
  const live = [{ product: 'supglassLens', postedDay: '2026-12-06', quantity: 1 }] as const;
  const closed = { amount: 100, through: '2026-12-03', details: [lines[0]] };
  const added = employeeRetailPromoTotal(closed, live);
  assert.deepEqual(added, { amount: 200, details: [lines[0], { ...lines[1], returned: 0 }] });
  assert.deepEqual(employeeRetailPromoTotal({ ...added!, through: '2026-12-06' }, live), added);
});

test('rejects duplicate sale identities instead of counting the same sale twice', () => {
  assert.throws(() => calculateRetailPromo([original, original], '2026-12-03'), /Повтор строки/);
});

test('accepts a posted direct 1C realization link for an unambiguous return line', () => {
  const returned = { ...original, period: '2026-12-11T12:00:00+03:00', recorderType: 'Возврат товаров от клиента',
    recorderRef: 'case-return', managerRef: zukhra, quantity: -1, revenue: -800 };
  const link = {
    realization: { ref: original.recorderRef, posted: true, deletionMark: false },
    returns: { direct: [{ ref: returned.recorderRef, documentType: 'Документ.ВозвратТоваровОтКлиента', posted: true,
      matchType: 'direct', sourcePaths: ['Документ.ВозвратТоваровОтКлиента.ДокументРеализации'] }] },
  };
  const facts = [original, returned, { ...returned, lineNumber: 3, quantity: 0, revenue: 0 }];
  const result = calculateRetailPromo(facts, '2026-12-11', linkRetailPromoRealizationReturns(facts, [link, link]));
  assert.deepEqual(result.returns.map(row => [row.employee, row.bonus]), [['Костеренко Магомед', -100]]);
  assert.deepEqual(result.issues, []);

  const sameOrderOnly = { ...link, returns: { direct: [{ ...link.returns.direct[0], sourcePaths: ['ЗаказКлиента'] }] } };
  assert.equal(linkRetailPromoRealizationReturns(facts, [sameOrderOnly]).size, 0);
  assert.equal(linkRetailPromoRealizationReturns([...facts, { ...original, lineNumber: 42 }], [link]).size, 0);
  assert.equal(linkRetailPromoRealizationReturns([...facts, { ...returned, lineNumber: 42 }], [link]).size, 0);
  assert.equal(linkRetailPromoRealizationReturns(facts, [link, { ...link, realization: { ...link.realization, ref: next.recorderRef } }]).size, 0);
});

test('shared payroll adds the fixed campaign bonus and removes the existing 5% only once', () => {
  const manager = 'Костеренко Магомед';
  const directory = { [manager]: payrollEmployees[manager], 'Чеченова Милана': payrollEmployees['Чеченова Милана'] };
  const originalSummary = { ...buildEmptyManagerSummary(directory[manager]), revenue: 7000, accessoryBase: 4000,
    accessoryRate: 0.05, accessoryBonus: 200, filmBonus: 50, totalBonus: 250 };
  const input = { periodKey: '2026-12', directory, users: [], summaries: [originalSummary],
    manual: {}, fixed: {}, purchase: { advance: '', deduction: '', comment: '' }, purchaseBase: 0 };
  const result = calculateRetailPromo([original, next], '2026-12-03');
  const verified = new Map(result.sales.map(sale => [sale.key, { employee: sale.employee, amount: sale.revenue }]));
  const base = buildDailyPayrollBase(input).find(row => row.manager === manager)!;
  const final = buildDailyPayrollBase({ ...input, retailPromoEvidence: { result, accessoryBaseByPosting: verified } });
  const row = final.find(row => row.manager === manager)!;
  assert.equal(row.retailPromoBonus, 200);
  assert.equal(row.accessoryBase, 2400);
  assert.equal(row.accessoryBonus, 120);
  assert.equal(row.revenue, 7000);
  assert.equal(row.grossPay - base.grossPay, 120);
  assert.equal(row.netPay - base.netPay, 120);
  assert.equal(final.find(row => row.manager === 'Чеченова Милана')!.retailPromoBonus, 0);
  assert.equal(roundEmployeeEarnings([{ label: 'Аксессуары', amount: row.accessoryBonus },
    { label: 'Бонус за продажи по акции', amount: row.retailPromoBonus! }])!.earnings.find(
    earning => earning.label === 'Бонус за продажи по акции')!.amount, 200);
  assert.throws(() => buildDailyPayrollBase({ ...input, retailPromoEvidence: { result, accessoryBaseByPosting: new Map() } }),
    /Не удалось сверить строку акции/);
  assert.throws(() => buildDailyPayrollBase({ ...input, periodKey: '2027-01', retailPromoEvidence: { result, accessoryBaseByPosting: verified } }),
    /Данные акции не готовы/);
});

test('a linked refund cancels the original bonus and neutralizes the ordinary return percentage where it was posted', () => {
  const returned = { ...original, period: '2026-12-11T12:00:00+03:00', recorderType: 'Возврат товаров от клиента',
    recorderRef: 'return-other', managerRef: 'installer', quantity: -1, revenue: -800 };
  const result = calculateRetailPromo([original, returned], '2026-12-11', new Map([['return-other:2', saleKey]]));
  const manager = 'Костеренко Магомед';
  const receiptOperator = 'Тимур';
  const baseline = { ...buildEmptyManagerSummary(payrollEmployees[manager]), accessoryBase: 1000, accessoryRate: 0.05, accessoryBonus: 50, totalBonus: 50 };
  const rows = applyVerifiedRetailPromoPayroll('2026-12', [baseline, { ...baseline, manager: receiptOperator }], {
    result, accessoryBaseByPosting: new Map([
      [saleKey, { employee: manager, amount: 800 }], ['return-other:2', { employee: receiptOperator, amount: -800 }],
    ]),
  });
  assert.deepEqual(rows.map(row => [row.manager, row.accessoryBonus, row.retailPromoBonus]), [
    [manager, 10, 0], [receiptOperator, 90, undefined],
  ]);
});

test('the date of the receipt controls campaign eligibility if a retail report is posted later', () => {
  const report = { ...original, period: '2026-12-11T00:10:00+03:00', recorderType: 'Отчет о розничных продажах' };
  const unverified = calculateRetailPromo([report], '2026-12-11');
  assert.deepEqual(unverified.sales, []);
  assert.deepEqual(unverified.issues, [{ key: saleKey, reason: 'unverified-report-sale-date' }]);
  const verified = calculateRetailPromo([report], '2026-12-11', new Map(), new Map([[saleKey, '2026-12-10']]));
  assert.equal(verified.sales[0]?.date, '2026-12-10');
  assert.equal(verified.sales[0]?.bonus, 100);
  assert.deepEqual(calculateRetailPromo([report], '2026-12-10', new Map(), new Map([[saleKey, '2026-12-10']])).sales, []);
  const firstReport = { ...report, period: '2026-12-03T00:10:00+03:00' };
  assert.deepEqual(calculateRetailPromo([firstReport], '2026-12-03', new Map(), new Map([[saleKey, '2026-12-02']])).sales, []);
});

test('keeps the employee’s item quantities and refunds tied to their exact net bonus', () => {
  const [seller, chargerSeller, noSales] = Object.values(retailPromo.employees);
  const campaign = [
    { employee: seller, product: 'supglass', quantity: 1 },
    { employee: seller, product: 'supglass', quantity: 1 },
    { employee: chargerSeller, product: 'samsung60', quantity: 1 },
    { employee: seller, product: 'supglass', quantity: -1 },
  ] as const;
  const glass = buildRetailPromoBreakdown(campaign, seller);
  const charger = buildRetailPromoBreakdown(campaign, chargerSeller);
  assert.deepEqual(glass, [{ product: 'supglass', sold: 2, returned: 1, unitBonus: 100 }]);
  assert.deepEqual(charger, [{ product: 'samsung60', sold: 1, returned: 0, unitBonus: 500 }]);
  assert.deepEqual(buildRetailPromoBreakdown(campaign, noSales), []);
  const source = { retailPromoBreakdown: { version: 1, employees: { [seller]: glass, [chargerSeller]: charger } } };
  assert.deepEqual(readSavedRetailPromoBreakdown(source, seller, 100), glass);
  assert.deepEqual(readSavedRetailPromoBreakdown(source, chargerSeller, 500), charger);
  assert.equal(readSavedRetailPromoBreakdown(source, noSales, 0), undefined);
  assert.equal(readSavedRetailPromoBreakdown(source, seller, 500), undefined);
  assert.equal(readRetailPromoBreakdown([{ ...glass[0], returned: 3 }], -100), undefined);
  assert.equal(readRetailPromoBreakdown([...charger, ...charger], 1000), undefined);
});

test('live bonus follows the register posting day, disappears as salary coverage catches up and keeps earlier returns separate', () => {
  const rows = [
    { product: 'supglass', postedDay: '2026-12-03', quantity: 2 },
    { product: 'samsung60', postedDay: '2026-12-04', quantity: 1 },
    { product: 'supglass', postedDay: '2026-12-04', quantity: -1, originalPostedDay: '2026-12-03' },
  ] as const;
  assert.equal(pendingRetailPromo(rows).amount, 600);
  assert.deepEqual(pendingRetailPromo(rows, '2026-12-03'), {
    lines: [{ product: 'samsung60', sold: 1, returned: 0, unitBonus: 500 }],
    earlierReturnAmount: -100, amount: 400,
  });
  assert.deepEqual(pendingRetailPromo(rows, '2026-12-04'), { lines: [], earlierReturnAmount: 0, amount: 0 });
});

test('ADMIN shows current sales amounts and counts without duplicating the covered 1C documents', () => {
  const glass = { product: 'supglass', quantity: 2, revenue: 1600, postedDay: '2026-12-03', document: 'Продажи стекла' } as const;
  const charger = { product: 'samsung60', quantity: 1, revenue: 2600, postedDay: '2026-12-04', document: 'Продажа зарядки' } as const;
  const lens = { product: 'supglassLens', quantity: 1, revenue: 1100, postedDay: '2026-12-04', document: 'Продажа линз' } as const;
  const live = [glass, charger, lens];
  const totals = { supglass: 2, supglassLens: 1, samsung60: 1, units: 4, revenue: 5300 };
  assert.deepEqual(retailPromoSalesSummary([glass], live, '2026-12-03'), totals);
  assert.deepEqual(retailPromoSalesSummary([glass, charger, lens], live, '2026-12-04'), totals);
  assert.deepEqual(retailPromoSalesSummary([], live), totals);
  const refund = { ...charger, quantity: -1, revenue: -2600, originalPostedDay: '2026-12-04' };
  assert.deepEqual(retailPromoSalesSummary([glass], [...live, refund], '2026-12-03'), totals);
  assert.equal(pendingRetailPromo([...live, refund], '2026-12-03').amount, 100);
});


test('seen sales stay seen across posting dates and only new sale identities light the indicator', () => {
  const first = { key: 'first-sale', postedDay: '2026-12-03' };
  const second = { key: 'second-sale', postedDay: '2026-12-04' };
  const seen = new Set([first.key]);
  assert.deepEqual(unseenEmployeeRetailPromoSales([first], seen), []);
  assert.deepEqual(unseenEmployeeRetailPromoSales([{ ...first, postedDay: '2026-12-05' }, second], seen), [second]);
  assert.deepEqual(unseenEmployeeRetailPromoSales([], seen), []);
  assert.deepEqual(unseenEmployeeRetailPromoSales([second], new Set([first.key, second.key])), []);
});


test('employee total combines verified and new sales once, including a return on an earlier sale', () => {
  const glass = { product: 'supglass', sold: 2, returned: 0, unitBonus: 100 } as const;
  const postings = [
    { product: 'supglass', quantity: 2, postedDay: '2026-12-03' },
    { product: 'supglass', quantity: 1, postedDay: '2026-12-05' },
  ] as const;
  const booked = { amount: 200, through: '2026-12-03', details: [glass] };
  const expected = { amount: 300, details: [{ ...glass, sold: 3 }] };
  assert.deepEqual(employeeRetailPromoTotal(booked, postings), expected);
  assert.deepEqual(employeeRetailPromoTotal({ ...expected, through: '2026-12-05' }, postings), expected);
  assert.deepEqual(employeeRetailPromoTotal(booked, [
    ...postings, { product: 'supglass', quantity: -1, postedDay: '2026-12-05', originalPostedDay: '2026-12-03' },
  ]), { amount: 200, details: [{ ...glass, sold: 3, returned: 1 }] });
  assert.equal(employeeRetailPromoTotal({ amount: 0, through: '2026-12-03' }, []), undefined);
  assert.deepEqual(employeeRetailPromoTotal({ amount: 200 }, []), { amount: 200 });
});
