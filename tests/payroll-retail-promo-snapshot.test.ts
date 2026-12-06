import assert from 'node:assert/strict';
import test from 'node:test';
import type { OneCPayrollSalesFact } from '../lib/one-c';
import { calculateRetailPromo, retailPromo } from '../lib/payroll-retail-promo';
import { prepareRetailPromoSnapshot } from '../lib/payroll-retail-promo-prepare';
import { promoPayrollFromSnapshot, readRetailPromoSnapshot } from '../lib/payroll-retail-promo-snapshot';
import { linkRetailReceiptReturnAcrossReports } from '../lib/payroll-retail-promo-receipts';
import { buildPayrollOneCPreview } from '../lib/payroll-one-c';

const scope = { periodKey: '2026-12', verifiedThrough: '2026-12-03', salesFingerprint: 'a'.repeat(64), rulesFingerprint: 'b'.repeat(64) };
const glass: OneCPayrollSalesFact = {
  period: '2026-12-03T17:59:35+03:00', recorderRef: 'realization-a', recorderName: 'Продажа А',
  recorderType: 'Реализация товаров и услуг', lineNumber: 2,
  managerRef: Object.keys(retailPromo.employees)[0], managerName: 'Костеренко Магомед',
  customerRef: 'retail', customerName: 'Розничный покупатель', organizationRef: 'org', organizationName: 'Розница',
  warehouseRef: retailPromo.warehouseRef, warehouseName: 'Розничный склад', productRef: 'glass-a',
  productCode: 'OF-00079410', productArticle: '', productName: 'Защитное стекло iPhone 18 Pro Max / 17 Pro Max Supglass SG-07 антиблик',
  productKindRef: 'glass', productKindName: 'Защитные стекла и пленки', productCategoryRef: '', productCategoryName: '',
  characteristicRef: '', characteristicName: '', quantity: 1, revenue: 800, baseCost: 250, additionalExpenses: 0,
  cost: 250, grossProfit: 550, vatAmount: 0, costReviewRequired: false, reportCost: 250, reportGrossProfit: 550,
  costCalculationPending: false,
};
const facts = [glass, { ...glass, recorderRef: 'realization-b', recorderName: 'Продажа Б' },
  { ...glass, period: '2026-12-02T17:59:35+03:00', recorderRef: 'before-campaign', recorderName: 'До акции' }];
const monthlyRows = buildPayrollOneCPreview(facts).rows;

test('saved proof uses the same monthly classifier without moving out-of-window accessory sales', () => {
  const result = calculateRetailPromo(facts, scope.verifiedThrough);
  const payload = prepareRetailPromoSnapshot(scope, result, facts, monthlyRows, []);
  assert.ok(payload);
  assert.equal(monthlyRows.length, 1);
  assert.equal(monthlyRows[0].revenue, 2400);
  assert.equal(payload.result.sales.reduce((sum, row) => sum + row.bonus, 0), 200);
  assert.deepEqual([...promoPayrollFromSnapshot(payload).accessoryBaseByPosting.values()].map(row => row.amount), [800, 800]);
  assert.equal(prepareRetailPromoSnapshot(scope, result, facts, [], []), null);
  assert.equal(prepareRetailPromoSnapshot(scope, result, [facts[0], facts[2]], monthlyRows, []), null);
});

test('a Supglass lens carries its fixed bonus and the exact accessory basis through the closed proof', () => {
  const lens = { ...glass, productRef: 'supglass-lens', productCode: 'OF-00077216',
    productName: 'Защитные линзы iPhone 17 Pro / 17 Pro Max на камеру ТРФТ Supglass Sg-31 серебристый' };
  const result = calculateRetailPromo([lens], scope.verifiedThrough);
  const snapshot = prepareRetailPromoSnapshot(scope, result, [lens], buildPayrollOneCPreview([lens]).rows, []);
  assert.ok(snapshot);
  assert.equal(snapshot.result.sales[0]?.product, 'supglassLens');
  assert.equal(snapshot.result.sales[0]?.bonus, 100);
  assert.equal(snapshot.accessory[0]?.amount, lens.revenue);
  assert.deepEqual(readRetailPromoSnapshot(JSON.parse(JSON.stringify(snapshot)), scope), snapshot);
});

test('a changed source, classification rule, cutoff or corrupted posting invalidates the shared snapshot', () => {
  const result = calculateRetailPromo(facts, scope.verifiedThrough);
  const snapshot = prepareRetailPromoSnapshot(scope, result, facts, monthlyRows, []);
  assert.ok(snapshot);
  assert.deepEqual(readRetailPromoSnapshot(JSON.parse(JSON.stringify(snapshot)), scope), snapshot);
  assert.equal(readRetailPromoSnapshot(snapshot, { ...scope, salesFingerprint: 'e'.repeat(64) }), null);
  assert.equal(readRetailPromoSnapshot(snapshot, { ...scope, rulesFingerprint: 'e'.repeat(64) }), null);
  assert.equal(readRetailPromoSnapshot(snapshot, { ...scope, verifiedThrough: '2026-12-04' }), null);
  assert.equal(readRetailPromoSnapshot({ ...snapshot, accessory: [{ ...snapshot.accessory[0], amount: 801 }, snapshot.accessory[1]] }, scope), null);
  assert.equal(readRetailPromoSnapshot({ ...snapshot, result: { ...result, sales: [{ ...result.sales[0], bonus: 110 }, result.sales[1]] } }, scope), null);
});


test('a late return in another shift survives the same snapshot path without charging the refund operator', () => {
  const sale = { ...glass, recorderRef: 'report-a', recorderType: 'Отчет о розничных продажах' };
  const [seller, refundOperator] = Object.keys(retailPromo.employees);
  const returned = { ...sale, recorderRef: 'report-b', recorderName: 'Закрытие второй смены',
    period: '2026-12-11T21:00:00+03:00', managerRef: refundOperator, managerName: 'Чеченова Милана',
    quantity: -1, revenue: -800, cost: -250, reportCost: -250, grossProfit: -550, reportGrossProfit: -550 };
  const saleReport = { documentRef: 'receipt-a', documentType: 'sale_check' as const,
    shiftRef: 'shift-a', day: '2026-12-03', reportRef: sale.recorderRef, reportDay: '2026-12-03' };
  const refundReport = { documentRef: 'receipt-b', documentType: 'return_check' as const,
    shiftRef: 'shift-b', day: '2026-12-11', reportRef: returned.recorderRef, reportDay: '2026-12-11' };
  const link = linkRetailReceiptReturnAcrossReports({
    sale: saleReport, refund: refundReport, originalCheckRef: saleReport.documentRef, sellerRef: seller,
    refundEmployeeRef: refundOperator, productRef: glass.productRef, soldUnits: 1, returnedUnits: 1, facts: [sale, returned],
    saleBalance: { complete: true, reportRef: sale.recorderRef, employeeRef: seller, productRef: glass.productRef, saleUnits: 1, returnUnits: 0, postedUnits: 1 },
    refundBalance: { complete: true, reportRef: returned.recorderRef, employeeRef: refundOperator, productRef: glass.productRef, saleUnits: 0, returnUnits: 1, postedUnits: -1 },
  });
  assert.ok(link);
  const lateScope = { ...scope, verifiedThrough: '2026-12-11' };
  const result = calculateRetailPromo([sale, returned], lateScope.verifiedThrough, new Map([[link.returnKey, link.originalSaleKey]]),
    new Map([[link.originalSaleKey, saleReport.day]]));
  const proof = prepareRetailPromoSnapshot(lateScope, result, [sale, returned], buildPayrollOneCPreview([sale, returned]).rows, []);
  assert.ok(proof);
  assert.deepEqual(proof.result.returns.map(row => [row.employee, row.bonus]), [['Костеренко Магомед', -100]]);
  assert.deepEqual(proof.accessory.map(row => [row.employee, row.amount]), [
    ['Костеренко Магомед', 800], ['Чеченова Милана', -800],
  ]);
});
