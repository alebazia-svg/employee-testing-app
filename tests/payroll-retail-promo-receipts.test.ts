import assert from 'node:assert/strict';
import test from 'node:test';
import { isRetailReceiptReturnAlreadyNetted, linkRetailReceiptReturnAcrossReports, readRetailCheckReport, verifyRetailReportSaleDay, verifyRetailReportSaleProof } from '../lib/payroll-retail-promo-receipts';

const expected = { documentRef: '10000000-0000-0000-0000-000000000001', documentType: 'sale_check' as const,
  shiftRef: '10000000-0000-0000-0000-000000000002', day: '2026-11-30' };
const report = { report_ref: '10000000-0000-0000-0000-000000000003', report_datetime: '30.11.2026 20:51:57',
  report_posted: true, report_deletion_mark: false };
const document = { document_ref: expected.documentRef, document_type: expected.documentType, document_datetime: '30.11.2026 20:00:00',
  cash_shift_ref: expected.shiftRef, posted: true, deletion_mark: false, shift_posted: true,
  cash_register_matches_shift: true, check_status: 'Чек пробит', report_count: 1, reports: [report] };
const raw = { ok: true, mode: 'read-only-diagnostics', partial: false, truncated: false, document_type_filter: 'sale_check',
  document_ref_filter: expected.documentRef, date_from: expected.day, date_to: expected.day, warnings: [], documents: [document] };

test('the live 1C response format binds only an exact posted receipt and its unique active report', () => {
  assert.deepEqual(readRetailCheckReport(raw, expected), { ...expected, reportRef: report.report_ref, reportDay: expected.day });
  assert.equal(readRetailCheckReport({ ...raw, partial: true }, expected), null);
  assert.equal(readRetailCheckReport({ ...raw, documents: [{ ...document, shift_posted: false }] }, expected), null);
  assert.equal(readRetailCheckReport({ ...raw, documents: [{ ...document, cash_shift_ref: 'another-shift' }] }, expected), null);
  const twoActive = { ...raw, documents: [{ ...document, report_count: 2, reports: [
    report, { ...report, report_ref: '10000000-0000-0000-0000-000000000004' },
  ] }] };
  assert.equal(readRetailCheckReport(twoActive, expected), null);
});

const sale = { ...expected, reportRef: report.report_ref, reportDay: expected.day };
const refund = { ...sale, documentRef: 'refund', documentType: 'return_check' as const };

test('two receipts minus one return already posted as one unit must not be reversed twice', () => {
  const state = { sale, refund, originalCheckRef: sale.documentRef, sellerRef: 'seller', productRef: 'glass',
    returnedUnits: 1, balance: { complete: true, reportRef: sale.reportRef, productRef: 'glass', employeeRef: 'seller',
      saleUnits: 2, returnUnits: 1, postedUnits: 1 } };
  assert.equal(isRetailReceiptReturnAlreadyNetted(state), true);
  assert.equal(isRetailReceiptReturnAlreadyNetted({ ...state, balance: { ...state.balance, postedUnits: 2 } }), false);
  assert.equal(isRetailReceiptReturnAlreadyNetted({ ...state, balance: { ...state.balance, complete: false } }), false);
  assert.equal(isRetailReceiptReturnAlreadyNetted({ ...state, refund: { ...refund, shiftRef: 'different' } }), false);
});

test('a separate shift requires the original link and one exact signed line in each complete report', () => {
  const later = { ...refund, day: '2026-12-06', reportDay: '2026-12-06', shiftRef: 'other-shift', reportRef: 'other-report' };
  const original = { recorderRef: sale.reportRef, lineNumber: 3, managerRef: 'seller', productRef: 'glass', characteristicRef: 'model', quantity: 2 };
  const returned = { ...original, recorderRef: later.reportRef, lineNumber: 7, managerRef: 'other-employee', quantity: -1 };
  const state = {
    sale, refund: later, originalCheckRef: sale.documentRef, sellerRef: original.managerRef, refundEmployeeRef: returned.managerRef,
    productRef: 'glass', soldUnits: 2, returnedUnits: 1, facts: [original, returned],
    saleBalance: { complete: true, reportRef: sale.reportRef, employeeRef: original.managerRef, productRef: 'glass', saleUnits: 2, returnUnits: 0, postedUnits: 2 },
    refundBalance: { complete: true, reportRef: later.reportRef, employeeRef: returned.managerRef, productRef: 'glass', saleUnits: 0, returnUnits: 1, postedUnits: -1 },
  };
  assert.deepEqual(linkRetailReceiptReturnAcrossReports(state), { returnKey: 'other-report:7', originalSaleKey: sale.reportRef + ':3' });
  assert.equal(linkRetailReceiptReturnAcrossReports({ ...state, originalCheckRef: 'unrelated' }), null);
  assert.equal(linkRetailReceiptReturnAcrossReports({ ...state, facts: [original, returned, { ...returned, lineNumber: 8 }] }), null);
  assert.equal(linkRetailReceiptReturnAcrossReports({ ...state, facts: [original, { ...returned, characteristicRef: 'other' }] }), null);
});


test('a retail report gets a campaign sale date only after a complete same-day receipt reconciliation', () => {
  const reportLine = { recorderRef: sale.reportRef, lineNumber: 4, managerRef: 'seller', productRef: 'glass',
    characteristicRef: '', quantity: 1 };
  const first = { report: sale, cashierRef: 'seller', productRef: 'glass', itemNumber: 1, quantity: 1 };
  const second = { ...first, report: { ...sale, documentRef: 'second' } };
  const cancellation = { ...first, report: refund };
  const complete = { reportLine, scopeComplete: true, receipts: [first, second, cancellation] };
  assert.equal(verifyRetailReportSaleDay(complete), sale.day);
  assert.deepEqual(verifyRetailReportSaleProof(complete), { day: sale.day, saleLineKeys: [sale.documentRef + ':1', 'second:1'] });
  assert.equal(verifyRetailReportSaleDay({ ...complete, scopeComplete: false }), null);
  assert.equal(verifyRetailReportSaleDay({ ...complete, receipts: [first, first, cancellation] }), null);
  assert.equal(verifyRetailReportSaleDay({ ...complete, receipts: [first, { ...second, cashierRef: 'not-seller' }, cancellation] }), null);
  assert.equal(verifyRetailReportSaleDay({ ...complete, receipts: [first, { ...second, report: { ...second.report, day: '2026-12-01' } }, cancellation] }), null);
});
