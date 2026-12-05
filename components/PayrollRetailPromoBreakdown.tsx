import { retailPromoProductLabels, type RetailPromoBreakdown } from '@/lib/payroll-retail-promo-breakdown';

const money = new Intl.NumberFormat('ru-RU');

export function PayrollRetailPromoBreakdown({ lines, className, showAmounts = true }: { lines: RetailPromoBreakdown; className?: string; showAmounts?: boolean }) {
  if (!lines.length) return null;
  return <ul className={className}>
    {lines.map(({ product, sold, returned, unitBonus }) => <li key={product}>
      <div className='flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1'>
        <span className='font-semibold'>{retailPromoProductLabels[product]}</span>
        <span className='whitespace-nowrap tabular-nums'>{sold} шт.{showAmounts && ` × ${money.format(unitBonus)} ₽`}</span>
      </div>
      {returned > 0 && <div className='mt-1 flex justify-between gap-x-3'>
        <span>Возврат · {returned} шт.</span>
        {showAmounts && <span className='whitespace-nowrap tabular-nums'>−{money.format(returned * unitBonus)} ₽</span>}
      </div>}
    </li>)}
  </ul>;
}
