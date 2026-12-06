import type { OneCPayrollSalesFact, OneCSalesRealizationLinks } from './one-c';
import type { BonusManagerSummary } from './payroll-calculation-engine';
import { getRetailAccessoryTier, payrollMoney } from './payroll-compensation';
import { retailPromoUnitBonus, type RetailPromoProduct } from './payroll-retail-promo-breakdown';
import { retailPromoPeriodDates } from './payroll-retail-promo-period';

export const retailPromo = {
  ...retailPromoPeriodDates,
  warehouseRef: '8b7cfa72-b0f9-11e8-99d0-0025901e48ee',
  samsungRef: '9b0ee4b9-a6a9-11f1-b4fd-002590803daf',
  employees: {
    '0ae3c1ae-6d4e-11f1-81d1-002590803daf': 'Костеренко Магомед',
    '4eb241ae-201d-11ef-ac00-002590803daf': 'Чеченова Милана',
    '39843208-9849-11ef-b77d-002590803daf': 'Абшаева Зухра',
  } as Readonly<Record<string, string>>,
} as const;

type Fact = Pick<OneCPayrollSalesFact, 'period' | 'recorderRef' | 'recorderType' | 'recorderName'
  | 'lineNumber' | 'managerRef' | 'warehouseRef' | 'productRef' | 'productName'
  | 'characteristicRef' | 'quantity' | 'revenue'>;
export type { RetailPromoProduct } from './payroll-retail-promo-breakdown';
type Product = RetailPromoProduct;
type Posting = {
  key: string;
  date: string;
  document: string;
  employee: string;
  product: Product;
  productRef: string;
  characteristicRef: string;
  quantity: number;
  revenue: number;
  bonus: number;
  originalSaleKey?: string;
};
type Issue = { key: string; reason: 'invalid-sale' | 'unverified-report-sale-date' | 'unlinked-return' | 'invalid-return' };

const moscowDate = new Intl.DateTimeFormat('sv-SE', { timeZone: 'Europe/Moscow' });
const retailReportTypes = new Set(['Отчет о розничных продажах', 'Отчёт о розничных продажах']);
const eligibleSales = new Set(['Реализация товаров и услуг', ...retailReportTypes]);

export function retailPromoProduct(fact: { productRef: string; productName: string }): Product | null {
  if (fact.productRef === retailPromo.samsungRef) return 'samsung60';
  const name = fact.productName.trim();
  // 1C may join the brand directly to the preceding model number, as in 7Supglass.
  if (!/(?<!\p{L})supglass(?![\p{L}\p{N}])/iu.test(name)) return null;
  if (/^(?:защитное\s+стекло|защитные\s+ст[её]кла|стекло\s+защитное)(?=\s|$)/iu.test(name)) return 'supglass';
  if (/^защитн(?:ые линзы|ая линза)(?=\s|$)/iu.test(name)) return 'supglassLens';
  return null;
}

function rate(product: Product) {
  return retailPromoUnitBonus[product];
}

const exactRealizationPath = 'Документ.ВозвратТоваровОтКлиента.ДокументРеализации';
type RealizationEvidence = {
  realization: Pick<NonNullable<OneCSalesRealizationLinks['realization']>, 'ref' | 'posted' | 'deletionMark'> | null;
  returns: { direct: ReadonlyArray<Pick<OneCSalesRealizationLinks['returns']['direct'][number],
    'ref' | 'documentType' | 'posted' | 'matchType' | 'sourcePaths'>> };
};

/** A header-level 1C link is sufficient only for a single return item with
 * one exact original product/characteristic line. Multi-item documents need
 * line-level evidence. Call with complete, ungrouped facts for both documents.
 */
export function linkRetailPromoRealizationReturns(
  facts: readonly Fact[],
  evidence: readonly RealizationEvidence[],
): ReadonlyMap<string, string> {
  const originalsByReturn = new Map<string, Set<string>>();
  for (const { realization, returns } of evidence) {
    if (!realization?.ref || realization.posted !== true || realization.deletionMark !== false) continue;
    for (const link of returns.direct) {
      if (!link.ref || link.posted !== true || link.matchType !== 'direct'
        || link.documentType !== 'Документ.ВозвратТоваровОтКлиента'
        || !link.sourcePaths.includes(exactRealizationPath)) continue;
      const originals = originalsByReturn.get(link.ref) ?? new Set<string>();
      originals.add(realization.ref);
      originalsByReturn.set(link.ref, originals);
    }
  }

  const nonzeroByDocument = new Map<string, Fact[]>();
  for (const fact of facts) {
    if (fact.quantity === 0 && fact.revenue === 0) continue;
    const document = nonzeroByDocument.get(fact.recorderRef) ?? [];
    document.push(fact);
    nonzeroByDocument.set(fact.recorderRef, document);
  }

  const result = new Map<string, string>();
  for (const [returnRef, originals] of originalsByReturn) {
    if (originals.size !== 1) continue;
    const returnRows = nonzeroByDocument.get(returnRef);
    if (returnRows?.length !== 1) continue;
    const [row] = returnRows;
    if (row.recorderType !== 'Возврат товаров от клиента' || !(row.quantity < 0)
      || !row.productRef || !row.lineNumber) continue;

    const [originalRef] = originals;
    const matchingRows = (nonzeroByDocument.get(originalRef) ?? []).filter(original =>
      original.recorderType === 'Реализация товаров и услуг'
      && original.productRef === row.productRef
      && original.characteristicRef === row.characteristicRef
      && original.quantity > 0,
    );
    if (matchingRows.length !== 1 || !matchingRows[0].lineNumber) continue;
    result.set(`${returnRef}:${row.lineNumber}`, `${originalRef}:${matchingRows[0].lineNumber}`);
  }
  return result;
}

/**
 * Build from complete register facts, before grouping by employee and product.
 * Return links must come from explicit original sale line evidence, never from
 * similarity or a document-level candidate. Unresolved cases need review.
 */
export function calculateRetailPromo(
  facts: readonly Fact[],
  verifiedThrough: string,
  originalSaleByReturn: ReadonlyMap<string, string> = new Map(),
  // Supply a date only after all receipts contributing units to this report row
  // have been matched and their original sales share the same Moscow date.
  saleDayByReportLine: ReadonlyMap<string, string> = new Map(),
) {
  const sales = new Map<string, Posting>();
  const issues: Issue[] = [];
  const returns: { key: string; date: string; fact: Fact; product: Product }[] = [];
  const keys = new Set<string>();
  for (const fact of facts) {
    const isReturn = fact.quantity < 0 || fact.revenue < 0 || fact.recorderType === 'Возврат товаров от клиента';
    const verifiedReturn = isReturn && originalSaleByReturn.has(`${fact.recorderRef}:${fact.lineNumber}`);
    if (fact.warehouseRef !== retailPromo.warehouseRef && !verifiedReturn) continue;
    const product = retailPromoProduct(fact);
    if (!product || (fact.quantity === 0 && fact.revenue === 0)) continue;

    const timestamp = Date.parse(fact.period);
    if (!Number.isFinite(timestamp) || !/(?:Z|[+-]\d\d:\d\d)$/.test(fact.period)
      || !fact.recorderRef || !fact.productRef || !Number.isSafeInteger(fact.lineNumber)
      || fact.lineNumber === null || fact.lineNumber < 1) {
      throw new Error('У строки акции нет достоверной даты или идентификатора.');
    }

    const date = moscowDate.format(timestamp);
    if (date < retailPromo.from || date > verifiedThrough) continue;
    const key = `${fact.recorderRef}:${fact.lineNumber}`;
    if (keys.has(key)) throw new Error('Повтор строки 1С в расчёте акции.');
    keys.add(key);

    if (isReturn) {
      returns.push({ key, date, fact, product });
      continue;
    }

    const employee = retailPromo.employees[fact.managerRef];
    if (!employee) continue;
    const saleDate = retailReportTypes.has(fact.recorderType) ? saleDayByReportLine.get(key) : date;
    const parsedSaleDay = saleDate && /^\d{4}-\d{2}-\d{2}$/.test(saleDate)
      ? new Date(saleDate + 'T12:00:00Z') : null;
    if (!saleDate || !parsedSaleDay || !Number.isFinite(parsedSaleDay.getTime())
      || parsedSaleDay.toISOString().slice(0, 10) !== saleDate || saleDate > date) {
      issues.push({ key, reason: 'unverified-report-sale-date' });
      continue;
    }
    if (saleDate < retailPromo.from || saleDate > retailPromo.through) continue;
    if (!eligibleSales.has(fact.recorderType) || !Number.isSafeInteger(fact.quantity)
      || fact.quantity <= 0 || !Number.isFinite(fact.revenue) || fact.revenue <= 0) {
      issues.push({ key, reason: 'invalid-sale' });
      continue;
    }
    sales.set(key, {
      key, date: saleDate, document: fact.recorderName, employee, product,
      productRef: fact.productRef, characteristicRef: fact.characteristicRef,
      quantity: fact.quantity, revenue: fact.revenue, bonus: fact.quantity * rate(product),
    });
  }

  const postedReturns: Posting[] = [];
  const returnedUnits = new Map<string, number>();
  for (const { key, date, fact, product } of returns.sort((a, b) => a.date.localeCompare(b.date) || a.key.localeCompare(b.key))) {
    const originalSaleKey = originalSaleByReturn.get(key);
    if (!originalSaleKey) {
      issues.push({ key, reason: 'unlinked-return' });
      continue;
    }
    const sale = sales.get(originalSaleKey);
    // A verified return may refer to a sale outside the campaign.
    if (!sale) continue;
    const units = -fact.quantity;
    const alreadyReturned = returnedUnits.get(sale.key) ?? 0;
    if (date < sale.date || product !== sale.product || fact.productRef !== sale.productRef
      || fact.characteristicRef !== sale.characteristicRef || !Number.isSafeInteger(units)
      || units <= 0 || alreadyReturned + units > sale.quantity
      || !Number.isFinite(fact.revenue) || fact.revenue > 0) {
      issues.push({ key, reason: 'invalid-return' });
      continue;
    }
    returnedUnits.set(sale.key, alreadyReturned + units);
    postedReturns.push({
      ...sale, key, date, document: fact.recorderName, originalSaleKey,
      quantity: -units, revenue: fact.revenue, bonus: -units * rate(product),
    });
  }

  return { sales: [...sales.values()], returns: postedReturns, issues };
}

export type VerifiedRetailPromoPayroll = {
  result: ReturnType<typeof calculateRetailPromo>;
  /** Per-document-line portion already counted in the regular accessory base.
   * Store zero explicitly when the existing classifier didn't count the line.
   */
  accessoryBaseByPosting: ReadonlyMap<string, { employee: string; amount: number }>;
};

/** Apply once, after alias merging and ordinary accessory classification. */
export function applyVerifiedRetailPromoPayroll(
  periodKey: string,
  summaries: BonusManagerSummary[],
  evidence?: VerifiedRetailPromoPayroll,
): BonusManagerSummary[] {
  if (!evidence) return summaries;
  if (periodKey !== retailPromo.from.slice(0, 7) || evidence.result.issues.length) {
    throw new Error('Данные акции не готовы для начисления в этом периоде.');
  }

  const eligibleNames = new Set(Object.values(retailPromo.employees));
  const totals = new Map<string, { bonus: number; accessoryBase: number }>();
  const totalFor = (employee: string) => {
    const total = totals.get(employee);
    if (total) return total;
    const empty = { bonus: 0, accessoryBase: 0 };
    totals.set(employee, empty);
    return empty;
  };
  const keys = new Set<string>();
  for (const posting of [...evidence.result.sales, ...evidence.result.returns]) {
    const accessory = evidence.accessoryBaseByPosting.get(posting.key);
    if (keys.has(posting.key) || !eligibleNames.has(posting.employee)
      || !posting.date.startsWith(periodKey + '-') || !accessory || !Number.isFinite(accessory.amount)
      || (accessory.amount !== 0 && (!accessory.employee
        || (!posting.originalSaleKey && accessory.employee !== posting.employee)
        || Math.sign(accessory.amount) !== Math.sign(posting.revenue)
        || Math.abs(accessory.amount) > Math.abs(posting.revenue)))) {
      throw new Error('Не удалось сверить строку акции с базой процента за аксессуары.');
    }
    keys.add(posting.key);
    totalFor(posting.employee).bonus += posting.bonus;
    // A refund can be booked to a different employee than the original sale.
    // Neutralize the ordinary percentage on the actual classifier's row.
    if (accessory.amount !== 0) totalFor(accessory.employee).accessoryBase += accessory.amount;
  }

  for (const [employee] of totals) {
    const matching = summaries.filter(row => row.manager === employee && row.department === 'Розница');
    if (matching.length !== 1) throw new Error('Сотрудник акции не сопоставлен с расчётом розницы.');
  }

  return summaries.map(row => {
    if (row.department !== 'Розница') return row;
    if (row.retailPromoBonus !== undefined) throw new Error('Бонус акции уже включён в расчёт.');
    const eligible = eligibleNames.has(row.manager);
    const total = totals.get(row.manager);
    if (!total) return eligible ? { ...row, retailPromoBonus: 0 } : row;

    const rate = row.accessoryRate ?? getRetailAccessoryTier(periodKey, 0).rate;
    if (!Number.isFinite(rate) || rate < 0 || (row.accessoryBase === undefined && total.accessoryBase !== 0)) {
      throw new Error('Обычный процент за аксессуары не подтверждён.');
    }
    const excludedCommission = payrollMoney(total.accessoryBase * rate);
    return {
      ...row,
      ...(row.accessoryBase !== undefined ? { accessoryBase: payrollMoney(row.accessoryBase - total.accessoryBase) } : {}),
      accessoryBonus: payrollMoney(row.accessoryBonus - excludedCommission),
      totalBonus: payrollMoney(row.totalBonus - excludedCommission + total.bonus),
      ...(eligible ? { retailPromoBonus: total.bonus } : {}),
    };
  });
}
