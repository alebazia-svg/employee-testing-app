import 'server-only';
import { readOneCRuntimeEnv } from './one-c-env';
import { moscowDateKey, parseOneCDateTime } from './one-c-date';
import { retailPromoProduct, type RetailPromoProduct } from './payroll-retail-promo';

export type PromoReceiptItem = { lineNumber: number; productRef: string; product: RetailPromoProduct; quantity: number };
export type PromoReceipt = {
  ref: string; type: 'sale_check' | 'return_check'; shiftRef: string; day: string; cashierRef: string;
  cashRegisterRef: string; organizationRef: string; originalRef?: string; items: PromoReceiptItem[];
};

const obj = (value: unknown): Record<string, unknown> | null =>
  value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : null;
const ref = (value: unknown) => typeof obj(value)?.ref === 'string' ? String(obj(value)?.ref) : '';
const nextDay = (day: string, days: number) => new Date(Date.parse(day + 'T12:00:00Z') + days * 86400000).toISOString().slice(0, 10);

export async function readCompletePromoReceipts(from: string, toExclusive: string): Promise<PromoReceipt[] | null> {
  const config = readOneCRuntimeEnv();
  if (!config.baseUrl || !config.user || !config.password) return null;
  const auth = Buffer.from(`${config.user}:${config.password}`).toString('base64');
  const output: PromoReceipt[] = [];
  const seen = new Set<string>();
  const limit = 500;
  try {
    for (let first = from; first < toExclusive; first = nextDay(first, 7)) {
      const last = nextDay(first, 7) < toExclusive ? nextDay(first, 7) : toExclusive;
      let complete = false;
      for (let offset = 0; offset <= 5000; offset += limit) {
        const query = new URLSearchParams({ from: first, to: last, limit: String(limit), offset: String(offset) });
        const response = await fetch(`${config.baseUrl}/kkm-checks?${query}`, {
          headers: { Authorization: `Basic ${auth}`, Accept: 'application/json' }, cache: 'no-store',
          signal: AbortSignal.timeout(20_000),
        });
        if (!response.ok) return null;
        const data = obj(await response.json());
        const scope = obj(data?.period);
        const page = obj(data?.pagination);
        const checks = data?.checks;
        if (data?.ok !== true || data.mode !== 'read-only' || scope?.from !== first || scope.to !== last
          || scope.boundary !== '[from,to)' || page?.limit !== limit || page.offset !== offset
          || typeof page.has_more !== 'boolean' || !Array.isArray(checks) || data.count !== checks.length
          || (Array.isArray(data.warnings) && data.warnings.length)) return null;

        for (const raw of checks) {
          const check = obj(raw);
          const key = check?.sourceRef;
          const date = parseOneCDateTime(check?.date);
          if (typeof key !== 'string' || !key || seen.has(key) || !date || !Array.isArray(check?.items)) return null;
          seen.add(key);
          const day = moscowDateKey(date);
          if (day < first || day >= last) return null;
          if (check.sourceDocumentType === 'credit_realization') continue; // the sales register already supplies the realization
          const items: PromoReceiptItem[] = [];
          const itemKeys = new Set<number>();
          for (const entry of check.items) {
            const item = obj(entry), product = obj(item?.product);
            const productRef = ref(product), productName = typeof product?.name === 'string' ? product.name : '';
            const promoProduct = retailPromoProduct({ productRef, productName });
            if (!promoProduct) continue;
            const quantity = item?.quantity, lineNumber = Number(item?.lineNumber);
            if (!productRef || typeof quantity !== 'number' || !Number.isSafeInteger(quantity) || quantity <= 0
              || !Number.isSafeInteger(lineNumber) || lineNumber <= 0 || itemKeys.has(lineNumber)) return null;
            itemKeys.add(lineNumber);
            items.push({ lineNumber, productRef, product: promoProduct, quantity });
          }
          if (!items.length) continue;
          const type = check.sourceDocumentType === 'sale_check' && check.operationType === 'sale' ? 'sale_check'
            : check.sourceDocumentType === 'refund_check' && check.operationType === 'refund' ? 'return_check' : null;
          const shiftRef = ref(check.cashShift), cashierRef = ref(check.cashier);
          const originalRef = ref(obj(check.links)?.originalCheck);
          if (!type || !shiftRef || !cashierRef || (type === 'return_check' && !originalRef)) return null;
          output.push({ ref: key, type, shiftRef, day, cashierRef, cashRegisterRef: ref(check.cashRegister), organizationRef: ref(check.organization), items, ...(originalRef ? { originalRef } : {}) });
        }
        if (!page.has_more) {
          if (page.total !== offset + checks.length) return null;
          complete = true;
          break;
        }
        if (checks.length !== limit) return null;
      }
      if (!complete) return null;
    }
    return output;
  } catch {
    return null;
  }
}
