import { PayrollRetailPromoPending } from '@/components/PayrollRetailPromoPending';
import { hasPendingRetailPromo, retailPromoSalesSummary, type PendingRetailPromo, type RetailPromoLivePosting, type RetailPromoLiveSalesPosting } from '@/lib/payroll-retail-promo-live-view';
import { PayrollRetailPromoBreakdown } from '@/components/PayrollRetailPromoBreakdown';
import { retailPromoProductLabels, type RetailPromoBreakdown } from '@/lib/payroll-retail-promo-breakdown';
import { ChevronDown, Tag } from 'lucide-react';
import { employeeRetailPromoLabel } from '@/lib/employee-payroll-estimate';
import { retailPromo } from '@/lib/payroll-retail-promo';
import { getRetailPromoStatus } from '@/lib/payroll-retail-promo-period';
import type { RetailPromoSnapshot } from '@/lib/payroll-retail-promo-snapshot';

const money = (value: number) => new Intl.NumberFormat('ru-RU', { maximumFractionDigits: 2 }).format(value) + ' ₽';
const dayLabel = (day: string) => new Intl.DateTimeFormat('ru-RU', { day: 'numeric', month: 'long', timeZone: 'UTC' })
  .format(new Date(day + 'T12:00:00Z'));
const documents = ({ result }: RetailPromoSnapshot) => [...result.sales, ...result.returns];
const products = { supglass: 'Стекло Supglass', supglassLens: 'Линзы Supglass', samsung60: 'Samsung 60 Вт' } as const;

function saleStatus(posted: number, byReceipt: number) {
  return `${posted} ${posted === 1 ? 'проведена' : 'проведено'} в 1С · ${byReceipt} пока по ${byReceipt === 1 ? 'чеку' : 'чекам'}`;
}

function PendingDocuments({ postings = [] }: { postings?: readonly RetailPromoLiveSalesPosting[] }) {
  const names = [...new Set(postings.map(row => row.document))];
  if (!names.length) return null;
  return <ul aria-label='Документы 1С за открытые дни' className='mt-1 space-y-1 text-xs text-slate-600'>
    {names.map(name => <li key={name}>{name}</li>)}
  </ul>;
}

export function PayrollRetailPromo({ snapshot, bonusInPayroll = true, pending, liveSales, salesThrough, receiptPreview, checkedAt, today, onEmployee, loading = false, refreshing = false, salesUnavailable = false }: {
  snapshot?: RetailPromoSnapshot; pending: ReadonlyMap<string, PendingRetailPromo>;
  bonusInPayroll?: boolean;
  liveSales?: Record<string, RetailPromoLiveSalesPosting[]>; salesThrough?: string;
  receiptPreview?: Record<string, RetailPromoLivePosting[]>;
  checkedAt?: string;
  today: string; onEmployee: (name: string) => void; loading?: boolean; refreshing?: boolean; salesUnavailable?: boolean;
}) {
  const rows = snapshot ? documents(snapshot) : [];
  const sales = snapshot?.result.sales ?? [];
  const returns = snapshot?.result.returns ?? [];
  const activePending = [...pending.values()].filter(hasPendingRetailPromo);
  const pendingTotal = activePending.reduce((sum, row) => sum + row.amount, 0);
  const earlierReturns = activePending.reduce((sum, row) => sum + row.earlierReturnAmount, 0);
  const pendingByProduct = { supglass: 0, supglassLens: 0, samsung60: 0 };
  for (const { lines } of activePending) {
    for (const line of lines) pendingByProduct[line.product] += (line.sold - line.returned) * line.unitBonus;
  }
  const state = getRetailPromoStatus(today);
  const totals = retailPromoSalesSummary(sales, Object.values(liveSales ?? {}).flat(), snapshot?.verifiedThrough);
  const verifiedThrough = snapshot?.verifiedThrough ?? '';
  const receiptUnits = { supglass: 0, supglassLens: 0, samsung60: 0 };
  for (const row of Object.values(receiptPreview ?? {}).flat()) {
    if (row.postedDay > verifiedThrough) receiptUnits[row.product] += row.quantity;
  }
  const productKeys = Object.keys(receiptUnits) as Array<keyof typeof receiptUnits>;
  const saleCount = (product: keyof typeof receiptUnits) => totals[product] + receiptUnits[product];
  const salesCoverage = salesThrough && salesThrough > verifiedThrough ? salesThrough : verifiedThrough;
  const salesMissing = loading || (salesUnavailable && !liveSales);
  const salesNotice = loading ? 'Загружаем продажи и чеки из 1С…'
    : refreshing ? 'Обновляем продажи и чеки из 1С…'
      : salesUnavailable ? liveSales ? 'Продажи и чеки не обновились · показаны сохранённые данные'
        : 'Продажи и чеки из 1С пока недоступны.' : '';
  const bonus = rows.reduce((sum, row) => sum + row.bonus, 0);

  return <details aria-busy={loading || refreshing} className='group overflow-hidden rounded-xl border border-[#dfc9b3] bg-white shadow-sm'>
    <summary className='cursor-pointer list-none px-4 py-3 [container-type:inline-size] hover:bg-[#fffaf4] [&::-webkit-details-marker]:hidden'>
      <span className='grid grid-cols-[minmax(0,1fr)_auto] items-center gap-x-3 gap-y-2.5 [@container_(min-width:49rem)]:grid-cols-[minmax(15rem,1fr)_minmax(20rem,1.35fr)_auto]'>
        <span className='flex min-w-0 items-center gap-2.5'>
          <span className='grid size-8 shrink-0 place-items-center rounded-lg bg-[#f4e9df] text-[#754725]'><Tag aria-hidden='true' className='size-4' /></span>
          <span className='grid gap-0.5'>
            <strong className='text-sm leading-5 text-slate-950'>Бонус за продажи в рознице</strong>
            <span className='flex flex-wrap items-baseline gap-x-2 text-xs text-slate-600'>
              <span>3–10 декабря</span>
              <span className={state === 'Действует' ? 'font-medium text-[#754725]' : 'font-medium text-slate-600'}>{state}</span>
            </span>
          </span>
        </span>
        <span className='col-span-full grid grid-cols-3 gap-x-2 text-xs tabular-nums [@container_(min-width:49rem)]:col-span-1 [@container_(min-width:49rem)]:col-start-2 [@container_(min-width:49rem)]:row-start-1 [@container_(min-width:49rem)]:border-l [@container_(min-width:49rem)]:border-[#ece1d6] [@container_(min-width:49rem)]:pl-5'>
          <span className='flex flex-col-reverse justify-end gap-0.5'>
            <small className='text-[11px] leading-4 text-slate-600'>Продажи по 1С</small>
            <strong className='whitespace-nowrap text-sm leading-5 text-slate-950'>{salesMissing ? '—' : money(totals.revenue)}</strong>
          </span>
          <span className='flex flex-col-reverse justify-end gap-0.5'>
            <small className='text-[11px] leading-4 text-slate-600'>{snapshot ? bonusInPayroll ? 'Бонус учтён' : `Бонус подтверждён по ${dayLabel(snapshot.verifiedThrough)}` : 'Бонус по проверенным дням'}</small>
            <strong className='whitespace-nowrap text-sm leading-5 text-slate-950'>{snapshot ? money(bonus) : '—'}</strong>
          </span>
          <span className='flex flex-col-reverse justify-end gap-0.5 text-[#754725]'>
            <small className='text-[11px] leading-4'>Ожидает учёта</small>
            <strong className='whitespace-nowrap text-sm leading-5'>{salesMissing ? '—' : money(pendingTotal)}</strong>
          </span>
        </span>
        <span className='col-start-2 row-start-1 flex min-h-8 items-center justify-end gap-1 whitespace-nowrap rounded-md bg-[#f4e9df] px-2 text-xs font-semibold text-[#754725] [@container_(min-width:49rem)]:col-start-3'>
          <span className='group-open:hidden'>Подробнее</span><span className='hidden group-open:inline'>Свернуть</span>
          <ChevronDown aria-hidden='true' className='size-4 group-open:rotate-180' />
        </span>
      </span>
      {(salesCoverage || salesNotice || checkedAt) && <span className='mt-2 flex flex-wrap items-baseline gap-x-3 text-[11px] leading-4 text-slate-600'>
        {checkedAt && <span className='whitespace-nowrap'>Проверено {checkedAt}</span>}
        {salesNotice ? <span role='status'>{salesNotice}</span> : salesCoverage && <span>Продажи 1С по {dayLabel(salesCoverage)} включительно
          {returns.length > 0 && ' · бонус с учётом возвратов'}</span>}
      </span>}
    </summary>
    <div className='border-t border-[#ece1d6] px-4 py-2.5'>
      <table className='w-full text-left text-xs tabular-nums'>
        <caption className='sr-only'>Акция по товарам</caption>
        <thead className='border-b border-slate-100 text-slate-600'>
          <tr>
            <th scope='col' className='pb-1 pr-2 font-medium'>Товар</th>
            <th scope='col' className='w-12 pb-1 text-right font-medium sm:w-24'>Продано</th>
            <th scope='col' className='w-24 pb-1 pl-2 text-right font-medium sm:w-40'>Ожидает учёта</th>
          </tr>
        </thead>
        <tbody className='divide-y divide-slate-100'>
          {productKeys.map(product => <tr key={product} className='align-top'>
            <th scope='row' className='py-1.5 pr-2 font-medium text-slate-900'>
              {product === 'samsung60' ? 'Зарядки Samsung 60 Вт' : retailPromoProductLabels[product]}
              {!salesMissing && receiptUnits[product] > 0 && <small className='block text-[11px] font-normal leading-4 text-slate-600'>{saleStatus(totals[product], receiptUnits[product])}</small>}
            </th>
            <td className='py-1.5 text-right'>{salesMissing ? '—' : saleCount(product)}</td>
            <td className='whitespace-nowrap py-1.5 pl-2 text-right font-semibold text-[#754725]'>{!salesMissing && pendingByProduct[product] ? money(pendingByProduct[product]) : '—'}</td>
          </tr>)}
          {!salesMissing && earlierReturns !== 0 && <tr>
            <th scope='row' colSpan={2} className='py-1.5 pr-2 font-medium text-slate-600'>Возвраты за закрытые дни</th>
            <td className='whitespace-nowrap py-1.5 pl-2 text-right font-semibold text-[#754725]'>{money(earlierReturns)}</td>
          </tr>}
        </tbody>
      </table>
    </div>
    {(salesMissing && !snapshot) ? null : <section aria-label='По сотрудникам' className='border-t border-[#ece1d6]'>
      <h3 className='px-4 pt-2.5 text-xs font-semibold text-slate-700'>По сотрудникам</h3>
      <ul className='divide-y divide-slate-100'>
      {Object.values(retailPromo.employees).map(name => {
        const employeeRows = rows.filter(row => row.employee === name);
        const sold = retailPromoSalesSummary(
          employeeRows, liveSales?.[name] ?? [], snapshot?.verifiedThrough,
        );
        const employeePending = pending.get(name);
        const receipts = receiptPreview?.[name]?.filter(row => row.postedDay > verifiedThrough) ?? [];
        const productRows = productKeys.flatMap(product => {
          const booked = employeeRows.filter(row => row.product === product);
          const expected = employeePending?.lines.find(line => line.product === product);
          const byReceipt = receipts.filter(row => row.product === product).reduce((sum, row) => sum + row.quantity, 0);
          const count = sold[product] + byReceipt;
          if (!count && !booked.length && !expected) return [];
          return [{
            product, count, byReceipt,
            booked: booked.length ? booked.reduce((sum, row) => sum + row.bonus, 0) : undefined,
            expected: expected ? (expected.sold - expected.returned) * expected.unitBonus : undefined,
          }];
        });
        const earlierReturn = employeePending?.earlierReturnAmount ?? 0;
        const hasDetails = productRows.length > 0 || earlierReturn !== 0;
        return <li key={name} className='relative px-4 py-2.5 hover:bg-[#fffaf4]/70'>
          <button type='button' data-payroll-read-action onClick={() => onEmployee(name)} className='flex min-h-9 w-full flex-wrap items-center justify-between gap-x-3 text-left after:absolute after:inset-0 hover:text-[#754725] focus-visible:outline focus-visible:outline-[#754725]'>
            <strong className='text-sm'>{name}</strong>
            {sold.units > 0 && <small className='text-slate-600'>Продажи по 1С {money(sold.revenue)}</small>}
            {!hasDetails && <small className='w-full text-slate-600'>{salesMissing ? 'Текущие продажи не загружены' : 'Акционных продаж пока нет'}</small>}
          </button>
          {hasDetails && <ul aria-label={`Продажи и бонусы · ${name}`} className='space-y-1.5 pb-1 text-xs tabular-nums'>
            {productRows.map(({ product, count, byReceipt, booked, expected }) => <li key={product} className='grid grid-cols-[minmax(0,1fr)_auto] items-baseline gap-x-3 gap-y-0.5'>
              <span className='text-slate-900'>
                <span className='font-medium'>{product === 'samsung60' ? 'Зарядки Samsung 60 Вт' : retailPromoProductLabels[product]}</span>
                {' '}<span className='ml-1.5 whitespace-nowrap text-slate-600'>{count} шт.</span>
              </span>
              {(booked !== undefined || expected !== undefined) && <span className='grid gap-y-0.5 text-right'>
                {booked !== undefined && <span className='whitespace-nowrap text-slate-600'><strong className='text-slate-950'>{money(booked)}</strong> {bonusInPayroll ? 'учтено' : 'подтверждено'}</span>}
                {expected !== undefined && <span className='whitespace-nowrap text-[#754725]'><strong>{money(expected)}</strong> ожидают учёта</span>}
              </span>}
              {byReceipt > 0 && <small className='col-span-full text-[11px] leading-4 text-slate-600'>{saleStatus(sold[product], byReceipt)}</small>}
            </li>)}
            {earlierReturn !== 0 && <li className='flex justify-between gap-3 text-slate-600'>
              <span>Возвраты за закрытые дни</span>
              <span className='whitespace-nowrap text-[#754725]'><strong>{money(earlierReturn)}</strong> ожидают учёта</span>
            </li>}
          </ul>}
        </li>;
      })}
      </ul>
    </section>}
  </details>;
}

export function PayrollRetailPromoEmployee({ snapshot, employee, bonus, details, pending, pendingPostings }: {
  snapshot?: RetailPromoSnapshot; employee: string; bonus?: number; details?: RetailPromoBreakdown;
  pending?: PendingRetailPromo; pendingPostings?: readonly RetailPromoLiveSalesPosting[];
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
    {hasPending && <PendingDocuments postings={pendingPostings} />}
  </details>;
}
