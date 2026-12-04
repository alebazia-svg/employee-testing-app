import 'server-only';
import { moscowDateKey, parseOneCDateTime } from './one-c-date';
import { getPayrollSalesFacts } from './one-c';
import { retailPromo } from './payroll-retail-promo';
import { readRetailPromoPostingResult } from './payroll-retail-promo-automation';
import type { RetailPromoLiveSalesPosting } from './payroll-retail-promo-live-view';

const names = Object.values(retailPromo.employees);
type LiveRows = Record<string, RetailPromoLiveSalesPosting[]>;
let recent: { day: string; at: number; result: Promise<LiveRows | null> } | undefined;

export function isRetailPromoParticipant(name: string) {
  return names.includes(name);
}

async function readPostedRetailPromo(day: string): Promise<LiveRows | null> {
  const start = retailPromo.from.slice(0, 7) + '-01';
  const source = await getPayrollSalesFacts({ dateFrom: start, dateTo: day, pageSize: 1000, maxPages: 20 });
  // Full pagination is required. periodComplete refers to the later cost close.
  if (!source.ok) return null;
  const proven = await readRetailPromoPostingResult(source.rows, start, day, true);
  if (!proven) return null;
  const dates = new Map(source.rows.map(row => {
    const timestamp = parseOneCDateTime(row.period);
    return [`${row.recorderRef}:${row.lineNumber}`, timestamp ? moscowDateKey(timestamp) : ''];
  }));
  const result: LiveRows = Object.fromEntries(names.map(name => [name, []]));
  for (const row of [...proven.sales, ...proven.returns]) {
    const postedDay = dates.get(row.key);
    const originalPostedDay = row.originalSaleKey ? dates.get(row.originalSaleKey) : undefined;
    if (!postedDay || (row.originalSaleKey && (!originalPostedDay || originalPostedDay > postedDay))) return null;
    result[row.employee].push({ product: row.product, quantity: row.quantity, revenue: row.revenue, document: row.document, postedDay, ...(originalPostedDay ? { originalPostedDay } : {}) });
  }
  return result;
}

export function readLiveRetailPromo(now = new Date()) {
  const day = moscowDateKey(now);
  if (day < retailPromo.from || !day.startsWith(retailPromo.from.slice(0, 7) + '-')) return Promise.resolve(null);
  if (recent?.day === day && now.getTime() - recent.at < 25_000) return recent.result;
  const result = readPostedRetailPromo(day).catch(() => null);
  recent = { day, at: now.getTime(), result };
  return result;
}
