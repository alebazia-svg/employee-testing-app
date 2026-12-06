'use client';
import { FILM_TRAINEE_NAME, timurNovemberAdvanceSplit } from '@/lib/payroll-trainee';
import type { ZalinaAgreementRead } from '@/lib/payroll-zalina-agreement';
import { useEffect, useRef, useState } from 'react';
import { buildEmployeePaymentPlan, cashPayrollAccrualMinor, monthlyPayrollRemainingMinor,
  nextPayrollDate, payrollPayoutForSlot, type PayrollPlanInput } from '@/lib/payroll-upcoming-plan';
import { isDianaPercentOnly } from '@/lib/payroll-calculation-engine';
import { MUHAMED_PAYROLL_NAME, muhamedCurrentMonthIssue } from '@/lib/payroll-payment-breakdown';
import { MUHAMED_SPLIT_FROM, muhamedDayRate } from '@/lib/payroll-muhamed-schedule';
import type { AdminPayrollSettlement, SavedAdminPayrollPayments } from '@/lib/payroll-settlement-archive';
import { paymentCardSummary, payrollPlanSource } from '@/lib/payroll-payment-summary';
export { paymentCardSummary } from '@/lib/payroll-payment-summary';

export type Evidence = AdminPayrollSettlement;
export type PayrollPaymentRead = ReturnType<typeof usePayrollPaymentEvidence>;
const money = (value: number) => new Intl.NumberFormat('ru-RU', { style: 'currency', currency: 'RUB' }).format(value);
const date = (value: string) => value.split('-').reverse().join('.');
const payoutMoney = (value: number) => `${value.toLocaleString('ru-RU', { maximumFractionDigits: 2 })} ₽`;
const payrollDay = new Intl.DateTimeFormat('ru-RU', {day: 'numeric', month: 'long', timeZone: 'UTC'});
const payrollMonth = new Intl.DateTimeFormat('ru-RU', {month: 'long', timeZone: 'UTC'});
const dayLabel = (day: string) => payrollDay.format(new Date(`${day}T12:00:00Z`));
const settlementErrors = {
  cash: 'Не удалось загрузить расходники из 1С.',
  accruals: 'Не удалось сверить начисления и выдачи в 1С.',
  balances: 'Не удалось загрузить остатки зарплаты из 1С.',
};
export function usePayrollPaymentEvidence(periodKey: string | null, initial?: SavedAdminPayrollPayments) {
  const [data, setData] = useState<Evidence | null>(initial?.evidence ?? null);
  const lastRead = useRef<Evidence | null>(initial?.evidence ?? null);
  const [savedPlan, setSavedPlan] = useState(initial?.approvedPlan);
  const [result, setResult] = useState<{ period: string; revision: number; error: string } | null>(null);
  const [archiveAction, setArchiveAction] = useState<{ period: string; busy: boolean; message?: string } | null>(null);
  const [retry, setRetry] = useState({ revision: 0, forcePeriod: '' });
  useEffect(() => {
    if (!periodKey) return;
    const refresh = () => { if (document.visibilityState === 'visible') setRetry(x => ({ revision: x.revision + 1, forcePeriod: '' })); };
    const timer = window.setInterval(refresh, 5 * 60 * 1000);
    window.addEventListener('focus', refresh);
    return () => { window.clearInterval(timer); window.removeEventListener('focus', refresh); };
  }, [periodKey]);
  useEffect(() => {
    const controller = new AbortController();
    if (!periodKey) return () => controller.abort();
    const endpoint = `/api/admin/payroll/settlement?period=${encodeURIComponent(periodKey)}`;
    const request = async <T,>(url: string): Promise<T> => {
      const response = await fetch(url, { signal: controller.signal, cache: 'no-store' });
      if (response.status === 401 || response.status === 403) throw new Error('SESSION_EXPIRED');
      const body = await response.json();
      if (!response.ok) throw new Error(body.source);
      return body as T;
    };
    const publish = (evidence: Evidence | null) => {
      lastRead.current = evidence;
      setData(evidence);
    };
    const load = async () => {
      if (lastRead.current?.periodKey !== periodKey) {
        try {
          const saved = await request<SavedAdminPayrollPayments>(`${endpoint}&snapshot=stored`);
          if (controller.signal.aborted) return;
          setSavedPlan(saved.approvedPlan?.periodKey === periodKey ? saved.approvedPlan : undefined);
          if (saved.evidence?.periodKey === periodKey) publish(saved.evidence);
        } catch (caught) {
          if (caught instanceof Error && caught.message === 'SESSION_EXPIRED') throw caught;
        }
      }
      if (controller.signal.aborted) return;
      const evidence = await request<Evidence>(`${endpoint}${retry.forcePeriod === periodKey ? '&refresh=1' : ''}`);
      if (controller.signal.aborted) return;
      if (evidence.periodKey !== periodKey) throw new Error('WRONG_PERIOD');
      publish(evidence);
      setResult({ period: periodKey, revision: retry.revision, error: '' });
    };
    void load().catch(error => {
      if (controller.signal.aborted) return;
      const code = error instanceof Error ? error.message : '';
      const reason = Object.hasOwn(settlementErrors, code) ? settlementErrors[code as keyof typeof settlementErrors]
        : 'Выплаты из 1С сейчас недоступны.';
      if (code === 'SESSION_EXPIRED') {
        publish(null);
        setSavedPlan(undefined);
      }
      setResult({ period: periodKey, revision: retry.revision, error: code === 'SESSION_EXPIRED'
        ? 'Вход в портал истёк или нет доступа. Обновите страницу и войдите снова.'
        : `${reason} Нажмите «Обновить выплаты», чтобы повторить проверку.` });
    });
    return () => controller.abort();
  }, [periodKey, retry]);
  async function archivePayments() {
    if (!periodKey || archiveAction?.busy) return;
    setArchiveAction({ period: periodKey, busy: true });
    try {
      const response = await fetch(`/api/admin/payroll/settlement?period=${encodeURIComponent(periodKey)}`, { method: 'POST' });
      const result = await response.json();
      if (!response.ok) {
        const blocked = Array.isArray(result.blocked) ? result.blocked.join(', ') : '';
        throw Error(blocked ? `${result.error} К сверке: ${blocked}.` : result.error || 'Не удалось сохранить сверку.');
      }
      setRetry(x => ({ revision: x.revision + 1, forcePeriod: '' }));
      setArchiveAction(null);
    } catch (caught) {
      setArchiveAction({ period: periodKey, busy: false, message: caught instanceof Error ? caught.message : 'Не удалось сохранить сверку.' });
    }
  }

  const error = result?.period === periodKey && result?.revision === retry.revision ? result.error : '';
  const loading = Boolean(periodKey && (result?.period !== periodKey || result.revision !== retry.revision));
  return { data: data?.periodKey === periodKey ? data : null,
    savedPlan: savedPlan?.periodKey === periodKey ? savedPlan : undefined, error, loading,
    retry: () => setRetry(x => ({ revision: x.revision + 1, forcePeriod: periodKey ?? '' })),
    archivePayments, archiveAction: archiveAction?.period === periodKey ? archiveAction : null };
}

export function PayrollMuhamedMonth({ periodKey, plan, workedDays, through, read, summary }: {
  periodKey: string;
  plan?: Omit<PayrollPlanInput, 'documents'>;
  workedDays?: number | null;
  through?: string;
  read: Pick<PayrollPaymentRead, 'data' | 'error'>;
  summary: ReturnType<typeof paymentCardSummary>;
}) {
  const month = payrollMonth.format(new Date(`${periodKey}-01T12:00:00Z`));
  const cash = read.data?.periodKey === periodKey ? read.data.cash : undefined;
  const paymentsComplete = Boolean(summary && !summary.unassigned && !summary.reconciliationIssue && cash);
  const payout = plan && cash
    ? buildEmployeePaymentPlan({ ...plan, ...payrollPlanSource(summary) }, periodKey, read.data?.agreement ?? null, cash.dateTo)
    : null;
  const remaining = paymentsComplete && payout && payout.midMonth?.amount !== null ? monthlyPayrollRemainingMinor(payout) : null;
  const totalPaid = paymentsComplete && summary ? payoutMoney(summary.periodPaid) : 'Проверяется';
  const firstDate = nextPayrollDate(periodKey, 1);
  const midDate = `${periodKey}-16`;
  const mid = payout?.midMonth;
  const midAmount = paymentsComplete && payout ? payrollPayoutForSlot(payout, 'midMonth') : null;
  const firstAmount = paymentsComplete && payout ? payrollPayoutForSlot(payout, 'first') : null;
  const dates = [
    { day: midDate, label: `Выходы за ${month}`, paid: mid?.paid ?? 0,
      amount: midAmount, note: mid?.amount === null ? mid.basis : undefined },
    { day: firstDate, label: `Остаток за ${month}`, paid: payout?.firstPaid ?? 0, amount: firstAmount,
      note: payout?.firstIsForecast ? `После выдачи ${dayLabel(midDate)}` : undefined },
  ];
  return <section aria-label={`Расчёт за ${month}`} className='mt-4 space-y-3'>
    {read.error && cash && <p role='status' className='text-xs text-amber-900'>Не удалось обновить выплаты. Показаны последние данные.</p>}
    <dl className='grid grid-cols-2 gap-2 text-sm sm:grid-cols-3'>
      <div className='col-span-2 rounded-xl border border-emerald-200 bg-emerald-50 px-3 py-2 sm:col-span-1'>
        <dt className='text-xs font-semibold text-emerald-800'>Начислено за {month}</dt>
        <dd className='mt-1 text-xl font-bold tabular-nums'>{plan ? payoutMoney(plan.grossPay) : 'Нет расчёта'}</dd>
        {plan && typeof workedDays === 'number' && <dd className='mt-1 text-xs text-slate-600'>
          {workedDays} вых. × {payoutMoney(muhamedDayRate(periodKey))}
          {through && !plan.approvedAccrual && ` · по ${dayLabel(through)}`}
        </dd>}
      </div>
      <div className='rounded-xl border border-slate-200 bg-slate-50 px-3 py-2'>
        <dt className='text-xs font-semibold text-slate-600'>Выдано по 1С</dt>
        <dd className='mt-1 font-bold tabular-nums'>{totalPaid}</dd>
      </div>
      <div className='rounded-xl border border-[#eadbcf] bg-[#faf3ed] px-3 py-2'>
        <dt className='text-xs font-semibold text-[#70472e]'>К выдаче за {month}</dt>
        <dd className='mt-1 font-bold tabular-nums'>{remaining === null ? 'Проверяется' : payoutMoney(remaining / 100)}</dd>
      </div>
    </dl>
    {payout && <ul className='divide-y divide-slate-100 rounded-xl border border-slate-200 px-3 text-sm' aria-label='Даты выплат'>
      {dates.map(item => <li key={item.day} className='flex flex-wrap justify-between gap-2 py-2'>
        <div><span className='font-semibold'>{dayLabel(item.day)}</span> <span className='text-slate-600'>· {item.label}</span>
          {item.note && <p className='text-xs text-slate-500'>{item.note}</p>}
        </div>
        <div className='text-right tabular-nums'>
          {(item.amount !== 0 || !item.paid) && <strong>{item.amount === null ? 'Сумма уточняется' : payoutMoney(item.amount / 100)}</strong>}
          {item.paid > 0 && <p className='text-xs text-slate-600'>Выдано {payoutMoney(item.paid / 100)}</p>}
        </div>
      </li>)}
    </ul>}
  </section>;
}

export default function PayrollPaymentEvidence({ periodKey, employee, names, read, plan }: { periodKey: string; employee: string; names: string[]; read: Pick<PayrollPaymentRead, 'data' | 'error' | 'retry'>; plan?: Omit<PayrollPlanInput, 'documents'> }) {
  const { data, error } = read;
  if (error && !data) return <section role='status' className='rounded-xl border border-amber-200 p-4'><p>{error}</p><button data-payroll-read-action type='button' className='mt-3 underline' onClick={read.retry}>Повторить проверку</button></section>;
  if (!data || data.periodKey !== periodKey) return <p role='status' className='p-4'>Проверяем выплаты в 1С…</p>;
  const summary = paymentCardSummary(data, employee, names, plan);
  if (!summary) return <p className='rounded-xl border border-amber-200 p-4'>Не удалось однозначно сопоставить сотрудника с получателем в 1С. Остаток пока не подтверждён.</p>;
  const { balance, documents, monthly } = summary;
  const muhamed = employee === MUHAMED_PAYROLL_NAME && periodKey >= MUHAMED_SPLIT_FROM;
  const timurCarry = employee === FILM_TRAINEE_NAME && (periodKey === '2026-11' || periodKey === '2026-12')
    ? documents.map(timurNovemberAdvanceSplit).find(split => split !== null) : null;
  const marat = employee === 'Улубиев Марат' && periodKey >= '2026-10';
  const current = monthly ? monthly.currentDocuments.flatMap(part => documents.filter(d => d.key === part.key).map(d => ({...d,amount:part.amount}))) : documents.filter(d => summary.assignments.get(d.key)?.period === periodKey);
  const unresolved = monthly ? [] : documents.filter(d => summary.allocationIssues.has(d.key));
  const resolvedEarlier = documents.filter(d => {
    const part = summary.assignments.get(d.key);
    return part?.basis === 'reconciled' && part.period < periodKey;
  });
  const settledMaratPayout = employee === 'Улубиев Марат' && plan?.name === employee && plan.approvedAccrual
    && !summary.reconciliationIssue && !summary.unassigned && !summary.postedFirstPayout.issue
    && summary.accruedInOneC === null
    && (summary.postedFirstPayout.amount === null || Math.round(summary.postedFirstPayout.amount * 100) === balance.creditMinor)
    && balance.creditMinor > 0 && balance.creditMinor === cashPayrollAccrualMinor(plan)
    && Math.round(summary.periodPaid * 100) === balance.creditMinor
    && current.every(document => document.documentDate === `${periodKey}-25`
      && summary.assignments.get(document.key)?.advance === 0);
  const documentList = (rows: typeof documents) => <ul className='divide-y divide-slate-200'>{rows.map(d => {
      const parts = summary.assignments.get(d.key);
      const timurSplit = timurCarry ? timurNovemberAdvanceSplit(d) : null;
      return <li key={d.key} className='flex flex-wrap justify-between gap-2 py-3'><div className='min-w-0'><p>{date(d.documentDate)} · № {d.documentNumber}</p>
        {!parts && !monthly && <p className='text-sm font-medium text-amber-800'>{summary.allocationIssues.get(d.key)}</p>}
        {parts?.basis === 'inferred' && <p className='text-xs text-slate-600'>Месяц аванса определён по начислениям и выдачам</p>}
        {parts?.basis === 'reconciled' && parts.period !== periodKey && <p className='text-xs text-slate-600'>
          Учтено за {new Intl.DateTimeFormat('ru-RU', { month: 'long', year: 'numeric', timeZone: 'UTC' }).format(new Date(parts.period + '-01'))}
        </p>}
        {timurSplit && <p className='mt-1 text-sm text-slate-600'>Аванс через руководителя · {payoutMoney(timurSplit.november)} за ноябрь, {payoutMoney(timurSplit.december)} за декабрь</p>}
        {!timurSplit && (muhamed && parts?.period === periodKey && muhamedCurrentMonthIssue(d) === periodKey
          ? <p className='mt-1 text-sm'>Оплата выходов текущего месяца</p>
          : parts && (parts.days > 0 || parts.advance > 0) && <p className='mt-1 text-sm'>{parts.days > 0 ? `Выходы ${money(parts.days)} · аванс ${money(parts.advance)}` : `Аванс ${money(parts.advance)}`}</p>)}
      </div><strong className='whitespace-nowrap'>{money(d.amount)}</strong></li>;
    })}</ul>;
  return <section className='space-y-4'>
    {error && <p role='status' className='rounded-lg bg-amber-50 p-3 text-sm text-amber-900'>Показаны последние данные. {error}</p>}
    {isDianaPercentOnly(employee, periodKey) && <p className='text-sm text-slate-600'>Только проценты · без оплаты выходов.</p>}
    {summary.reconciliationIssue && unresolved.length === 0 && <p className='rounded-lg bg-amber-50 p-3 text-sm text-amber-900'>{summary.reconciliationIssue}. Обновите выплаты, чтобы повторить проверку.</p>}
    {employee === 'Тохов Астемир' && ['2026-09', '2026-10'].includes(periodKey) && <p className='rounded-lg bg-[#faf3ed] p-3 text-sm text-[#805b43]'>По договорённости: 1-го числа — 30 000 ₽ в счёт зарплаты за предыдущий месяц. Ниже показаны фактические выдачи.</p>}
    {monthly && <p className='text-sm text-slate-600'>Начислено в 1С после округления: <strong>{money(monthly.accrued)}</strong></p>}
    {timurCarry && periodKey === '2026-11' && summary.accruedInOneC !== null && <p className='rounded-lg bg-slate-50 p-3 text-sm text-slate-700'>
      Начислено в 1С {payoutMoney(summary.accruedInOneC)} · За ноябрь учтено {payoutMoney(summary.periodPaid)} · Аванс за декабрь {payoutMoney(timurCarry.december)}
    </p>}
    {timurCarry && periodKey === '2026-12' && <p className='rounded-lg bg-slate-50 p-3 text-sm text-slate-700'>
      Уже учтён аванс за декабрь {payoutMoney(timurCarry.december)}
    </p>}
    {settledMaratPayout ? <div className='rounded-lg border border-slate-200 bg-slate-50 p-3 text-sm text-slate-700'>
      <p className='font-semibold text-slate-900'>По ведомости выплачено полностью</p>
      <p className='mt-1'>К выдаче 0 ₽. Расходник на {money(balance.creditMinor / 100)} учтён. Начисление за этот месяц в 1С пока не подтверждено.</p>
    </div> : balance.creditMinor > (timurCarry?.december ?? 0) * 100 && <p className='rounded-lg bg-amber-50 p-3 text-sm text-amber-900'>Выдано больше, чем начислено в 1С: {money(balance.creditMinor / 100)}. Проверьте, внесены ли все начисления.</p>}
    <div><h3 className='font-bold'>Выдано сотруднику</h3><p className='mt-1 text-sm text-slate-500'>{marat ? 'За выбранный расчётный месяц' : 'За выбранный месяц, включая выдачи в следующем месяце'}</p></div>
    {current.length ? documentList(current) : <p className='text-sm text-slate-600'>{muhamed && !summary.unassigned && !summary.reconciliationIssue
      ? 'За этот месяц выдач в 1С пока нет.' : monthly ? 'За этот месяц ещё не получено.' : 'Выплаты за этот месяц пока не подтверждены документами.'}</p>}
    {unresolved.length > 0 && <section className='rounded-lg border border-amber-200 bg-amber-50 p-3'><h4 className='text-sm font-semibold text-amber-900' >Расходники для сверки</h4>{documentList(unresolved)}</section>}
    {resolvedEarlier.length > 0 && <details className='text-sm text-slate-600'><summary className='cursor-pointer font-semibold'>Выдачи, отнесённые к прошлым месяцам</summary>{documentList(resolvedEarlier)}</details>}
    {monthly && <details className='border-t border-slate-200 pt-3 text-sm'><summary className='cursor-pointer py-2 font-semibold'>Остаток за все месяцы</summary><div className='mt-2 space-y-2 text-slate-600'><p>За выбранный месяц: {money(monthly.remaining)}</p><p>За предыдущие месяцы: {money(monthly.olderDebt)}</p><p className='font-semibold text-slate-900'>Всего осталось: {money(balance.remainingMinor / 100)}</p><p>Выдачи без указанного месяца сначала погашают старый долг. Явно указанный месяц аванса имеет приоритет.</p></div></details>}
    {!monthly && <details className='border-t border-slate-200 pt-3 text-sm text-slate-500'><summary className='cursor-pointer py-2'>Как учтены выплаты</summary><p className='mt-2'>{muhamed
      ? 'Выдача 16-го за выходы входит в выплаченную сумму текущего месяца. На 1-е остаётся начисленное за прошлый месяц за вычетом фактических выдач.'
      : marat ? 'Обычную выдачу учитываем за месяц получения. Если в расходнике указан другой месяц, используем его. Авансы входят в выплаченную сумму.'
      : 'Авансы входят в выплаченную сумму и повторно не вычитаются. Обычные выплаты 1-го и 16-го относятся к предыдущему месяцу; месяц, указанный в расходнике, имеет приоритет. Выдачи без определённого месяца не включены в итог за месяц, но уже учтены в общем остатке 1С.'}</p>
      {muhamed && <p className='mt-2'>Общий остаток по 1С на {date(balance.asOf)} · {money(balance.remainingMinor / 100)}</p>}
    </details>}
  </section>;
}
