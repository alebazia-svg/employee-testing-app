import { PayrollRetailPromoBreakdown } from './PayrollRetailPromoBreakdown';
import { hasPendingRetailPromo, type PendingRetailPromo } from '@/lib/payroll-retail-promo-live-view';

const money = new Intl.NumberFormat('ru-RU');
const signedMoney = (amount: number) => (amount < 0 ? '−' : '') + money.format(Math.abs(amount)) + ' ₽';

export function PayrollRetailPromoPending({ pending, showAmount = true, className }: {
  pending?: PendingRetailPromo;
  showAmount?: boolean;
  className?: string;
}) {
  if (!hasPendingRetailPromo(pending)) return null;
  return <div className={className}>
    <div className='flex items-baseline justify-between gap-2 text-xs font-semibold text-[#754725]'>
      <span>Войдёт в зарплату после закрытия дня</span>
      {showAmount && <strong className='shrink-0 whitespace-nowrap tabular-nums'>{signedMoney(pending.amount)}</strong>}
    </div>
    <PayrollRetailPromoBreakdown lines={pending.lines} className='mt-1 space-y-1' />
    {pending.earlierReturnAmount !== 0 && <div className='mt-1 flex justify-between gap-2'>
      <span>Возврат по учтённой продаже</span><span className='whitespace-nowrap'>{signedMoney(pending.earlierReturnAmount)}</span>
    </div>}
  </div>;
}
