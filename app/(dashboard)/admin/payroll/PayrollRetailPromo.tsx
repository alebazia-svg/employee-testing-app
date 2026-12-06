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

function PendingDocuments({ postings = [] }: { postings?: readonly RetailPromoLiveSalesPosting[] }) {
  const names = [...new Set(postings.map(row => row.document))];
  if (!names.length) return null;
  return <ul aria-label='Документы 1С за открытые дни' className='mt-1 space-y-1 text-xs text-slate-600'>
    {names.map(name => <li key={name}>{name}</li>)}
  </ul>;
}

export function PayrollRetailPromo({ snapshot, bonusInPayroll = true, pending, liveSales, salesThrough, receiptPreview, checkedAt, today, onEmployee, compactOnMobile = false, loading = false, refreshing = false, salesUnavailable = false }: {
  snapshot?: RetailPromoSnapshot; pending: ReadonlyMap<string, PendingRetailPromo>;
  bonusInPayroll?: boolean;
  liveSales?: Record<string, RetailPromoLiveSalesPosting[]>; salesThrough?: string;
  receiptPreview?: Record<string, RetailPromoLivePosting[]>;
  checkedAt?: string;
  today: string; onEmployee: (name: string) => void; compactOnMobile?: boolean; loading?: boolean; refreshing?: boolean; salesUnavailable?: boolean;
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
  const saleStatus = (product: keyof typeof receiptUnits) => {
    const posted = totals[product];
    const byReceipt = receiptUnits[product];
    return `${posted} ${posted === 1 ? 'проведена' : 'проведено'} в 1С · ${byReceipt} пока по ${byReceipt === 1 ? 'чеку' : 'чекам'}`;
  };
  const salesCoverage = salesThrough && salesThrough > verifiedThrough ? salesThrough : verifiedThrough;
  const salesMissing = loading || (salesUnavailable && !liveSales);
  const salesNotice = loading ? 'Загружаем продажи и чеки из 1С…'
    : refreshing ? 'Обновляем продажи и чеки из 1С…'
      : salesUnavailable ? liveSales ? 'Не удалось обновить продажи и чеки. Показаны последние данные.'
        : 'Продажи и чеки из 1С пока недоступны.' : '';
  const bonus = rows.reduce((sum, row) => sum + row.bonus, 0);

  return <details aria-busy={loading || refreshing} className='group overflow-hidden rounded-xl border border-[#dfc9b3] bg-white shadow-sm'>
    <summary className='cursor-pointer list-none px-4 py-3 [container-type:inline-size] hover:bg-[#fffaf4] [&::-webkit-details-marker]:hidden'>
      <span className='flex items-start justify-between gap-3'>
        <span className='flex min-w-0 items-start gap-2'>
          <span className='grid size-8 shrink-0 place-items-center rounded-lg bg-[#f4e9df] text-[#754725]'><Tag aria-hidden='true' className='size-4' /></span>
          <span className='grid gap-0.5'>
            <span className='flex flex-wrap items-center gap-x-2 gap-y-1'>
              <strong className='text-sm text-slate-950'>Бонус за продажи в рознице</strong>
              <span className={`${compactOnMobile ? 'hidden group-open:inline md:inline' : ''} ${state === 'Действует' ? 'rounded-md bg-[#754725] px-2 py-0.5 text-xs font-semibold text-white' : 'rounded-md bg-slate-100 px-2 py-0.5 text-xs font-semibold text-slate-700'}`}>{state}</span>
            </span>
            <span className='text-xs text-slate-600'>С 3 по 10 декабря включительно</span>
          </span>
        </span>
        <span className='flex min-h-8 shrink-0 items-center gap-1.5 whitespace-nowrap text-xs font-semibold text-[#754725]'>
          <span className={compactOnMobile ? 'sr-only group-open:hidden md:not-sr-only' : 'group-open:hidden'}>По сотрудникам</span><span className='hidden group-open:inline'>Свернуть</span>
          <ChevronDown aria-hidden='true' className='size-4 group-open:rotate-180' />
        </span>
      </span>
      <span className={`mt-3 grid-cols-2 gap-3 text-sm ${compactOnMobile ? 'hidden group-open:grid md:hidden' : 'grid md:hidden'}`}>
        <span><small className='block text-slate-600'>{liveSales || receiptPreview ? 'Продано с начала акции' : 'Продано по закрытым дням'}</small><strong>{salesMissing ? '—' : `Стёкла: ${saleCount('supglass')} · Линзы: ${saleCount('supglassLens')} · Зарядки: ${saleCount('samsung60')}`}</strong>
          {!salesMissing && productKeys.filter(product => receiptUnits[product] > 0).map(product =>
            <small key={product} className='mt-1 block text-slate-600'>{retailPromoProductLabels[product]}: {saleStatus(product)}</small>
          )}
        </span>
        <span><small className='block text-slate-600'>Сумма продаж по 1С</small><strong>{salesMissing ? '—' : money(totals.revenue)}</strong></span>
        {snapshot && <span><small className='block text-slate-600'>{bonusInPayroll ? 'Бонус учтён в зарплате' : `Бонус подтверждён по ${dayLabel(snapshot.verifiedThrough)}`}</small><strong>{money(bonus)}</strong></span>}
        {!salesMissing && activePending.length > 0 && <span className='text-[#754725]'><small className='block'>Бонус ожидает учёта</small><strong>{money(pendingTotal)}</strong></span>}
      </span>
      <span className='mt-3 hidden items-start gap-4 text-sm md:grid [@container_(min-width:36rem)]:grid-cols-[minmax(0,1.55fr)_minmax(8rem,1fr)]'>
        <span role='table' aria-label='Акция по товарам' className='grid grid-cols-[minmax(0,1fr)_auto_minmax(6.5rem,auto)] gap-y-1 tabular-nums'>
          <span role='row' className='col-span-full grid [grid-template-columns:subgrid] items-baseline gap-x-3 border-b border-[#ece1d6] pb-1 text-xs text-slate-600'>
            <span role='columnheader'>Товар</span><span role='columnheader' className='text-right'>Продажи</span><span role='columnheader' className='text-right'>Ожидает учёта</span>
          </span>
          {productKeys.map(product =>
            <span role='row' key={product} className='col-span-full grid [grid-template-columns:subgrid] items-baseline gap-x-3'>
              <span role='rowheader' className='font-medium'>{product === 'samsung60' ? 'Зарядки Samsung 60 Вт' : retailPromoProductLabels[product]}</span>
              <span role='cell' className='text-right'>
                <span className={receiptUnits[product] > 0 && !salesMissing ? 'font-semibold' : undefined}>{salesMissing ? '—' : saleCount(product)}</span>
                {!salesMissing && receiptUnits[product] > 0 && <small className='block max-w-[13rem] text-xs leading-4 text-slate-600'>{saleStatus(product)}</small>}
              </span>
              <strong role='cell' className='text-right text-[#754725]'>{!salesMissing && pendingByProduct[product] ? money(pendingByProduct[product]) : '—'}</strong>
            </span>
          )}
          {!salesMissing && earlierReturns !== 0 && <>
            <span role='row' className='col-span-full grid [grid-template-columns:subgrid] gap-x-3'>
              <span role='rowheader' className='col-span-2'>Возвраты за закрытые дни</span><strong role='cell' className='text-right text-[#754725]'>{money(earlierReturns)}</strong>
            </span>
            <span role='row' className='col-span-full grid [grid-template-columns:subgrid] gap-x-3 border-t border-[#ece1d6] pt-1'>
              <span role='rowheader' className='col-span-2'>Итого ожидает учёта</span><strong role='cell' className='text-right text-[#754725]'>{money(pendingTotal)}</strong>
            </span>
          </>}
        </span>
        <span className='grid grid-cols-2 gap-2 [@container_(min-width:36rem)]:grid-cols-1 [@container_(min-width:36rem)]:border-l [@container_(min-width:36rem)]:border-[#ece1d6] [@container_(min-width:36rem)]:pl-4'>
          <span><small className='block text-slate-600'>Сумма продаж по 1С</small><strong>{salesMissing ? '—' : money(totals.revenue)}</strong></span>
          <span><small className='block text-slate-600'>{snapshot ? bonusInPayroll ? 'Бонус учтён в зарплате' : `Бонус подтверждён по ${dayLabel(snapshot.verifiedThrough)}` : 'Бонус по проверенным дням'}</small><strong>{snapshot ? money(bonus) : '—'}</strong></span>
        </span>
      </span>
      {(salesCoverage || salesNotice || checkedAt) && <span className={`mt-2 min-h-4 flex-wrap items-baseline gap-x-3 text-[11px] leading-4 text-slate-600 ${compactOnMobile ? 'hidden group-open:flex md:flex' : 'flex'}`}>
        {checkedAt && <span>Проверено {checkedAt}</span>}
        {salesNotice ? <span role='status'>{salesNotice}</span> : salesCoverage && <span>Продажи 1С по {dayLabel(salesCoverage)} включительно
          {returns.length > 0 && ' · бонус с учётом возвратов'}</span>}
      </span>}
    </summary>
    {(salesMissing && !snapshot) ? null : <ul className='divide-y divide-slate-100 border-t border-slate-100'>
      {Object.values(retailPromo.employees).map(name => {
        const employeeRows = rows.filter(row => row.employee === name);
        const sold = retailPromoSalesSummary(
          employeeRows, liveSales?.[name] ?? [], snapshot?.verifiedThrough,
        );
        const soldProducts = [
          sold.supglass > 0 && `Стёкла Sub Glass × ${sold.supglass}`,
          sold.supglassLens > 0 && `Линзы Supglass × ${sold.supglassLens}`,
          sold.samsung60 > 0 && `Оригинальная зарядка Samsung 60 Вт × ${sold.samsung60}`,
        ].filter(Boolean).join(' · ');
        const employeePending = pending.get(name);
        const pendingExists = hasPendingRetailPromo(employeePending);
        const showBooked = employeeRows.length > 0;
        return <li key={name} className='px-4 py-2.5'>
          <button type='button' data-payroll-read-action onClick={() => onEmployee(name)} className='flex min-h-12 w-full flex-wrap items-center justify-between gap-x-4 gap-y-2 text-left hover:text-[#754725]'>
            <span><strong className='block text-sm'>{name}</strong>
              <small className='block text-slate-600'>{soldProducts
                ? `${soldProducts} · ${money(sold.revenue)}`
                : pendingExists ? 'Есть продажи за открытый день' : salesMissing ? 'Текущие продажи не загружены' : 'Акционных продаж пока нет'}</small></span>
            {(showBooked || pendingExists) && <span className='ml-auto grid shrink-0 gap-y-2 text-right text-xs tabular-nums'>
              {showBooked && <span className='text-slate-600'>
                <strong className='block text-sm text-slate-950'>{money(employeeRows.reduce((sum, row) => sum + row.bonus, 0))}</strong>
                <span>{bonusInPayroll ? 'Учтено в зарплате' : 'Подтверждено по акции'}</span>
              </span>}
              {pendingExists && <span className='text-[#754725]'>
                <strong className='block text-sm'>{money(employeePending.amount)}</strong>
                <span>Ожидает учёта</span>
              </span>}
            </span>}
          </button>
        </li>;
      })}
    </ul>}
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
