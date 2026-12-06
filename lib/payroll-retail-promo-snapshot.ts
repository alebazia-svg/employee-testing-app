import { retailPromo, type VerifiedRetailPromoPayroll } from './payroll-retail-promo';
import { isRetailPromoProduct, retailPromoUnitBonus } from './payroll-retail-promo-breakdown';

export const retailPromoPeriod = retailPromo.from.slice(0, 7);
export const legacyRetailPromoSnapshotKind = 'RETAIL_PROMO';
export const retailPromoSnapshotKind = 'RETAIL_PROMO_V2';
export const retailPromoSnapshotVersion = 1;

type Result = VerifiedRetailPromoPayroll['result'];
type Accessory = { employee: string; amount: number };
export type RetailPromoSnapshot = {
  version: 1;
  periodKey: string;
  verifiedThrough: string;
  salesFingerprint: string;
  rulesFingerprint: string;
  result: Result;
  accessory: { key: string; employee: string; amount: number }[];
};
export type RetailPromoSnapshotScope = Pick<RetailPromoSnapshot, 'periodKey' | 'verifiedThrough' | 'salesFingerprint' | 'rulesFingerprint'>;

const hash = /^[a-f0-9]{64}$/;
const employees = new Set(Object.values(retailPromo.employees));
const validDate = (day: unknown): day is string => {
  if (typeof day !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(day)) return false;
  const time = new Date(day + 'T12:00:00Z');
  return Number.isFinite(time.getTime()) && time.toISOString().slice(0, 10) === day;
};

export function readRetailPromoSnapshot(value: unknown, scope: RetailPromoSnapshotScope): RetailPromoSnapshot | null {
  if (!value || typeof value !== 'object' || Array.isArray(value) || scope.periodKey !== retailPromoPeriod
    || !validDate(scope.verifiedThrough) || !scope.verifiedThrough.startsWith(scope.periodKey + '-')
    || scope.verifiedThrough < retailPromo.from || !hash.test(scope.salesFingerprint) || !hash.test(scope.rulesFingerprint)) return null;

  const snapshot = value as Partial<RetailPromoSnapshot>;
  if (snapshot.version !== retailPromoSnapshotVersion || snapshot.periodKey !== scope.periodKey
    || snapshot.verifiedThrough !== scope.verifiedThrough || snapshot.salesFingerprint !== scope.salesFingerprint
    || snapshot.rulesFingerprint !== scope.rulesFingerprint
    || !snapshot.result || !Array.isArray(snapshot.result.sales) || !Array.isArray(snapshot.result.returns)
    || !Array.isArray(snapshot.result.issues) || snapshot.result.issues.length || !Array.isArray(snapshot.accessory)) return null;

  const keys = new Set<string>();
  const originals = new Map<string, Result['sales'][number]>();
  const returned = new Map<string, number>();
  const validPosting = (posting: Result['sales'][number]) => posting && typeof posting.key === 'string' && posting.key.length > 0
    && !keys.has(posting.key) && typeof posting.document === 'string' && posting.document.length > 0
    && employees.has(posting.employee) && validDate(posting.date) && posting.date <= scope.verifiedThrough
    && isRetailPromoProduct(posting.product) && typeof posting.productRef === 'string' && posting.productRef
    && (posting.product !== 'samsung60' || posting.productRef === retailPromo.samsungRef)
    && typeof posting.characteristicRef === 'string' && Number.isSafeInteger(posting.quantity)
    && Number.isFinite(posting.revenue) && posting.bonus === posting.quantity * retailPromoUnitBonus[posting.product];

  for (const posting of snapshot.result.sales) {
    if (!validPosting(posting) || posting.date < retailPromo.from || posting.date > retailPromo.through
      || posting.quantity <= 0 || posting.revenue <= 0 || posting.originalSaleKey !== undefined) return null;
    keys.add(posting.key);
    originals.set(posting.key, posting);
  }
  for (const posting of snapshot.result.returns) {
    if (!validPosting(posting) || !posting.originalSaleKey || posting.quantity >= 0 || posting.revenue > 0) return null;
    const original = originals.get(posting.originalSaleKey);
    const units = (returned.get(posting.originalSaleKey) ?? 0) - posting.quantity;
    if (!original || original.date > posting.date || original.employee !== posting.employee
      || original.product !== posting.product || original.productRef !== posting.productRef
      || original.characteristicRef !== posting.characteristicRef || units > original.quantity) return null;
    keys.add(posting.key);
    returned.set(posting.originalSaleKey, units);
  }

  const accessory = new Map<string, Accessory>();
  const postings = new Map([...snapshot.result.sales, ...snapshot.result.returns].map(posting => [posting.key, posting]));
  for (const item of snapshot.accessory) {
    if (!item || !keys.has(item.key) || accessory.has(item.key) || typeof item.employee !== 'string' || !Number.isFinite(item.amount)) return null;
    const posting = postings.get(item.key)!;
    if (item.amount !== 0 && (!item.employee || (!posting.originalSaleKey && item.employee !== posting.employee)
      || Math.sign(item.amount) !== Math.sign(posting.revenue) || Math.abs(item.amount) > Math.abs(posting.revenue))) return null;
    accessory.set(item.key, item);
  }
  return accessory.size === keys.size ? snapshot as RetailPromoSnapshot : null;
}

export function promoPayrollFromSnapshot(snapshot: RetailPromoSnapshot): VerifiedRetailPromoPayroll {
  return { result: snapshot.result, accessoryBaseByPosting: new Map(snapshot.accessory.map(line => [line.key, line])) };
}
