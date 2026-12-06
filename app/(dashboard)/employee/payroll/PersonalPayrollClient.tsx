'use client';
import Link from 'next/link';
import { EmployeeNavigation } from '@/components/EmployeeNavigation';
import { useEmployeePreview } from '@/components/EmployeePreviewProvider';
import { useEffect, useRef, useState } from 'react';
import { employeePaidPayrollMonths, employeePayrollErrorNotice, employeePayrollMonths, type EmployeePayrollView as Salary } from '@/lib/employee-payroll-view';
import { employeeMonthlySalaryLabel, employeeRetailPromoLabel } from '@/lib/employee-payroll-estimate';
import { EmployeePayrollAccessError, loadEmployeePayroll } from '@/lib/employee-payroll-load';
import { useEmployeePayrollMonth } from '@/components/useEmployeePayrollMonth';
import { useEmployeePayrollSnapshots } from '@/components/EmployeePayrollSnapshots';
import { useEmployeeRetailPromo } from '@/components/EmployeeRetailPromoProvider';
import { EmployeeActionReminder } from '@/components/workday/EmployeeActionReminder';
import { beginEmployeeOperation, useEmployeePeriodView } from '@/components/EmployeeOperationAudit';
import { EmployeeRetailPromoCard } from './EmployeeRetailPromoCard';
import { PersonalPaidPayroll } from './PersonalPaidPayroll';
import { employeeRetailPromoTotal } from '@/lib/payroll-retail-promo-live-view';
import { retailPromoPeriodDates } from '@/lib/payroll-retail-promo-period';

const money = (value: number) => new Intl.NumberFormat('ru-RU', { maximumFractionDigits: 2 }).format(value);
const promoMonth = retailPromoPeriodDates.from.slice(0, 7);
const monthTitle = (period: string) => new Intl.DateTimeFormat('ru-RU', { month: 'long', year: 'numeric', timeZone: 'UTC' }).format(new Date(`${period}-01T12:00:00Z`));
const payrollMonthName = new Intl.DateTimeFormat('ru-RU', { month: 'long', timeZone: 'UTC' });
const advanceDebtLabel = 'Остаток долга по авансу';
const payoutCardClass = 'relative overflow-hidden rounded-[24px] border border-[#e4ddd3] bg-gradient-to-br from-[#ffffff] via-[#faf7f2] to-[#f2e9df] px-5 pb-5 pt-5 text-[#252c30] shadow-[0_8px_24px_rgba(74,55,40,0.08)]';
const payoutAmountClass = 'mb-4 mt-2 whitespace-nowrap text-[40px] font-bold leading-none tracking-tight tabular-nums';
const payoutFooterClass = 'flex flex-wrap items-center justify-between gap-x-2 gap-y-2 border-t border-[#ded5ca] pt-3 text-xs';
const payoutStatusClass = 'rounded-full bg-[#eee1d4] px-2.5 py-1 font-semibold text-[#8a5739]';
const paymentsCardClass = 'rounded-[22px] border border-[#e5ded4] bg-white px-4 py-4 shadow-sm';
const paymentsHeadingClass = 'mb-3 text-base font-bold text-[#24282d]';
const paymentRowClass = 'flex items-baseline justify-between gap-3 text-sm';
const paymentAmountClass = 'whitespace-nowrap text-base tabular-nums';

export function PersonalPayrollClient({ currentMonth, initialSalary = null, embedded = false, onOpenReminder, paidHistory = false, retailPromoParticipant = false }: { currentMonth: string; initialSalary?: Salary | null; embedded?: boolean; onOpenReminder?: () => void; paidHistory?: boolean; retailPromoParticipant?: boolean }) {
  const preview = useEmployeePreview();
  const request = preview?.request ?? fetch;
  const actionHref = (href:string) => {
    if(!preview)return href;
    const url=new URL(href,'https://preview.invalid');
    if(url.pathname==='/employee/payroll/day-reviews')return preview.href('/employee/payroll')+'&dayReview='+encodeURIComponent(url.searchParams.get('month')??currentMonth);
    if(url.searchParams.get('tab')==='schedule')return preview.href('/employee?tab=schedule')+(url.searchParams.get('date')?'&date='+encodeURIComponent(url.searchParams.get('date')!):'');
    return preview.href('/employee');
  };
  const activeMonth = useEmployeePayrollMonth(currentMonth);
  const months = paidHistory ? employeePaidPayrollMonths(activeMonth) : employeePayrollMonths(activeMonth);
  const [lastClosed, setLastClosed] = useState<{ current: string; month: string } | null>(null);
  const defaultMonth = paidHistory && lastClosed?.current === activeMonth ? lastClosed.month : months[0];
  const [selectedMonth, setSelectedMonth] = useState<string | null>(null);
  const automaticallySelectPaidMonth = paidHistory && selectedMonth === null;
  const month = selectedMonth && months.includes(selectedMonth) ? selectedMonth : defaultMonth;
  const useCurrentCardStyle = month >= '2026-11';
  const confirmedPaymentRowClass = useCurrentCardStyle ? paymentRowClass : undefined;
  const confirmedPaymentAmountClass = useCurrentCardStyle ? paymentAmountClass : undefined;
  const payrollDate = new Date(`${month}-01T12:00:00Z`);
  useEmployeePeriodView('payroll_view', month);
  const store = useEmployeePayrollSnapshots();
  const remember = store?.remember, clear = store?.clear;
  const [loaded, setSalary] = useState<Salary | null>(initialSalary);
  const salary = store?.values.get(month) ?? (loaded?.month === month ? loaded : null);
  const monthlySalary = salary?.state === 'current_estimate' && salary.earnings?.length === 1
    && salary.earnings[0].label === employeeMonthlySalaryLabel;
  const promoEarning = salary?.state === 'current_estimate'
    ? salary.earnings?.find(row => row.label === employeeRetailPromoLabel)
    : undefined;
  const promo = useEmployeeRetailPromo();
  const livePromo = retailPromoParticipant && month === promoMonth && salary?.state !== 'confirmed' ? promo?.live : undefined;
  const verifiedPromoThrough = retailPromoParticipant && month === promoMonth && salary?.state === 'current_estimate'
    ? salary.verifiedThrough : undefined;
  const bookedPromo = promoEarning || verifiedPromoThrough
    ? { amount: promoEarning?.amount ?? 0, details: salary?.retailPromoBreakdown, through: salary?.verifiedThrough }
    : salary?.state === 'confirmed' && salary.retailPromoBonus !== undefined
      ? { amount: salary.retailPromoBonus, details: salary.retailPromoBreakdown } : undefined;
  const promoTotal = employeeRetailPromoTotal(bookedPromo, livePromo?.postings ?? []);
  const cardTotal = livePromo?.receiptPreview?.length
    ? employeeRetailPromoTotal(bookedPromo, [...livePromo.postings, ...livePromo.receiptPreview])
    : promoTotal;
  const bookedPromoAmount = promoEarning?.amount ?? 0;
  const promoAmount = verifiedPromoThrough && promoTotal ? promoTotal.amount : bookedPromoAmount;
  const livePromoAdjustment = promoAmount - bookedPromoAmount;
  const hasNewPromoPostings = !!verifiedPromoThrough && !!livePromo?.postings.some(row => row.postedDay > verifiedPromoThrough);
  const adjustedAccrued = (salary?.estimatedAccrued ?? 0) + livePromoAdjustment;
  const hasAdvance = salary?.state === 'current_estimate' && (salary.savedAdvance ?? 0) > 0;
  const earlierAdvance = salary?.state === 'current_estimate' && !salary.accrualOnly ? salary.creditedFromEarlier : undefined;
  const confirmedDebt = salary?.state === 'unavailable' ? salary.remainingAdvanceDebt
    : salary?.accrualOnly ? salary.creditedFromEarlier : undefined;
  const balance = salary?.state === 'current_estimate'
    ? adjustedAccrued - (salary.savedAdvance ?? 0) - (earlierAdvance ?? 0) : 0;
  const employeeEstimate = earlierAdvance ? Math.max(0, balance) : adjustedAccrued;
  const debtRemaining = Math.min(earlierAdvance ?? 0, Math.max(0, -balance));
  const debtApplied = (earlierAdvance ?? 0) - debtRemaining;
  const through = salary?.verifiedThrough && new Intl.DateTimeFormat('ru-RU', {
    day: 'numeric', month: 'long', timeZone: 'UTC',
  }).format(new Date(salary.verifiedThrough + 'T12:00:00Z'));
  const [updating, setUpdating] = useState(true);
  const lastStarted = useRef(0);
  const [error, setError] = useState('');
  const errorNotice = employeePayrollErrorNotice(salary, error);
  const [refresh, setRefresh] = useState(0);
  const needsRetry = !updating && (!!error || salary?.state === 'unavailable'
    || salary?.sourceFallback
    || (salary?.state === 'confirmed' && !salary.confirmedAdvanceDebt && (salary.paid == null || salary.remaining == null)));
  useEffect(() => {
    const controller = new AbortController();
    const finishAudit = beginEmployeeOperation('payroll_load', {disabled:!!preview,period:month});
    lastStarted.current = Date.now();
    setUpdating(true); setError('');
    void loadEmployeePayroll({ month, request, signal: controller.signal, hasSaved: !!salary && salary.state !== 'requires_action',
      onStored: result => { setSalary(result); remember?.(result, months); },
    })
      .then(async result => {
        if (controller.signal.aborted) return;
        setSalary(result); remember?.(result, months);
        const unavailable = result.state === 'unavailable' && !result.awaitingFirstEstimate;
        finishAudit(unavailable ? 'failed' : 'completed', unavailable ? 'unavailable' : undefined);
        if (automaticallySelectPaidMonth && month === months[0] && result.remaining !== 0) {
          const previous = await loadEmployeePayroll({ month: months[1], request, signal: controller.signal, hasSaved: false, onStored: () => {} })
            .catch(() => null);
          if (!controller.signal.aborted && previous?.state === 'confirmed' && previous.remaining === 0) {
            setSalary(previous); remember?.(previous, months);
            setLastClosed({ current: activeMonth, month: previous.month });
          }
        }
      }).catch(cause => { if (!controller.signal.aborted) {
        if (cause instanceof EmployeePayrollAccessError) { clear?.(); setSalary(null); }
        finishAudit('failed', navigator.onLine ? 'request' : 'network');
        setError(cause instanceof Error ? cause.message : 'Не удалось обновить расчёт. Попробуйте ещё раз.');
      } })
      .finally(() => { if (!controller.signal.aborted) setUpdating(false); });
    return () => controller.abort();
  }, [month, refresh, request, remember, clear, activeMonth, embedded, automaticallySelectPaidMonth]);
  useEffect(() => {
    const onVisible = () => { if (document.visibilityState === 'visible' && Date.now() - lastStarted.current >= 30000) {
      if (paidHistory) setLastClosed(null);
      setRefresh(value => value + 1);
    } };
    document.addEventListener('visibilitychange', onVisible);
    window.addEventListener('pageshow', onVisible);
    window.addEventListener('focus', onVisible);
    return () => {
      document.removeEventListener('visibilitychange', onVisible);
      window.removeEventListener('pageshow', onVisible);
      window.removeEventListener('focus', onVisible);
    };
  }, [paidHistory]);
  const awaitingVerifiedEstimate = month === activeMonth
    && (salary?.state === 'current_estimate' && !!salary.sourceFallback || !!salary?.awaitingFirstEstimate);
  useEffect(() => {
    if ((!awaitingVerifiedEstimate && !hasNewPromoPostings) || updating) return;
    const timer = window.setTimeout(() => {
      if (document.visibilityState === 'visible') setRefresh(value => value + 1);
    }, 60_000);
    return () => window.clearTimeout(timer);
  }, [awaitingVerifiedEstimate, hasNewPromoPostings, updating, month]);
  const confirmedDebtCard = confirmedDebt && <section className='salary-breakdown' aria-label='Долг по авансу'>
    <h2>Выплаты</h2>
    <div><span>Долг по авансу<small>Будет учтён в декабрьских выплатах</small></span><strong>{money(confirmedDebt)} ₽</strong></div>
  </section>;
  return <div className='salary-content personal-payroll-content'>
    <EmployeeActionReminder view='payroll' onOpen={onOpenReminder} />
    <div className='salary-heading'><h1>Моя зарплата</h1><label className='salary-month-picker'>
      <span className='sr-only'>Месяц зарплаты</span><select value={month} onChange={event => { setError(''); setSelectedMonth(paidHistory ? event.target.value : event.target.value === activeMonth ? null : event.target.value); }} className='min-h-11 max-w-[190px] rounded-xl border border-[#e5e2da] bg-transparent px-2 font-semibold'>
        {months.map(period => <option key={period} value={period}>{monthTitle(period)}</option>)}
      </select>
    </label></div>
    <EmployeeRetailPromoCard participant={retailPromoParticipant} month={month} booked={bookedPromo} total={cardTotal} final={salary?.state === 'confirmed'} canAcknowledge={!!salary || !updating} />
    <div aria-live='polite' aria-busy={updating}>
      {errorNotice && <p role='alert' className='mb-3 text-sm text-amber-900'>{errorNotice}</p>}
      {!salary ? !error && <p className='py-8 text-base'>Обновляем расчёт…</p>
        : salary.state === 'requires_action' ? <section className='salary-breakdown rounded-[22px] border border-[#e5e2da] bg-white p-5'><h2 className='text-xl font-bold'>{salary.action!.title}</h2><p className='my-4 text-base leading-relaxed text-[#60636a]'>{salary.action!.message}</p><Link href={actionHref(salary.action!.href)} onClick={() => { if (salary.action?.kind === 'start' || salary.action?.kind === 'finish') onOpenReminder?.(); }} className='flex min-h-[50px] items-center justify-center rounded-[14px] bg-[#272b30] px-4 font-semibold text-white'>{salary.action!.label}</Link></section>
        : salary.state === 'unavailable' ? <>
          {!errorNotice && <div className='salary-hero pwa-review-task'><p>{salary.awaitingFirstEstimate
            ? `Первый расчёт за ${payrollMonthName.format(payrollDate)} ещё не готов.`
            : 'Расчёт временно недоступен.'}</p></div>}
          {confirmedDebtCard}
        </>
        : paidHistory && salary.state === 'confirmed' && salary.receipts ? <PersonalPaidPayroll salary={salary} />
        : salary.state === 'confirmed' && salary.creditedToNextMonth ? <section aria-label='Доплата и долг' className={payoutCardClass}>
          <p className='text-sm font-semibold text-[#67645f]'>К доплате за {payrollMonthName.format(payrollDate)}</p>
          <p className={payoutAmountClass}>{money(salary.remaining!)} <span className='text-[25px] text-[#67645f]'>₽</span></p>
          <dl className='text-sm tabular-nums'>
            {salary.paymentBasis === 'statement' && salary.paid != null && <div className='flex justify-between gap-3'>
              <dt>Учтено за {payrollMonthName.format(payrollDate)}</dt>
              <dd className='whitespace-nowrap font-semibold'>{money(salary.paid)} ₽</dd>
            </div>}
            <div className='flex items-baseline justify-between gap-3'>
              <dt>{advanceDebtLabel}
                <small className='mt-1 block text-xs text-[#67645f]'>Будет учтён в {month.endsWith('-11') ? 'декабре' : 'следующем месяце'}</small></dt>
              <dd className='whitespace-nowrap font-semibold'>{money(salary.creditedToNextMonth)} ₽</dd>
            </div>
          </dl>
          <div className={`${payoutFooterClass} mt-3`}>
            <span className={payoutStatusClass}>{salary.sourceFallback ? 'Последняя проверенная сумма' : 'Подтверждённая сумма'}{updating && <span> · Обновляется…</span>}</span>
            {salary.sourceFallback && salary.checkedAt && <span className='text-[#756f68]'>Выплаты проверены {new Intl.DateTimeFormat('ru-RU', { day: 'numeric', month: 'long', hour: '2-digit', minute: '2-digit', timeZone: 'Europe/Moscow' }).format(new Date(salary.checkedAt))}</span>}
          </div>
        </section>
        : salary.state === 'current_estimate' ? <div className='space-y-3'>
          <section aria-label={monthlySalary ? 'Оклад за месяц' : earlierAdvance ? 'К выплате сейчас' : 'Начисленная зарплата'} className={payoutCardClass}>
            <p className='text-sm font-semibold text-[#67645f]'>{monthlySalary ? 'Оклад за месяц' : earlierAdvance ? 'К выплате сейчас' : 'Начислено за месяц'}</p>
            {!monthlySalary && !earlierAdvance && !salary.daysUnmarked && !promoEarning && promoAmount === 0 && salary.earnings?.length === 1 && <p className='mt-1 text-xs text-[#756f68]'>{salary.earnings[0].label}</p>}
            <p className={payoutAmountClass}>{!monthlySalary && !(earlierAdvance && employeeEstimate === 0) ? '≈ ' : ''}{money(employeeEstimate!)} <span className='text-[25px] text-[#67645f]'>₽</span></p>
            {!!earlierAdvance && <dl className='space-y-2 text-sm tabular-nums'>
              <div className='flex items-baseline justify-between gap-3'>
                <dt>Начислено
                  {debtApplied > 0 && <small className='mt-1 block text-xs text-[#67645f]'>{debtApplied === adjustedAccrued
                    ? 'Вся сумма идёт в счёт долга.' : `В счёт долга идёт около ${money(debtApplied)} ₽.`}</small>}
                </dt>
                <dd className='whitespace-nowrap font-semibold'>≈ {money(adjustedAccrued)} ₽</dd>
              </div>
              {debtRemaining > 0 && <div className='flex justify-between gap-3'><dt>{advanceDebtLabel}</dt><dd className='whitespace-nowrap font-semibold'>≈ {money(debtRemaining)} ₽</dd></div>}
            </dl>}
            <div className={`${payoutFooterClass}${earlierAdvance ? ' mt-3' : ''}`}>
              <span className={payoutStatusClass}>{monthlySalary ? 'До утверждения ведомости' : salary.sourceFallback ? 'Последний проверенный расчёт' : 'Предварительный расчёт'}{updating && <span> · Обновляется…</span>}</span>
              {through && <span className='text-[#756f68]'>{livePromoAdjustment !== 0 ? 'Основной расчёт по' : 'Продажи по'} {through}</span>}
            </div>
          </section>
          {confirmedDebtCard}
          {(salary.daysUnmarked || (salary.earnings?.length ?? 0) > 1 || promoAmount !== 0) && <section className='rounded-[20px] border border-[#e5ded4] bg-white px-4 py-3.5 shadow-sm'>
            <h2 className='text-sm font-bold'>{promoEarning || promoAmount !== 0 ? 'Состав зарплаты' : 'Из чего складывается'}</h2>
            {promoAmount !== 0 && <div className='mt-3 flex justify-between gap-3 border-t border-[#eee8e1] pt-3 text-sm font-semibold text-[#754725]'>
              <span>Бонус по акции</span>
              <strong className='whitespace-nowrap'>{money(promoAmount)} ₽</strong>
            </div>}
            {salary.daysUnmarked && <div className='mt-3 flex justify-between gap-3 border-t border-[#eee8e1] pt-3 text-sm'><span>Выходы</span><strong>Не отмечены</strong></div>}
            {salary.earnings?.filter(row => row !== promoEarning).map(row => <div className='mt-3 flex justify-between gap-3 border-t border-[#eee8e1] pt-3 text-sm' key={row.label}>
              <span>{row.label}</span>
              <strong className='whitespace-nowrap'>≈ {money(row.amount)} ₽</strong>
            </div>)}
            {salary.daysUnmarked && <p className='mt-3 border-t border-[#e5e2da] pt-3 text-[14px] leading-[1.45] text-[#50585c]'>Заполняйте график в календаре. Каждый выход подтверждайте QR-кодом в начале смены и отмечайте её завершение в приложении.</p>}
          </section>}
          {hasAdvance && <section aria-label='Выплаты' className={paymentsCardClass}>
            <h2 className={paymentsHeadingClass}>Выплаты</h2>
            <div className={paymentRowClass}><span>Получено авансом</span><strong className={paymentAmountClass}>{money(salary.savedAdvance!)} ₽</strong></div>
            {!earlierAdvance && <div className='mt-3 flex items-center justify-between gap-3 rounded-xl bg-[#f8f1eb] px-3 py-3'>
              <div><span className='block text-sm font-semibold'>{balance < 0 ? 'Аванс больше начислений на' : balance === 0 ? 'Аванс равен начислениям' : 'Начислено за вычетом аванса'}</span></div>
              {balance !== 0 && <strong className={'whitespace-nowrap text-[19px] font-bold tabular-nums ' + (balance < 0 ? 'text-[#9b4039]' : '')}>≈ {money(Math.abs(balance))} ₽</strong>}
            </div>}
          </section>}
        </div> : <div className={useCurrentCardStyle ? 'space-y-3' : undefined}>
          <section className={useCurrentCardStyle ? payoutCardClass : 'salary-hero pwa-review-task'} aria-label='Начисленная зарплата'>
            <p className={useCurrentCardStyle ? 'text-sm font-semibold text-[#67645f]' : undefined}>Начислено за месяц</p>
            <div className={useCurrentCardStyle ? payoutAmountClass : 'salary-total'}>
              {money(salary.accrued!)} <span className={useCurrentCardStyle ? 'text-[25px] text-[#67645f]' : undefined}>₽</span>
            </div>
            <div className={useCurrentCardStyle ? payoutFooterClass : 'salary-status'}>
              <span className={useCurrentCardStyle ? payoutStatusClass : undefined}>
                {salary.sourceFallback ? 'Последняя проверенная сумма' : 'Подтверждённая сумма'}{updating && <span className='text-slate-500'> · Обновляется…</span>}
              </span>
              {through && <p className={useCurrentCardStyle ? 'text-[#756f68]' : 'salary-through'}>Продажи по {through}</p>}
              {salary.sourceFallback && salary.checkedAt && <p className={useCurrentCardStyle ? 'text-[#756f68]' : 'salary-through'}>Выплаты проверены {new Intl.DateTimeFormat('ru-RU', { day: 'numeric', month: 'long', hour: '2-digit', minute: '2-digit', timeZone: 'Europe/Moscow' }).format(new Date(salary.checkedAt))}</p>}
            </div>
          </section>
          <section className={useCurrentCardStyle ? `${paymentsCardClass} space-y-3` : 'salary-breakdown'} aria-label='Выплата зарплаты'>
            <h2 className={useCurrentCardStyle ? paymentsHeadingClass : undefined}>Выплаты</h2>
            {salary.confirmedAdvanceDebt ? <div className={confirmedPaymentRowClass}>
              <span>Долг по авансу за {payrollMonthName.format(payrollDate)}</span>
              <strong className={confirmedPaymentAmountClass}>{money(salary.confirmedAdvanceDebt)} ₽</strong>
            </div> : <>
              <div className={confirmedPaymentRowClass}>
                <span>Уже получено</span>
                <strong className={confirmedPaymentAmountClass}>{salary.paid == null ? 'Проверяется' : `${money(salary.paid)} ₽`}</strong>
              </div>
              {!!salary.creditedFromEarlier && <div className={confirmedPaymentRowClass}>
                <span>Учтено из ранее выданного</span>
                <strong className={confirmedPaymentAmountClass}>{money(salary.creditedFromEarlier)} ₽</strong>
              </div>}
              {!!salary.remainingAdvanceDebt && <div className={confirmedPaymentRowClass}>
                <span>Осталось зачесть</span>
                <strong className={confirmedPaymentAmountClass}>{money(salary.remainingAdvanceDebt)} ₽</strong>
              </div>}
              <div className={confirmedPaymentRowClass}>
                <span>Осталось получить</span>
                <strong className={confirmedPaymentAmountClass}>{salary.remaining == null ? 'Проверяется' : `${money(salary.remaining)} ₽`}</strong>
              </div>
            </>}
          </section>
        </div>}
    </div>
    {needsRetry && <button type='button' onClick={() => setRefresh(value => value + 1)} className='mt-4 min-h-11 rounded-xl border border-[#e5e2da] px-5 text-base font-semibold'>Повторить</button>}
    {!embedded && <EmployeeNavigation active='payroll' payrollEnabled />}
  </div>;
}
