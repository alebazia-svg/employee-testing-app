'use client';
import type { ZalinaAgreementRead } from '@/lib/payroll-zalina-agreement';
import { useEffect, useState } from 'react';
import { cashPayrollAccrualMinor, type PayrollPlanInput } from '@/lib/payroll-upcoming-plan';
import { isDianaPercentOnly } from '@/lib/payroll-calculation-engine';
import type { ArchivedPayrollRow, PayrollSettlementArchiveStatus } from '@/lib/payroll-settlement-archive';
import { paymentCardSummary, type Evidence as PaymentEvidence } from '@/lib/payroll-payment-summary';
export { paymentCardSummary } from '@/lib/payroll-payment-summary';

export type Evidence = PaymentEvidence & { agreement?: ZalinaAgreementRead | null;
  archive?: PayrollSettlementArchiveStatus | null; canArchive?: boolean; archivedRows?: ArchivedPayrollRow[]; archiveSourceUnavailable?: boolean };
export type PayrollPaymentRead = ReturnType<typeof usePayrollPaymentEvidence>;
const money = (value: number) => new Intl.NumberFormat('ru-RU', { style: 'currency', currency: 'RUB' }).format(value);
const date = (value: string) => value.split('-').reverse().join('.');
const settlementErrors = {
  cash: 'Не удалось загрузить расходники из 1С.',
  accruals: 'Не удалось сверить начисления и выдачи в 1С.',
  balances: 'Не удалось загрузить остатки зарплаты из 1С.',
};
export function usePayrollPaymentEvidence(periodKey: string | null) {
  const [data, setData] = useState<Evidence | null>(null);
  const [error, setError] = useState('');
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
    setData(current => current?.periodKey === periodKey && current.archive ? current : null);
    setError('');
    if (!periodKey) return () => controller.abort();
    fetch(`/api/admin/payroll/settlement?period=${encodeURIComponent(periodKey)}${retry.forcePeriod === periodKey ? '&refresh=1' : ''}`, { signal: controller.signal, cache: 'no-store' })
      .then(async response => { if (response.status === 401 || response.status === 403) throw new Error('SESSION_EXPIRED'); const value = await response.json(); if (!response.ok) throw new Error(value.source); return value as Evidence; })
      .then(value => { if (!controller.signal.aborted && value.periodKey === periodKey) setData(value); })
      .catch(error => {
        if (controller.signal.aborted) return;
        const code = error instanceof Error ? error.message : '';
        const reason = Object.hasOwn(settlementErrors, code) ? settlementErrors[code as keyof typeof settlementErrors]
          : 'Выплаты из 1С сейчас недоступны.';
        setError(code === 'SESSION_EXPIRED' ? 'Вход в портал истёк или нет доступа. Обновите страницу и войдите снова.'
          : `${reason} Нажмите «Обновить выплаты», чтобы повторить проверку.`);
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

  return { data: data?.periodKey === periodKey ? data : null, error,
    retry: () => setRetry(x => ({ revision: x.revision + 1, forcePeriod: periodKey ?? '' })),
    archivePayments, archiveAction: archiveAction?.period === periodKey ? archiveAction : null };
}
export default function PayrollPaymentEvidence({ periodKey, employee, names, read, plan }: { periodKey: string; employee: string; names: string[]; read: Pick<PayrollPaymentRead, 'data' | 'error' | 'retry'>; plan?: Omit<PayrollPlanInput, 'documents'> }) {
  const { data, error } = read;
  if (error) return <section role='status' className='rounded-xl border border-amber-200 p-4'><p>{error}</p><button data-payroll-read-action type='button' className='mt-3 underline' onClick={read.retry}>Повторить проверку</button></section>;
  if (!data || data.periodKey !== periodKey) return <p role='status' className='p-4'>Проверяем выплаты в 1С…</p>;
  const summary = paymentCardSummary(data, employee, names, plan);
  if (!summary) return <p className='rounded-xl border border-amber-200 p-4'>Не удалось однозначно сопоставить сотрудника с получателем в 1С. Остаток пока не подтверждён.</p>;
  const { balance, documents, monthly } = summary;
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
      return <li key={d.key} className='flex flex-wrap justify-between gap-2 py-3'><div className='min-w-0'><p>{date(d.documentDate)} · № {d.documentNumber}</p>
        {!parts && !monthly && <p className='text-sm font-medium text-amber-800'>{summary.allocationIssues.get(d.key)}</p>}
        {parts?.basis === 'inferred' && <p className='text-xs text-slate-600'>Месяц аванса определён по начислениям и выдачам</p>}
        {parts?.basis === 'reconciled' && parts.period !== periodKey && <p className='text-xs text-slate-600'>
          Учтено за {new Intl.DateTimeFormat('ru-RU', { month: 'long', year: 'numeric', timeZone: 'UTC' }).format(new Date(parts.period + '-01'))}
        </p>}
        {parts && (parts.days > 0 || parts.advance > 0) && <p className='mt-1 text-sm'>{parts.days > 0 ? `Выходы ${money(parts.days)} · аванс ${money(parts.advance)}` : `Аванс ${money(parts.advance)}`}</p>}
      </div><strong className='whitespace-nowrap'>{money(d.amount)}</strong></li>;
    })}</ul>;
  return <section className='space-y-4'>
    {isDianaPercentOnly(employee, periodKey) && <p className='text-sm text-slate-600'>Только проценты · без оплаты выходов.</p>}
    {summary.reconciliationIssue && unresolved.length === 0 && <p className='rounded-lg bg-amber-50 p-3 text-sm text-amber-900'>{summary.reconciliationIssue}. Обновите выплаты, чтобы повторить проверку.</p>}
    {employee === 'Тохов Астемир' && ['2026-09', '2026-10'].includes(periodKey) && <p className='rounded-lg bg-[#faf3ed] p-3 text-sm text-[#805b43]'>По договорённости: 1-го числа — 30 000 ₽ в счёт зарплаты за предыдущий месяц. Ниже показаны фактические выдачи.</p>}
    {monthly && <p className='text-sm text-slate-600'>Начислено в 1С после округления: <strong>{money(monthly.accrued)}</strong></p>}
    {settledMaratPayout ? <div className='rounded-lg border border-slate-200 bg-slate-50 p-3 text-sm text-slate-700'>
      <p className='font-semibold text-slate-900'>По ведомости выплачено полностью</p>
      <p className='mt-1'>К выдаче 0 ₽. Расходник на {money(balance.creditMinor / 100)} учтён. Начисление за этот месяц в 1С пока не подтверждено.</p>
    </div> : balance.creditMinor > 0 && <p className='rounded-lg bg-amber-50 p-3 text-sm text-amber-900'>Выдано больше, чем начислено в 1С: {money(balance.creditMinor / 100)}. Проверьте, внесены ли все начисления.</p>}
    <div><h3 className='font-bold'>Выдано сотруднику</h3><p className='mt-1 text-sm text-slate-500'>За выбранный месяц, включая выдачи в следующем месяце</p></div>
    {current.length ? documentList(current) : <p className='text-sm text-slate-600'>{monthly ? 'За этот месяц ещё не получено.' : 'Выплаты за этот месяц пока не подтверждены документами.'}</p>}
    {unresolved.length > 0 && <section className='rounded-lg border border-amber-200 bg-amber-50 p-3'><h4 className='text-sm font-semibold text-amber-900' >Расходники для сверки</h4>{documentList(unresolved)}</section>}
    {resolvedEarlier.length > 0 && <details className='text-sm text-slate-600'><summary className='cursor-pointer font-semibold'>Выдачи, отнесённые к прошлым месяцам</summary>{documentList(resolvedEarlier)}</details>}
    {monthly && <details className='border-t border-slate-200 pt-3 text-sm'><summary className='cursor-pointer py-2 font-semibold'>Остаток за все месяцы</summary><div className='mt-2 space-y-2 text-slate-600'><p>За выбранный месяц: {money(monthly.remaining)}</p><p>За предыдущие месяцы: {money(monthly.olderDebt)}</p><p className='font-semibold text-slate-900'>Всего осталось: {money(balance.remainingMinor / 100)}</p><p>Выдачи без указанного месяца сначала погашают старый долг. Явно указанный месяц аванса имеет приоритет.</p></div></details>}
    {!monthly && <details className='border-t border-slate-200 pt-3 text-sm text-slate-500'><summary className='cursor-pointer py-2'>Как учтены выплаты</summary><p className='mt-2'>Авансы входят в выплаченную сумму и повторно не вычитаются. Обычные выплаты 1-го и 16-го относятся к предыдущему месяцу; месяц, указанный в расходнике, имеет приоритет. Выдачи без определённого месяца не включены в итог за месяц, но уже учтены в общем остатке 1С.</p></details>}
  </section>;
}
