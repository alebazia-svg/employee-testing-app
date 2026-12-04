import { PayrollRetailPromoPending } from '@/components/PayrollRetailPromoPending';
import { hasPendingRetailPromo, type PendingRetailPromo } from '@/lib/payroll-retail-promo-live-view';
import { PayrollRetailPromoBreakdown } from '@/components/PayrollRetailPromoBreakdown';
import type { RetailPromoBreakdown } from '@/lib/payroll-retail-promo-breakdown';
import { ChevronDown, Tag } from 'lucide-react';
import { employeeRetailPromoLabel } from '@/lib/employee-payroll-estimate';
import { retailPromo } from '@/lib/payroll-retail-promo';
import { getRetailPromoStatus } from '@/lib/payroll-retail-promo-period';
import type { RetailPromoSnapshot } from '@/lib/payroll-retail-promo-snapshot';

const money = (value: number) => new Intl.NumberFormat('ru-RU', { maximumFractionDigits: 2 }).format(value) + ' ₽';
const dayLabel = (day: string) => new Intl.DateTimeFormat('ru-RU', { day: 'numeric', month: 'long', timeZone: 'UTC' })
  .format(new Date(day + 'T12:00:00Z'));
const documents = ({ result }: RetailPromoSnapshot) => [...result.sales, ...result.returns];
const products = { supglass: 'Стекло Supglass', samsung60: 'Samsung 60 Вт' } as const;

export function PayrollRetailPromo({ snapshot, pending, today, onEmployee }: {
  snapshot?: RetailPromoSnapshot; pending: ReadonlyMap<string, PendingRetailPromo>; today: string; onEmployee: (name: string) => void;
}) {
  const rows = snapshot ? documents(snapshot) : [];
  const sales = snapshot?.result.sales ?? [];
  const returns = snapshot?.result.returns ?? [];
  const activePending = [...pending.values()].filter(hasPendingRetailPromo);
  const state = getRetailPromoStatus(today);
  const units = (product: keyof typeof products) => sales.filter(row => row.product === product).reduce((sum, row) => sum + row.quantity, 0);
  const bonus = rows.reduce((sum, row) => sum + row.bonus, 0);

  return <details className='group overflow-hidden rounded-xl border border-[#dfc9b3] bg-white shadow-sm'>
    <summary className='cursor-pointer list-none px-4 py-3 hover:bg-[#fffaf4] [&::-webkit-details-marker]:hidden'>
      <span className='flex flex-wrap items-center justify-between gap-2'>
        <span className='flex flex-wrap items-center gap-2'>
          <span className='grid size-8 place-items-center rounded-lg bg-[#f4e9df] text-[#754725]'><Tag aria-hidden='true' className='size-4' /></span>
          <strong className='text-sm text-slate-950'>Бонус за продажи в рознице</strong>
          <span className={state === 'Действует' ? 'rounded-md bg-[#754725] px-2 py-0.5 text-xs font-semibold text-white' : 'rounded-md bg-slate-100 px-2 py-0.5 text-xs font-semibold text-slate-700'}>{state}</span>
          <span className='text-xs text-slate-600'>С 3 по 10 декабря включительно</span>
        </span>
        <span className='flex items-center gap-2 text-xs font-semibold text-[#754725]'>
          <span className='group-open:hidden'>По сотрудникам</span><span className='hidden group-open:inline'>Свернуть</span>
          <ChevronDown aria-hidden='true' className='size-4 group-open:rotate-180' />
        </span>
      </span>
      <span className='mt-3 flex flex-wrap gap-x-6 gap-y-2 text-sm'>
        {snapshot && <>
          <span><small className='block text-slate-600'>Продано по закрытым дням</small><strong>Стёкла: {units('supglass')} · зарядки: {units('samsung60')}</strong></span>
          <span><small className='block text-slate-600'>Сумма продаж</small><strong>{money(sales.reduce((sum, row) => sum + row.revenue, 0))}</strong></span>
          <span><small className='block text-slate-600'>Учтено в зарплате</small><strong>{money(bonus)}</strong></span>
        </>}
        {activePending.length > 0 && <span className='text-[#754725]'><small className='block'>Войдёт после закрытия дня</small><strong>{money(activePending.reduce((sum, row) => sum + row.amount, 0))}</strong></span>}
      </span>
      {snapshot && <span className='mt-2 block text-xs text-slate-600'>Данные 1С по {dayLabel(snapshot.verifiedThrough)} включительно{returns.length > 0 && ' · бонус с учётом возвратов'}</span>}
    </summary>
    <ul className='divide-y divide-slate-100 border-t border-slate-100'>
      {Object.values(retailPromo.employees).map(name => {
        const employeeRows = rows.filter(row => row.employee === name);
        const sold = employeeRows.filter(row => row.quantity > 0);
        const employeePending = pending.get(name);
        const pendingExists = hasPendingRetailPromo(employeePending);
        return <li key={name} className='px-4 py-2.5'>
          <button type='button' data-payroll-read-action onClick={() => onEmployee(name)} className='flex min-h-12 w-full items-center justify-between gap-3 text-left hover:text-[#754725]'>
            <span><strong className='block text-sm'>{name}</strong>
              <small className='block text-slate-600'>{sold.length
                ? `Продано: ${sold.reduce((sum, row) => sum + row.quantity, 0)} шт. · на ${money(sold.reduce((sum, row) => sum + row.revenue, 0))}`
                : pendingExists ? 'Есть продажи за открытый день' : 'Акционных продаж пока нет'}</small></span>
            {snapshot && (!pendingExists || employeeRows.length > 0) && <span className='shrink-0 text-right'>
              <small className='block text-slate-600'>Учтено</small>
              <strong className='text-sm tabular-nums'>{money(employeeRows.reduce((sum, row) => sum + row.bonus, 0))}</strong>
            </span>}
          </button>
          <PayrollRetailPromoPending pending={employeePending} className='pb-2 text-[13px] text-[#514941]' />
        </li>;
      })}
    </ul>
  </details>;
}

export function PayrollRetailPromoEmployee({ snapshot, employee, bonus, details, pending }: {
  snapshot?: RetailPromoSnapshot; employee: string; bonus?: number; details?: RetailPromoBreakdown; pending?: PendingRetailPromo;
}) {
  const rows = snapshot ? documents(snapshot).filter(row => row.employee === employee) : [];
  const hasPending = hasPendingRetailPromo(pending);
  const showBooked = bonus !== undefined && (bonus !== 0 || rows.length > 0 || Boolean(details?.length) || !hasPending);
  return <details className='group rounded-xl border border-slate-200 bg-slate-50/60 p-3'>
    <summary className='flex cursor-pointer list-none items-center justify-between gap-3'>
      <span><strong className='block text-slate-950'>{employeeRetailPromoLabel}</strong>
        <small className='block text-slate-600'>3–10 декабря включительно</small></span>
      <span className='flex shrink-0 flex-wrap items-center justify-end gap-x-3 gap-y-1 text-right text-xs tabular-nums'>
        {showBooked && <span>Учтено <strong>{money(bonus)}</strong></span>}
        {hasPending && <span className='text-[#754725]'>Ожидает включения <strong>{money(pending.amount)}</strong></span>}
        <ChevronDown aria-hidden='true' className='size-4 group-open:rotate-180' />
      </span>
    </summary>
    {rows.length ? <ul className='mt-3 divide-y divide-slate-100 border-t border-slate-200 text-sm'>
      {rows.map(row => <li key={row.key} className='flex justify-between gap-3 py-2'>
        <span>{products[row.product]} · {row.originalSaleKey ? 'возврат' : 'продажа'} {Math.abs(row.quantity)} шт.
          <small className='block text-slate-600'>{dayLabel(row.date)} · {row.document}</small></span><strong>{money(row.bonus)}</strong>
      </li>)}
    </ul> : details?.length
      ? <PayrollRetailPromoBreakdown lines={details} className='mt-3 space-y-2 border-t border-slate-200 pt-3 text-sm' />
      : showBooked && <p className='mt-3 text-sm text-slate-600'>{snapshot || details ? 'За проверенные дни продаж по акции нет.' : 'Расшифровка отсутствует в сохранённой ведомости.'}</p>}
    <PayrollRetailPromoPending pending={pending} showAmount={false} className='mt-3 border-t border-slate-200 pt-3 text-[13px] text-[#514941]' />
  </details>;
}
