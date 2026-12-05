'use client';

import { Tag } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { useEmployeeRetailPromo } from '@/components/EmployeeRetailPromoProvider';
import { PayrollRetailPromoBreakdown } from '@/components/PayrollRetailPromoBreakdown';
import { moscowDateKey } from '@/lib/one-c-date';
import { retailPromoProductLabels, retailPromoUnitBonus } from '@/lib/payroll-retail-promo-breakdown';
import { employeeRetailPromoTotal, type BookedRetailPromo } from '@/lib/payroll-retail-promo-live-view';
import { getRetailPromoStatus, retailPromoPeriodDates } from '@/lib/payroll-retail-promo-period';

const period = retailPromoPeriodDates.from.slice(0, 7);
const money = new Intl.NumberFormat('ru-RU');
const date = new Intl.DateTimeFormat('ru-RU', { timeZone: 'Europe/Moscow', day: 'numeric', month: 'long', hour: '2-digit', minute: '2-digit' });
const day = new Intl.DateTimeFormat('ru-RU', { timeZone: 'Europe/Moscow', day: 'numeric', month: 'long' });

export function EmployeeRetailPromoCard({ participant, month, booked, final = false, canAcknowledge }: {
  participant: boolean;
  month: string;
  booked?: BookedRetailPromo;
  final?: boolean;
  canAcknowledge: boolean;
}) {
  const [status, setStatus] = useState(() => getRetailPromoStatus(moscowDateKey(new Date())));
  useEffect(() => {
    let timer: number;
    const update = () => {
      window.clearTimeout(timer);
      const now = new Date();
      const today = moscowDateKey(now);
      setStatus(getRetailPromoStatus(today));
      if (today <= retailPromoPeriodDates.through) {
        const midnight = Date.parse(today + 'T00:00:00+03:00') + 86_400_000;
        timer = window.setTimeout(update, midnight - now.getTime());
      }
    };
    update();
    window.addEventListener('focus', update);
    window.addEventListener('pageshow', update);
    return () => {
      window.clearTimeout(timer);
      window.removeEventListener('focus', update);
      window.removeEventListener('pageshow', update);
    };
  }, []);

  const promo = useEmployeeRetailPromo();
  const active = status === 'Действует';
  const canRead = participant && month === period && !final && status !== 'Запланирована';
  const live = canRead ? promo?.live : undefined;
  const readState = promo?.readState ?? 'loading';
  const total = employeeRetailPromoTotal(booked, live?.postings ?? []);
  const hasTotal = total !== undefined;
  const cardRef = useRef<HTMLElement>(null);
  const sequence = useRef(0);
  const [celebration, setCelebration] = useState<number>();
  const [newInView, setNewInView] = useState(0);
  const newSales = promo?.newSales;
  const markViewed = promo?.markViewed;
  useEffect(() => {
    const card = cardRef.current;
    if (!card || !active || !canRead || !canAcknowledge || readState !== 'ready' || !newSales?.length || !markViewed || !hasTotal) return;
    let intersects = false;
    let played = false;
    const show = () => {
      if (played || !intersects || document.visibilityState !== 'visible') return;
      played = true;
      setCelebration(++sequence.current);
      setNewInView(newSales.length);
      markViewed(newSales);
    };
    const observer = new IntersectionObserver(([entry]) => {
      intersects = entry.isIntersecting && entry.intersectionRatio >= 0.4;
      show();
    }, { threshold: 0.4 });
    observer.observe(card);
    document.addEventListener('visibilitychange', show);
    return () => { observer.disconnect(); document.removeEventListener('visibilitychange', show); };
  }, [active, canRead, canAcknowledge, readState, hasTotal, newSales, markViewed]);

  useEffect(() => {
    if (!celebration) return;
    const timer = window.setTimeout(() => setCelebration(undefined), 3450);
    return () => window.clearTimeout(timer);
  }, [celebration]);

  useEffect(() => {
    if (!active || month !== period) { setNewInView(0); setCelebration(undefined); }
  }, [active, month]);

  if (month !== period || (canRead && readState === 'denied')) return null;
  if (!(participant && active) && !hasTotal) return null;

  const stale = canRead && readState === 'failed';
  const badge = <span className={'shrink-0 rounded-md px-1 py-0.5 text-[11px] leading-4 font-semibold ' + (active ? 'bg-[#754725] text-white' : 'bg-[#eeeae5] text-[#5e5953]')}>{status}</span>;
  const dates = <p className='shrink-0 whitespace-nowrap text-xs text-[#67645f]'>3–10 декабря<span className='sr-only'> включительно</span></p>;
  return <section ref={cardRef} aria-label='Бонус за продажи по акции' aria-live='polite' className={'relative mb-3 rounded-xl border px-3 py-2.5 ' + (active ? 'border-[#dfc9b3] bg-[#fffaf4]' : 'border-[#e5ded4] bg-[#faf8f5]')}>
    {celebration && <span key={celebration} aria-hidden='true' className='employee-retail-sale-flash' />}
    <div className='flex flex-wrap items-center gap-x-1 gap-y-1'>
      <span className='grid size-5 shrink-0 place-items-center rounded-md bg-[#f4e9df] text-[#754725]'>
        <Tag aria-hidden='true' className='size-3.5' />
      </span>
      <h2 className='text-[13px] leading-5 font-semibold text-[#252c30]'>Бонус за продажи</h2>
      {badge}
      {total && <PromoAmount amount={total.amount} pulse={celebration} />}
    </div>
    {!active && <div className='mt-1'>{dates}</div>}
    {active && <div className='mt-2'>
      <div className='flex items-baseline justify-between gap-2'>
        <h3 className='text-[13px] font-semibold text-[#514941]'>Условия акции</h3>
        {dates}
      </div>
      <dl className='mt-0.5 space-y-0.5 text-[13px] text-[#514941]'>
        {(['supglass', 'samsung60'] as const).map(product => <div key={product} className='flex justify-between gap-2'>
          <dt>{retailPromoProductLabels[product]}</dt>
          <dd className='shrink-0 tabular-nums'>{money.format(retailPromoUnitBonus[product])} ₽ за шт.</dd>
        </div>)}
      </dl>
    </div>}
    <div className='mt-2 space-y-1.5 rounded-lg border border-[#e8d9ca] bg-[#f7ede3] px-3 py-2 text-[13px] text-[#514941]'>
      <div className='flex flex-wrap items-baseline justify-between gap-x-2 gap-y-1'>
        <h3 className='text-sm font-bold text-[#252c30]'>Мои продажи по акции</h3>
        {newInView > 0 && <span className='rounded-md bg-[#f0dbc8] px-1.5 py-0.5 text-[11px] leading-4 font-semibold text-[#754725]'>{newInView === 1 ? 'Новая продажа' : 'Новые продажи'}</span>}
      </div>
      {total?.details && <PayrollRetailPromoBreakdown lines={total.details} showAmounts={false} className='space-y-1' />}
      {!hasTotal && readState === 'ready' && <p>Пока нет продаж по акции</p>}
      {!hasTotal && readState !== 'ready' && (live || readState === 'loading')
        && <p>{live ? 'По последней проверке продаж по акции нет' : 'Проверяем продажи…'}</p>}
      {stale && <div className='flex flex-wrap items-center justify-between gap-x-2'>
        <p>Данные не обновились.{live ? ` Последняя проверка ${date.format(new Date(live.checkedAt))} МСК.`
          : booked?.through ? ` Последние данные по ${day.format(new Date(booked.through + 'T12:00:00Z'))}.` : ''}</p>
        <button type='button' className='min-h-11 font-semibold text-[#754725] underline underline-offset-2' onClick={promo?.retry}>Обновить бонус</button>
      </div>}
    </div>
  </section>;
}

function PromoAmount({ amount, pulse }: { amount: number; pulse?: number }) {
  return <strong className='relative ml-auto shrink-0 whitespace-nowrap text-lg leading-tight text-[#754725] tabular-nums'>
    <span className='sr-only'>Общий бонус по акции </span>
    <span key={pulse ?? 0} className={pulse ? 'employee-retail-sale-amount' : undefined}>{money.format(amount)} ₽</span>
    {pulse && <span key={`coin-${pulse}`} aria-hidden='true' className='employee-retail-sale-coin'>₽</span>}
  </strong>;
}
