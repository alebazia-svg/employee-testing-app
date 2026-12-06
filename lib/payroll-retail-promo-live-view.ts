import type { RetailPromoProduct } from './payroll-retail-promo';
import { buildRetailPromoBreakdown, retailPromoBreakdownAmount, retailPromoUnitBonus, type RetailPromoBreakdown } from './payroll-retail-promo-breakdown';

export type RetailPromoLivePosting = {
  product: RetailPromoProduct;
  quantity: number;
  postedDay: string;
  originalPostedDay?: string;
};

export type EmployeeRetailPromoSale = { key: string; postedDay: string };
export type EmployeeRetailPromoLive = {
  postings: RetailPromoLivePosting[];
  receiptPreview?: RetailPromoLivePosting[];
  sales: EmployeeRetailPromoSale[];
  checkedAt: string;
  sourceFallback?: boolean;
};

export function unseenEmployeeRetailPromoSales(sales: readonly EmployeeRetailPromoSale[], seen: ReadonlySet<string>) {
  return sales.filter(({ key }) => !seen.has(key));
}

type RetailPromoSalesLine = Pick<RetailPromoLivePosting, 'product' | 'quantity'> & { revenue: number };
export type RetailPromoLiveSalesPosting = RetailPromoLivePosting & { revenue: number; document: string };

export type AdminRetailPromoLive = {
  employees: Record<string, RetailPromoLiveSalesPosting[]>;
  receiptPreview: Record<string, RetailPromoLivePosting[]>;
  checkedAt: string;
  salesThrough: string;
  includedThrough?: string;
};

export function retailPromoSalesSummary(
  booked: readonly RetailPromoSalesLine[],
  live: readonly RetailPromoLiveSalesPosting[],
  bookedThrough = '',
) {
  const totals = { supglass: 0, supglassLens: 0, samsung60: 0, units: 0, revenue: 0 };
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


export type BookedRetailPromo = { amount: number; details?: RetailPromoBreakdown; through?: string };

/** Use the verified salary cutoff to combine booked and newer campaign movements once. */
export function employeeRetailPromoTotal(booked: BookedRetailPromo | undefined, postings: readonly RetailPromoLivePosting[]) {
  const pending = pendingRetailPromo(postings, booked?.through);
  const bookedSales = booked && (booked.amount !== 0 || !!booked.details?.length || !booked.through);
  if (!bookedSales && !hasPendingRetailPromo(pending)) return undefined;

  const amount = (booked?.amount ?? 0) + pending.amount;
  if (booked?.amount && !booked.details) return { amount };
  const covered = (booked?.details ?? []).flatMap(line => [
    { employee: '', product: line.product, quantity: line.sold },
    { employee: '', product: line.product, quantity: -line.returned },
  ]);
  const newMovements = postings.filter(row => row.postedDay > (booked?.through ?? '')).map(row => ({ ...row, employee: '' }));
  const details = buildRetailPromoBreakdown([...covered, ...newMovements], '');
  return retailPromoBreakdownAmount(details) === amount && details.every(line => line.returned <= line.sold)
    ? { amount, details } : { amount };
}
