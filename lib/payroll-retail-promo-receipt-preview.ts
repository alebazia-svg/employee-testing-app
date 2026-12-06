import { retailPromo } from './payroll-retail-promo';
import type { PromoReceipt } from './payroll-retail-promo-kkm-source';
import type { readRetailCheckEvidence } from './payroll-retail-promo-receipts';
import type { RetailPromoLivePosting } from './payroll-retail-promo-live-view';

type Evidence = NonNullable<ReturnType<typeof readRetailCheckEvidence>>;
export type PromoReceiptPreview = RetailPromoLivePosting & { employee: string; key: string };

const organization = '1c2d6c5c-251f-11ec-ac9f-0025901e48ee';
// The two cash registers whose posted reports use the campaign's retail warehouse.
const registers = new Set(['879befd0-5099-11ed-8315-0025901e48ee', 'e4f1c119-1ade-11f0-b3d7-002590803daf']);

export function retailPromoReceiptPreview(
  receipts: readonly PromoReceipt[], evidence: ReadonlyMap<string, Evidence>, postedReports: ReadonlySet<string>,
): PromoReceiptPreview[] {
  const scoped = receipts.filter(row => row.organizationRef === organization && registers.has(row.cashRegisterRef));
  if (scoped.some(row => {
    const proof = evidence.get(row.ref);
    return proof?.organizationRef !== organization || proof.cashRegisterRef !== row.cashRegisterRef;
  })) return [];
  const refunds = new Map<string, PromoReceipt[]>();
  for (const row of scoped) {
    if (row.type !== 'return_check' || !row.originalRef) continue;
    const previous = refunds.get(row.originalRef) ?? [];
    previous.push(row);
    refunds.set(row.originalRef, previous);
  }
  return scoped.flatMap((row) => {
    if (row.type !== 'sale_check' || row.day < retailPromo.from || row.day > retailPromo.through) return [];
    const employee = retailPromo.employees[row.cashierRef];
    const proof = evidence.get(row.ref);
    if (!employee || !proof || !(proof.noReport || (proof.report && !postedReports.has(proof.report.reportRef)))) return [];
    const returns = refunds.get(row.ref) ?? [];
    return row.items.flatMap((item) => {
      if (returns.length && row.items.filter(line => line.productRef === item.productRef).length > 1) return [];
      const quantity = item.quantity - returns.reduce((sum, refund) => sum + refund.items
        .filter(line => line.productRef === item.productRef).reduce((units, line) => units + line.quantity, 0), 0);
      return quantity > 0 ? [{ employee, key: 'check:' + row.ref + ':' + item.lineNumber, product: item.product, quantity, postedDay: row.day }] : [];
    });
  });
}
