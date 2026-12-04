import type { OneCPayrollSalesFact } from './one-c';
import { buildPayrollOneCPreview, type PayrollOneCPreviewRow } from './payroll-one-c';
import { payrollOneCPreviewAggregateKey } from './payroll-one-c-control-snapshots';
import { classifyPayrollSalesRows, getPayrollSalesManagerNameForPeriod, isAccessoryBonusRow, type PayrollSalesClassificationRule } from './payroll-sales-classification';
import type { VerifiedRetailPromoPayroll } from './payroll-retail-promo';
import { readRetailPromoSnapshot, retailPromoSnapshotVersion, type RetailPromoSnapshotScope } from './payroll-retail-promo-snapshot';

/** Bind every proven movement to the exact row used by the regular calculation.
 * Keep the whole sales total and remove only this movement's accessory basis.
 */
export function prepareRetailPromoSnapshot(
  scope: RetailPromoSnapshotScope,
  result: VerifiedRetailPromoPayroll['result'],
  facts: readonly OneCPayrollSalesFact[],
  monthlyRows: readonly PayrollOneCPreviewRow[],
  rules: PayrollSalesClassificationRule[],
) {
  const movementByKey = new Map<string, OneCPayrollSalesFact>();
  for (const fact of facts) {
    const key = `${fact.recorderRef}:${fact.lineNumber}`;
    if (movementByKey.has(key)) return null;
    movementByKey.set(key, fact);
  }

  const normalized = monthlyRows.flatMap(row => {
    const manager = getPayrollSalesManagerNameForPeriod(row.manager, scope.periodKey);
    if (!manager) return [];
    return [{
      ...row, manager, registrar: '', registrars: [],
      profitability: row.revenue ? row.grossProfit / row.revenue * 100 : 0,
      aggregateKey: payrollOneCPreviewAggregateKey(row),
      sourceCostReviewRows: row.costReviewRows, sourceCostCalculationPendingRows: row.costCalculationPendingRows,
    }];
  });
  const classifiedByKey = new Map<string, ReturnType<typeof classifyPayrollSalesRows>['rows'][number]>();
  for (const row of classifyPayrollSalesRows(normalized, rules).rows) {
    const key = (row as typeof row & { aggregateKey?: string }).aggregateKey;
    if (!key || classifiedByKey.has(key)) return null;
    classifiedByKey.set(key, row);
  }

  const accessory = [];
  for (const posting of [...result.sales, ...result.returns]) {
    const fact = movementByKey.get(posting.key);
    if (!fact || fact.revenue !== posting.revenue || fact.quantity !== posting.quantity
      || fact.productRef !== posting.productRef || fact.characteristicRef !== posting.characteristicRef) return null;
    const [row] = buildPayrollOneCPreview([{ ...fact, cost: fact.reportCost, grossProfit: fact.reportGrossProfit }]).rows;
    const classified = row && classifiedByKey.get(payrollOneCPreviewAggregateKey(row));
    if (!classified || classified.department !== 'Розница') return null;
    const regularAccessory = isAccessoryBonusRow(classified);
    // The approved campaign replaces accessories commission only. An item
    // classified as another paying component needs human reconciliation.
    if (!regularAccessory && classified.calculationType !== 'MANUAL_EXCLUDED') return null;
    accessory.push({ key: posting.key, employee: classified.manager, amount: regularAccessory ? posting.revenue : 0 });
  }

  return readRetailPromoSnapshot({ version: retailPromoSnapshotVersion, ...scope, result, accessory }, scope);
}
