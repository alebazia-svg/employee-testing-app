'use client';
import { useEffect, useRef, useState, type FormEvent } from 'react';
import { payrollDisplayName } from '@/lib/payroll-display-name';
import { payrollReceiptReview } from '@/lib/payroll-receipt-review';

const formatDate = new Intl.DateTimeFormat('ru-RU', { day: 'numeric', month: 'short', timeZone: 'UTC' });
const formatMonth = new Intl.DateTimeFormat('ru-RU', { month: 'long', timeZone: 'UTC' });
const monthLabel = (period: string) => formatMonth.format(new Date(`${period}-01T12:00:00Z`));
const formatAmount = new Intl.NumberFormat('ru-RU', { style: 'currency', currency: 'RUB', maximumFractionDigits: 2, minimumFractionDigits: 0 });

type ReviewProps = { period: string; review: ReturnType<typeof payrollReceiptReview>; embedded?: boolean; onConfirmed?: () => void };
type MonthFormProps = { period: string; receiptKey: string; number: string; periods: string[]; sourceVersion: string; onConfirmed: (month: string) => void };

function ReceiptMonthForm({ period, receiptKey, number, periods, sourceVersion, onConfirmed }: MonthFormProps) {
  const [month, setMonth] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  async function confirm(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!month || busy) return;
    setBusy(true);
    setError('');
    try {
      const result = await fetch('/api/admin/payroll/settlement/receipt-month', { method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ period, receiptKey, month, sourceVersion }) });
      const body = await result.json();
      if (!result.ok) { setError(body.error || 'Не удалось подтвердить месяц.'); return; }
      onConfirmed(body.month);
    } catch {
      setError('Не удалось подтвердить месяц. Повторите попытку.');
    } finally {
      setBusy(false);
    }
  }
  return <form className='col-span-full mt-2 flex flex-wrap items-center gap-2' onSubmit={confirm}>
    <label className='sr-only' htmlFor={`month-${receiptKey}`}>Расчётный месяц</label>
    <select id={`month-${receiptKey}`} aria-label={`Расчётный месяц, расходник № ${number}`} value={month} onChange={event => setMonth(event.target.value)} disabled={busy}
      className='min-h-11 min-w-[10rem] rounded-lg border border-slate-300 bg-white px-3 font-medium text-slate-900'>
      <option value=''>Выберите месяц</option>
      {periods.map(option => <option key={option} value={option}>{monthLabel(option)} {option.slice(0, 4)}</option>)}
    </select>
    <button type='submit' disabled={!month || busy} className='min-h-11 rounded-lg bg-slate-900 px-4 font-semibold text-white hover:bg-slate-700 disabled:opacity-50'>
      {busy ? 'Подтверждаем…' : 'Подтвердить месяц'}
    </button>
    {error && <p role='alert' className='w-full text-amber-900'>{error}</p>}
  </form>;
}

export default function PayrollReceiptReview({ period, review, embedded, onConfirmed }: ReviewProps) {
  const { automatic, recorded, clarify, source } = review;
  const details = useRef<HTMLDetailsElement>(null);
  const [feedback, setFeedback] = useState('');
  useEffect(() => {
    if (details.current && (clarify.length > 0 || window.location.hash === '#payroll-receipt-review')) details.current.open = true;
  }, [clarify.length]);
  const groups = [
    { title: 'Нужно уточнение', rows: clarify, action: true },
    { title: 'Нужно проверить в 1С', rows: source, action: true },
    { title: 'Сопоставлено автоматически', rows: automatic, action: false },
    { title: 'По назначению в 1С или ранее подтверждено', rows: recorded, action: false },
  ];
  const groupList = (action: boolean) => groups.filter(group => group.action === action && group.rows.length).map(group => <section key={group.title} aria-label={group.title}>
        <h3 className={group.rows === clarify ? 'sr-only' : 'font-semibold text-slate-900'}>{group.title} · {group.rows.length}</h3>
        <ul className='mt-1 divide-y divide-slate-100'>{group.rows.map(({ receipt, employee, amount, basis, clarification }) => <li key={receipt.key}
          className='grid grid-cols-[minmax(0,1fr)_auto] items-baseline gap-x-3 py-2 md:grid-cols-[minmax(10rem,1fr)_minmax(8rem,auto)_minmax(9rem,1fr)_auto]'>
          <span className='font-medium text-slate-900'>{payrollDisplayName(employee, period) || 'Получатель не указан'}</span>
          <span className='col-start-1 text-xs text-slate-600 md:col-start-auto'>{formatDate.format(new Date(`${receipt.documentDate}T12:00:00Z`))} · № {receipt.documentNumber}</span>
          <span className='col-start-1 text-xs text-slate-600 md:col-start-auto'>
            {clarification?.reason === 'period' ? onConfirmed && clarification.selection ? '' : `Месяц выдачи · ${clarification.periods.map(monthLabel).join(' или ')}`
              : clarification?.reason === 'purpose' ? 'Уточните назначение выдачи' : basis}
          </span>
          <span className='col-start-2 row-start-1 whitespace-nowrap text-right font-semibold tabular-nums md:col-start-4'>{formatAmount.format(amount)}</span>
          {onConfirmed && clarification?.selection && <ReceiptMonthForm period={period} receiptKey={receipt.key} number={receipt.documentNumber}
            periods={clarification.periods} sourceVersion={clarification.selection.sourceVersion} onConfirmed={month => {
              if (details.current) details.current.open = true;
              setFeedback(`Месяц подтверждён. Расходник № ${receipt.documentNumber} учтён за ${monthLabel(month)}.`);
              onConfirmed();
            }} />}
        </li>)}</ul>
      </section>);
  const content = <>
    {feedback && <p role='status' className='rounded-lg bg-emerald-50 px-3 py-2 text-emerald-900'>{feedback}</p>}
    {groupList(true)}
    {(automatic.length > 0 || recorded.length > 0) && <details open={clarify.length || source.length ? undefined : true} className='rounded-lg border border-slate-200 px-3'>
      <summary className='min-h-11 cursor-pointer py-3 font-medium text-slate-900'>Сопоставленные выплаты · {automatic.length + recorded.length}</summary>
      <div className='space-y-3 border-t border-slate-100 pt-2'>{groupList(false)}</div>
    </details>}
    {!automatic.length && !recorded.length && !clarify.length && !source.length && <p>Расходников для проверки нет.</p>}
  </>;
  if (embedded) return <div id='payroll-receipt-review' className='space-y-3'>{content}</div>;
  return <details ref={details} id='payroll-receipt-review' className='mt-3 rounded-lg border border-slate-200 px-4 text-sm text-slate-700'>
    <summary className='min-h-11 cursor-pointer py-3'>
      <strong className='text-slate-900'>Сопоставление расходников</strong>
      <span className={`ml-2 tabular-nums ${clarify.length || source.length ? 'text-amber-900' : ''}`}>
        {clarify.length > 0 ? `${clarify.length} к уточнению` : source.length > 0 ? `${source.length} проверить в 1С` : 'Уточнений нет'}
      </span>
    </summary>
    <div className='space-y-3 border-t border-slate-100 pb-3 pt-3'>{content}</div>
  </details>;
}
