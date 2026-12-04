import type { RetailPromoProduct } from './payroll-retail-promo';
import { buildRetailPromoBreakdown, retailPromoBreakdownAmount, retailPromoUnitBonus, type RetailPromoBreakdown } from './payroll-retail-promo-breakdown';

export type RetailPromoLivePosting = {
  product: RetailPromoProduct;
  quantity: number;
  postedDay: string;
  originalPostedDay?: string;
};

type RetailPromoSalesLine = Pick<RetailPromoLivePosting, 'product' | 'quantity'> & { revenue: number };
export type RetailPromoLiveSalesPosting = RetailPromoLivePosting & { revenue: number; document: string };

export function retailPromoSalesSummary(
  booked: readonly RetailPromoSalesLine[],
  live: readonly RetailPromoLiveSalesPosting[],
  bookedThrough = '',
) {
  const totals = { supglass: 0, samsung60: 0, units: 0, revenue: 0 };
  for (const row of [...booked, ...live.filter(row => row.postedDay > bookedThrough)]) {
    // The sales figures are gross. Returns still reduce the separate bonus.
    if (row.quantity <= 0) continue;
    totals[row.product] += row.quantity;
    totals.units += row.quantity;
    totals.revenue += row.revenue;
  }
  return totals;
}

export function pendingRetailPromo(postings: readonly RetailPromoLivePosting[], includedThrough = '') {
  const pending = postings.filter(row => row.postedDay > includedThrough);
  const relevant = pending.filter(row => !row.originalPostedDay || row.originalPostedDay > includedThrough);
  const lines = buildRetailPromoBreakdown(relevant.map(row => ({ ...row, employee: '' })), '');
  const earlierReturnAmount = pending.filter(row => row.originalPostedDay && row.originalPostedDay <= includedThrough)
    .reduce((sum, row) => sum + row.quantity * retailPromoUnitBonus[row.product], 0);
  return { lines, earlierReturnAmount, amount: retailPromoBreakdownAmount(lines) + earlierReturnAmount };
}

export type PendingRetailPromo = ReturnType<typeof pendingRetailPromo>;

export function hasPendingRetailPromo(pending?: PendingRetailPromo): pending is PendingRetailPromo {
  return Boolean(pending && (pending.lines.length || pending.earlierReturnAmount !== 0));
}


/** The employee's campaign card combines the covered and new portions for
 * display only. The monthly salary still uses its own confirmed snapshot. */
export function employeeRetailPromoTotal(
  booked: { amount: number; details?: RetailPromoBreakdown; through: string } | undefined,
  postings: readonly RetailPromoLivePosting[],
) {
  const pending = pendingRetailPromo(postings, booked?.through);
  if (!booked && !hasPendingRetailPromo(pending)) return undefined;
  const amount = (booked?.amount ?? 0) + pending.amount;
  if (!booked?.details) return { amount, details: pending.lines };

  const covered = booked.details.flatMap(line => [
    { employee: '', product: line.product, quantity: line.sold },
    { employee: '', product: line.product, quantity: -line.returned },
  ]);
  const newMovements = postings.filter(row => row.postedDay > booked.through).map(row => ({ ...row, employee: '' }));
  const details = buildRetailPromoBreakdown([...covered, ...newMovements], '');
  return { amount, details: retailPromoBreakdownAmount(details) === amount ? details : pending.lines };
}
