import assert from 'node:assert/strict';
import test from 'node:test';
import { retailPromo } from '../lib/payroll-retail-promo';
import type { PromoReceipt } from '../lib/payroll-retail-promo-kkm-source';
import { employeeRetailPromoTotal } from '../lib/payroll-retail-promo-live-view';
import { retailPromoReceiptPreview } from '../lib/payroll-retail-promo-receipt-preview';
import { readRetailCheckEvidence, type RetailCheckKey } from '../lib/payroll-retail-promo-receipts';

const cashRegisterRef = '879befd0-5099-11ed-8315-0025901e48ee';
const organizationRef = '1c2d6c5c-251f-11ec-ac9f-0025901e48ee';
const day = '2026-12-06';
const sale: PromoReceipt = {
  ref: 'a3000000-0000-4000-8000-000000000002', type: 'sale_check', shiftRef: 'a3000000-0000-4000-8000-000000000003',
  day, cashierRef: Object.keys(retailPromo.employees)[0], cashRegisterRef, organizationRef,
  items: [{ product: 'supglassLens', productRef: 'lens', quantity: 1, lineNumber: 7 }],
};
const refund: PromoReceipt = { ...sale, ref: 'a3000000-0000-4000-8000-000000000005', type: 'return_check', originalRef: sale.ref };
const reportRef = 'a3000000-0000-4000-8000-000000000004';
const open = { report: null, noReport: true, cashRegisterRef, organizationRef };
const booked = { amount: 400, through: '2026-12-05', details: [{ product: 'supglass', sold: 4, returned: 0, unitBonus: 100 }] } as const;

test('a probed cashier receipt expands only the card until its report is reflected', () => {
  const pending = retailPromoReceiptPreview([sale], new Map([[sale.ref, open]]), new Set());
  assert.equal(pending[0].key, 'check:' + sale.ref + ':7');
  assert.equal(employeeRetailPromoTotal({ ...booked, details: [...booked.details] }, pending)?.amount, 500);
  assert.equal(employeeRetailPromoTotal({ ...booked, details: [...booked.details] }, [])?.amount, 400);
  const proof = { ...open, noReport: false, report: { documentRef: sale.ref, documentType: sale.type, day, reportRef, reportDay: day, shiftRef: sale.shiftRef } };
  assert.deepEqual(retailPromoReceiptPreview([sale], new Map([[sale.ref, proof]]), new Set()), pending);
  assert.deepEqual(retailPromoReceiptPreview([sale], new Map([[sale.ref, proof]]), new Set([reportRef])), []);
});

test('a linked receipt return or an out-of-scope sale does not display a bonus', () => {
  const evidence = new Map([[sale.ref, open], [refund.ref, open]]);
  assert.deepEqual(retailPromoReceiptPreview([sale, refund], evidence, new Set()), []);
  assert.deepEqual(retailPromoReceiptPreview([sale, refund], new Map([[sale.ref, open]]), new Set()), []);
  for (const other of [{ ...sale, cashierRef: 'other' }, { ...sale, cashRegisterRef: 'other' },
    { ...sale, organizationRef: 'other' }, { ...sale, day: '2026-12-11' }]) {
    assert.deepEqual(retailPromoReceiptPreview([other], evidence, new Set()), []);
  }
});

test('a posted receipt in an open shift is available separately from verified report evidence', () => {
  const expected: RetailCheckKey = { documentRef: sale.ref, documentType: sale.type, day, shiftRef: sale.shiftRef };
  const doc = { document_ref: sale.ref, document_type: sale.type, document_datetime: '06.12.2026 12:22:19',
    cash_shift_ref: sale.shiftRef, cash_register_ref: cashRegisterRef, organization_ref: organizationRef, posted: true,
    deletion_mark: false, shift_posted: false, cash_register_matches_shift: true, check_status: 'Чек пробит', report_count: 0, reports: [] };
  const read = (row: typeof doc) => readRetailCheckEvidence({
    ok: true, mode: 'read-only-diagnostics', partial: false, truncated: false, document_ref_filter: sale.ref,
    document_type_filter: sale.type, date_from: day, date_to: day, warnings: [], documents: [row],
  }, expected);
  assert.deepEqual(read(doc), open);
  assert.equal(read({ ...doc, deletion_mark: true }), null);
  assert.equal(read({ ...doc, posted: false }), null);
  assert.equal(read({ ...doc, cash_register_matches_shift: false }), null);
});
