export const retailPromoUnitBonus = { supglass: 100, supglassLens: 100, samsung60: 500 } as const;
export type RetailPromoProduct = keyof typeof retailPromoUnitBonus;
export const retailPromoProductLabels = {
  supglass: 'Стёкла Supglass', supglassLens: 'Линзы Supglass', samsung60: 'Samsung 60 Вт',
} as const satisfies Record<RetailPromoProduct, string>;
const products = Object.keys(retailPromoUnitBonus) as RetailPromoProduct[];

export function isRetailPromoProduct(value: unknown): value is RetailPromoProduct {
  return typeof value === 'string' && Object.hasOwn(retailPromoUnitBonus, value);
}

export type RetailPromoBreakdown = { product: RetailPromoProduct; sold: number; returned: number; unitBonus: number }[];
type Movement = { employee: string; product: RetailPromoProduct; quantity: number };

export function buildRetailPromoBreakdown(movements: readonly Movement[], employee: string): RetailPromoBreakdown {
  return products.flatMap(product => {
    let sold = 0;
    let returned = 0;
    for (const movement of movements) {
      if (movement.employee !== employee || movement.product !== product) continue;
      sold += Math.max(0, movement.quantity);
      returned += Math.max(0, -movement.quantity);
    }
    return sold ? [{ product, sold, returned, unitBonus: retailPromoUnitBonus[product] }] : [];
  });
}

export function retailPromoBreakdownAmount(lines: RetailPromoBreakdown) {
  return lines.reduce((sum, line) => sum + (line.sold - line.returned) * line.unitBonus, 0);
}

export function readRetailPromoBreakdown(value: unknown, expectedAmount: unknown): RetailPromoBreakdown | undefined {
  if (!Array.isArray(value) || value.length > products.length) return undefined;
  const lines: RetailPromoBreakdown = [];
  for (const entry of value) {
    if (!entry || typeof entry !== 'object' || Array.isArray(entry)) return undefined;
    const { product, sold, returned, unitBonus } = entry as RetailPromoBreakdown[number];
    if (!isRetailPromoProduct(product) || lines.some(line => line.product === product)
      || !Number.isSafeInteger(sold) || sold <= 0 || !Number.isSafeInteger(returned) || returned < 0 || returned > sold
      || unitBonus !== retailPromoUnitBonus[product] || !Number.isSafeInteger(sold * unitBonus)) return undefined;
    lines.push({ product, sold, returned, unitBonus });
  }
  const amount = retailPromoBreakdownAmount(lines);
  if (!Number.isSafeInteger(amount) || amount !== expectedAmount) return undefined;
  return lines.sort((a, b) => products.indexOf(a.product) - products.indexOf(b.product));
}

export function readSavedRetailPromoBreakdown(summary: unknown, employee: string, amount: unknown) {
  if (!summary || typeof summary !== 'object' || !('retailPromoBreakdown' in summary)) return undefined;
  const saved = summary.retailPromoBreakdown;
  if (!saved || typeof saved !== 'object' || !('version' in saved) || saved.version !== 1
    || !('employees' in saved) || !saved.employees || typeof saved.employees !== 'object'
    || !Object.hasOwn(saved.employees, employee)) return undefined;
  return readRetailPromoBreakdown((saved.employees as Record<string, unknown>)[employee], amount);
}
