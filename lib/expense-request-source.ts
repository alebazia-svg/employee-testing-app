import 'server-only';

import { readOneCRuntimeEnv } from '@/lib/one-c-env';
import type { ExpenseRequestInput, OneCNamedRef } from '@/lib/expense-request-completeness';

export type ExpenseRequestSourceBranch<T = unknown> = {
  source?: string;
  complete?: boolean;
  truncated?: boolean;
  missing_fields?: unknown[];
  errors?: unknown[];
  rows?: T[];
};

export type ExpenseRequestSourceRow = ExpenseRequestInput & {
  version_token?: string | null;
  organization?: OneCNamedRef | null;
  accountable_person?: OneCNamedRef | null;
  multiple_recipients?: boolean | null;
  is_accountable_issue?: boolean | null;
  number?: string | null;
  posted?: boolean | null;
  deletion_mark?: boolean | null;
  status?: (OneCNamedRef & { key?: string | null }) | null;
  cashbox?: OneCNamedRef | null;
  payment_form?: { value?: string | null; cash?: boolean; cashless?: boolean; card?: boolean } | null;
  department?: OneCNamedRef | null;
  currency?: OneCNamedRef | null;
  author?: OneCNamedRef | null;
  decided_by?: OneCNamedRef | null;
  desired_payment_date?: string | null;
  payment_date?: string | null;
  payment_breakdown?: ExpenseRequestSourceBranch<{
    line_number?: number;
    fields?: Record<string, {
      type?: string;
      filled?: boolean;
      value?: unknown;
      name?: string;
      ref?: string;
    }>;
  }> & { contract?: string };
  linked_cash_expense_orders?: ExpenseRequestSourceBranch<{
    ref?: string | null;
    number?: string | null;
    date?: string | null;
    posted?: boolean | null;
    deletion_mark?: boolean | null;
    amount?: number | null;
    request_amount?: number | null;
    request_amount_conflict?: boolean;
    executed_amount?: number | null;
    cashbox?: OneCNamedRef | null;
    source_paths?: string[];
  }> | null;
  planned_distribution?: ExpenseRequestSourceBranch | null;
};

type ExpenseRequestPage = {
  ok?: boolean;
  rows?: ExpenseRequestSourceRow[];
  pagination?: { limit?: number; offset?: number; has_more?: boolean };
  completeness?: Record<string, boolean | undefined> & { complete?: boolean };
};

export type ExpenseRequestSnapshot = {
  startedAt?: string;
  rows: ExpenseRequestSourceRow[];
  complete: boolean;
  checkedAt: string;
  pageCount: number;
  errors: string[];
};

const MAX_PERIOD_MS = 31 * 24 * 60 * 60 * 1000;
const PAGE_LIMIT = 100;
const MAX_ROWS = 10_000;
const MOSCOW_TIME_ZONE = 'Europe/Moscow';

export function expenseRequestMoscowCalendarDate(value: Date) {
  const parts = new Intl.DateTimeFormat('en-GB', {
    timeZone: MOSCOW_TIME_ZONE,
    year: 'numeric', month: '2-digit', day: '2-digit',
  }).formatToParts(value);
  const values = Object.fromEntries(parts.map((part) => [part.type, part.value]));
  return `${values.year}-${values.month}-${values.day}`;
}

/** Exclusive upper bound for reads that must include today's 1C documents. */
export function expenseRequestMoscowDayEnd(now = new Date()) {
  const start = new Date(`${expenseRequestMoscowCalendarDate(now)}T00:00:00+03:00`);
  return new Date(start.getTime() + 86400000);
}

function readPositiveInteger(value: string | undefined, fallback: number) {
  const parsed = Number(value);
  return Number.isFinite(parsed) && parsed > 0 ? Math.floor(parsed) : fallback;
}

export async function fetchExpenseRequestSnapshot(input: { from: Date; to: Date; strictRequests?: boolean; includeHistory?: boolean; historyConcurrency?: 1 | 2; signal?: AbortSignal }): Promise<ExpenseRequestSnapshot> {
  input.signal?.throwIfAborted();
  const startedAt = new Date().toISOString();
  if (!(input.from instanceof Date) || Number.isNaN(input.from.getTime()) || !(input.to instanceof Date) || Number.isNaN(input.to.getTime())) {
    throw new Error('EXPENSE_REQUEST_PERIOD_INVALID');
  }
  if (input.to <= input.from) {
    throw new Error('EXPENSE_REQUEST_PERIOD_INVALID');
  }
  // Procurement evidence must not disappear when a linked request ages past
  // the current month. Native API uses [from, to) Moscow dates, at most 31 days.
  if (input.includeHistory) {
    const dayMs = 86400000;
    const first = Date.parse(expenseRequestMoscowCalendarDate(input.from) + 'T00:00:00+03:00');
    const last = Date.parse(expenseRequestMoscowCalendarDate(input.to) + 'T00:00:00+03:00');
    if (last <= first) throw new Error('EXPENSE_REQUEST_PERIOD_INVALID');
    if (last - first > 3660 * dayMs) throw new Error('EXPENSE_REQUEST_HISTORY_SCOPE_LIMIT');
    const all: ExpenseRequestSourceRow[] = [], errors: string[] = [];
    let complete = true, pageCount = 0;
    const concurrency = input.historyConcurrency === 2 ? 2 : 1;
    windows: for (let start = first; start < last; start += concurrency * 31 * dayMs) {
      const windows = Array.from({length:concurrency},(_,index)=>start+index*31*dayMs)
        .filter(from=>from<last).map(from=>({from,end:Math.min(last,from+31*dayMs)}));
      // Independent monthly reads overlap; pages within each month stay sequential.
      // Merge in chronological order with the original completeness/row-limit rules.
      const reads = await Promise.allSettled(windows.map(window=>fetchExpenseRequestSnapshot({
        from:new Date(window.from),to:new Date(window.end),strictRequests:input.strictRequests,signal:input.signal,
      })));
      const parts = reads.map(read=>{if(read.status==='rejected')throw read.reason;return read.value;});
      for (let index=0;index<parts.length;index++) {
        const part=parts[index],end=windows[index].end;
        all.push(...part.rows); errors.push(...part.errors); pageCount += part.pageCount;
        if (!part.complete) complete = false;
        if (all.length >= MAX_ROWS && end < last) { complete = false; errors.push('SOURCE_ROW_LIMIT_REACHED'); break windows; }
      }
    }
    const unique = new Map<string, ExpenseRequestSourceRow>();
    for (const row of all) {
      const ref = String(row.ref ?? '').trim().toLowerCase();
      if (unique.has(ref)) { complete = false; errors.push('ROW_REF_DUPLICATED'); }
      else unique.set(ref, row);
    }
    return { startedAt, rows: [...unique.values()], complete, checkedAt: new Date().toISOString(), pageCount, errors: [...new Set(errors)] };
  }
  if (input.to.getTime() - input.from.getTime() > MAX_PERIOD_MS) throw new Error('EXPENSE_REQUEST_PERIOD_INVALID');
  const env = readOneCRuntimeEnv();
  if (!env.baseUrl || !env.user || !env.password) throw new Error('EXPENSE_REQUEST_SOURCE_UNCONFIGURED');
  // A page includes breakdowns and linked documents for up to 100 requests.
  // The shared five-second 1C setting is too short for this batch read.
  const timeoutMs = Math.max(readPositiveInteger(env.requestTimeoutMs, 15_000), 15_000);
  const auth = `Basic ${Buffer.from(`${env.user}:${env.password}`, 'utf8').toString('base64')}`;
  const rows: ExpenseRequestSourceRow[] = [];
  const errors: string[] = [];
  let complete = true;
  let pageCount = 0;

  for (let offset = 0; offset <= MAX_ROWS; offset += PAGE_LIMIT) {
    input.signal?.throwIfAborted();
    const query = new URLSearchParams({
      from: expenseRequestMoscowCalendarDate(input.from),
      to: expenseRequestMoscowCalendarDate(input.to),
      limit: String(PAGE_LIMIT),
      offset: String(offset),
    });
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), timeoutMs);
    let response: Response;
    let payload: ExpenseRequestPage;
    try {
      response = await fetch(`${env.baseUrl}/expense-requests?${query}`, {
        method: 'GET',
        headers: { Accept: 'application/json', Authorization: auth },
        cache: 'no-store',
        signal: controller.signal,
      });
      payload = await response.json() as ExpenseRequestPage;
    } catch (error) {
      const code = error instanceof DOMException && error.name === 'AbortError' ? 'SOURCE_TIMEOUT' : 'SOURCE_REQUEST_FAILED';
      throw new Error(code);
    } finally {
      clearTimeout(timeout);
    }
    if (!response.ok || payload.ok === false) throw new Error(`EXPENSE_REQUEST_SOURCE_HTTP_${response.status}`);
    if (input.strictRequests && (payload.ok !== true || payload.completeness?.requests !== true || !Array.isArray(payload.rows))) {
      throw new Error('EXPENSE_REQUEST_SOURCE_INCOMPLETE');
    }
    if (input.strictRequests && (payload.pagination?.offset !== offset || payload.pagination?.limit !== PAGE_LIMIT
      || typeof payload.pagination?.has_more !== 'boolean'
      || (payload.rows!.length < PAGE_LIMIT && payload.pagination.has_more))) throw new Error('EXPENSE_REQUEST_PAGINATION_INVALID');
    const pageRows = Array.isArray(payload.rows) ? payload.rows : [];
    rows.push(...pageRows);
    pageCount += 1;
    if (!input.strictRequests && payload.completeness?.complete === false) complete = false;
    if (pageRows.length < PAGE_LIMIT) break;
    if (rows.length >= MAX_ROWS) {
      complete = false;
      errors.push('SOURCE_ROW_LIMIT_REACHED');
      break;
    }
  }

  const uniqueRows = new Map<string, ExpenseRequestSourceRow>();
  for (const row of rows) {
    const ref = String(row.ref ?? '').trim();
    if (!ref) {
      complete = false;
      errors.push('ROW_REF_MISSING');
      continue;
    }
    if (uniqueRows.has(ref)) {
      complete = false;
      errors.push('ROW_REF_DUPLICATED');
      continue;
    }
    uniqueRows.set(ref, row);
  }

  return { startedAt, rows: [...uniqueRows.values()], complete, checkedAt: new Date().toISOString(), pageCount, errors: [...new Set(errors)] };
}
