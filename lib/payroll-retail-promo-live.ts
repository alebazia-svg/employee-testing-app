import 'server-only';
import { moscowDateKey, parseOneCDateTime } from './one-c-date';
import { getPayrollSalesFacts } from './one-c';
import { retailPromo } from './payroll-retail-promo';
import { readRetailPromoPostingResult } from './payroll-retail-promo-automation';
import { readRetailPromoLiveCheckpoint, saveRetailPromoLiveCheckpoint } from './payroll-retail-promo-live-store';
import type { RetailPromoLivePosting, RetailPromoLiveSalesPosting } from './payroll-retail-promo-live-view';

const names = Object.values(retailPromo.employees);
type LiveRows = Record<string, RetailPromoLiveSalesPosting[]>;
type LiveEvidence = { employees: LiveRows; receiptPreview: Record<string, RetailPromoLivePosting[]>; salesByEmployee: Record<string, { key: string; postedDay: string }[]> };
type CheckedLiveRows = LiveEvidence & { checkedAt: string; sourceCheckedAt: Date };
let recent: { day: string; at: number; result: Promise<CheckedLiveRows | null> } | undefined;
let lastChecked: CheckedLiveRows | undefined;
let checkpoint: { source: CheckedLiveRows; saved: Promise<void> } | undefined;
// Leave time to return the checkpoint within the employee client's 18-second request budget.
const liveRefreshWaitMs = 12_000;

async function readPostedRetailPromo(day: string): Promise<LiveEvidence | null> {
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
  const sales: LiveEvidence['salesByEmployee'] = Object.fromEntries(names.map(name => [name, []]));
  for (const row of [...proven.result.sales, ...proven.result.returns]) {
    const postedDay = dates.get(row.key);
    const originalPostedDay = row.originalSaleKey ? dates.get(row.originalSaleKey) : undefined;
    if (!postedDay || (row.originalSaleKey && (!originalPostedDay || originalPostedDay > postedDay))) return null;
    if (!row.originalSaleKey) {
      const reportKeys = proven.saleLinesByReportLine.get(row.key);
      const saleKeys = reportKeys ? reportKeys.map(key => `check:${key}`) : [`posting:${row.key}`];
      for (const key of saleKeys) sales[row.employee].push({ key, postedDay });
    }
    result[row.employee].push({ product: row.product, quantity: row.quantity, revenue: row.revenue, document: row.document, postedDay, ...(originalPostedDay ? { originalPostedDay } : {}) });
  }
  const receiptPreview: LiveEvidence['receiptPreview'] = Object.fromEntries(names.map(name => [name, []]));
  for (const { employee, key, ...row } of proven.receiptPreview) {
    receiptPreview[employee].push(row);
    sales[employee].push({ key, postedDay: row.postedDay });
  }
  return { employees: result, receiptPreview, salesByEmployee: sales };
}

export function readCheckedLiveRetailPromo(now = new Date()) {
  const day = moscowDateKey(now);
  if (day < retailPromo.from || !day.startsWith(retailPromo.from.slice(0, 7) + '-')) return Promise.resolve(null);
  if (recent?.day === day && now.getTime() - recent.at < 25_000) return recent.result;
  const result = readPostedRetailPromo(day).then(evidence => {
    if (!evidence) return null;
    const value = { ...evidence, checkedAt: new Date().toISOString(), sourceCheckedAt: now };
    if (!lastChecked || lastChecked.sourceCheckedAt < now) lastChecked = value;
    return value;
  }).catch(() => null);
  recent = { day, at: now.getTime(), result };
  return result;
}

export async function readLiveRetailPromo(now = new Date()) {
  return (await readCheckedLiveRetailPromo(now))?.employees ?? null;
}

export async function readEmployeeLiveRetailPromo({ now = new Date(), persist = true }: { now?: Date; persist?: boolean } = {}) {
  const day = moscowDateKey(now);
  if (day < retailPromo.from || !day.startsWith(retailPromo.from.slice(0, 7) + '-')) return null;
  // A slow check can finish after the employee already received the checkpoint.
  // Give the next poll a chance to see that successful result and its unread sales.
  const recentlyChecked = lastChecked && moscowDateKey(lastChecked.sourceCheckedAt) === day
    && now.getTime() - Date.parse(lastChecked.checkedAt) < 25_000;
  const source = recentlyChecked ? Promise.resolve(lastChecked!) : readCheckedLiveRetailPromo(now);
  const refresh = source.then(async current => {
    if (!current) return null;
    if (persist) {
      if (checkpoint?.source !== current) {
        const saved = saveRetailPromoLiveCheckpoint(current, current.sourceCheckedAt).catch(() => {
          console.error('Failed to store verified employee campaign bonus');
        });
        checkpoint = { source: current, saved };
      }
      await checkpoint.saved;
    }
    return { ...current, sourceFallback: false };
  });
  let deadline: ReturnType<typeof setTimeout> | undefined;
  const wait = new Promise<null>(resolve => { deadline = setTimeout(() => resolve(null), liveRefreshWaitMs); });
  try {
    const current = await Promise.race([refresh, wait]);
    if (current) return current;
    const stored = await readRetailPromoLiveCheckpoint(new Date()).catch(() => null);
    const fallback = stored && (!lastChecked || stored.sourceCheckedAt > lastChecked.sourceCheckedAt) ? stored : lastChecked;
    return fallback ? { employees: fallback.employees, receiptPreview: fallback.receiptPreview, checkedAt: fallback.checkedAt, salesByEmployee: undefined, sourceFallback: true } : await refresh;
  } finally {
    clearTimeout(deadline);
  }
}
