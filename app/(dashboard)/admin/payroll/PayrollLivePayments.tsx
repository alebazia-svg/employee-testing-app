'use client';
import { payrollDisplayName } from '@/lib/payroll-display-name';
import { useState, type ReactNode } from 'react';
import { paymentCardSummary, type usePayrollPaymentEvidence } from './PayrollPaymentEvidence';
import { payrollPaymentDateColumn } from '@/lib/payroll-settlement-month';
import { FIRST_PLANNED_PERIOD, type PayrollPlanInput } from '@/lib/payroll-upcoming-plan';
import { PayrollMonthlyPlan } from './PayrollMonthlyPlan';
import { currentPayrollSettlement, completeSettlementTotal } from '@/lib/payroll-current-export';
const money=(v:number)=>v.toLocaleString('ru-RU',{style:'currency',currency:'RUB',maximumFractionDigits:2});
const shortPaymentDate = new Intl.DateTimeFormat('ru-RU', { day: 'numeric', month: 'long', timeZone: 'UTC' });

function paymentBalance(name: string, value: ReturnType<typeof paymentCardSummary>) {
  if (!value) return { amount: null, kind: 'identity', reason: 'Получатель не сопоставлен в 1С' };
  const amount = currentPayrollSettlement(name, value).remaining;
  if (value.unassigned) return { amount: null, kind: 'month', reason: value.unassigned === 1 ? [...value.allocationIssues.values()][0] : 'Есть несверенные расходники' };
  if (value.reconciliationIssue) return { amount: null, kind: 'source', reason: value.reconciliationIssue };
  if (value.accruedInOneC == null) return { amount: null, kind: 'accrual', reason: 'Нет подтверждённого начисления' };
  return { amount, kind: 'balance', reason: amount === null ? 'Общий остаток 1С не разбит по месяцам' : '' };
}

export default function PayrollLivePayments({enabled,read,names,periodPicker,onEmployee,children,plan,isSnapshot=false,compactReconciliation=true,initialTab="accruals"}:{initialTab?:"accruals"|"payments";enabled:boolean;read:ReturnType<typeof usePayrollPaymentEvidence>;names:string[];periodPicker:ReactNode;onEmployee:(name:string)=>void;children:ReactNode;isSnapshot?:boolean;compactReconciliation?:boolean;plan?:{
  period: string;
  approved: boolean;
  accrualsOutdated: boolean;
  through?: string;
  accruals: (Omit<PayrollPlanInput, 'documents'> & { midMonthOnly?: boolean })[];
}}) {
  const [tab,setTab]=useState(initialTab);
  if(!enabled)return <>{children}</>;
  const activeAccruals = plan?.period === read.data?.periodKey && !plan?.accrualsOutdated ? plan?.accruals : undefined;
  const summaries=names.map(name=>({name,value:paymentCardSummary(read.data,name,names,
    activeAccruals?.find(row => row.name === name && !row.midMonthOnly))}));
  const allMatched = summaries.length > 0 && summaries.every(row => row.value !== null);
  const monthlyRemaining = summaries.length ? completeSettlementTotal(summaries.map(row => ({ ...currentPayrollSettlement(row.name, row.value), remaining: paymentBalance(row.name, row.value).amount })), 'remaining') : null;
  const summaryTotal = (key: 'paid' | 'advances' | 'remaining') => summaries.reduce((sum, row) => sum + (row.value ? key === 'remaining' ? row.value.balance.remainingMinor : Math.round((key === 'paid' ? row.value.periodPaid : row.value.advances) * 100) : 0), 0) / 100;
  const period=read.data?.periodKey;
  const paymentMonth=period ? new Date(Date.UTC(Number(period.slice(0,4)),Number(period.slice(5,7)),1)).toLocaleDateString('ru-RU',{month:'2-digit',year:'numeric',timeZone:'UTC'}) : '';
  const earningLabel=period ? new Date(`${period}-01T00:00:00Z`).toLocaleDateString('ru-RU',{month:'long',year:'numeric',timeZone:'UTC'}).replace(' г.','') : 'выбранный месяц';
  const payoutLabel=period ? new Date(Date.UTC(Number(period.slice(0,4)),Number(period.slice(5,7)),1)).toLocaleDateString('ru-RU',{month:'long',year:'numeric',timeZone:'UTC'}).replace(' г.','') : 'следующий месяц';
  // Display-only owner-confirmed terms for the reviewed periods; never allocate money from these labels.
  const firstPaymentNote = (name: string) => period === '2026-09' || period === '2026-10'
    ? name === 'Тохов Астемир' ? 'По договорённости'
      : ['Абшаева Зухра', 'Хурзокова Лиана'].includes(name) ? 'По графику — полностью' : null
    : null;
  const paymentRows = summaries.map(({name,value}) => {
    const totals={first:0,second:0,advance:0,other:0};
    const advanceDocuments=new Set<string>();
    const otherPaymentDates = new Set<string>();
    for(const doc of value?.documents??[]){
      const part=value?.assignments.get(doc.key);
      if(!part || part.period!==period)continue;
      const advance = Math.round(part.advance * 100);
      const column = payrollPaymentDateColumn(period!, doc.documentDate);
      const payment = Math.round(doc.amount * 100) - advance;
      totals.advance += advance;
      if(part.advance>0)advanceDocuments.add(doc.key.split(':')[0]);
      totals[column] += payment;
      if (column === 'other' && payment > 0) otherPaymentDates.add(doc.documentDate);
    }
    if(value?.monthly){
      totals.first=0;totals.second=0;totals.other=0;totals.advance=Math.round(value.monthly.advances*100);
      for(const part of value.monthly.currentDocuments){
        const doc=value.documents.find(d=>d.key===part.key)!;
        if(!doc.advancePeriod)totals[payrollPaymentDateColumn(period!,doc.documentDate)]+=Math.round(part.amount*100);
      }
    }
    const otherPaymentDate = name === 'Улубиев Марат' && otherPaymentDates.size === 1
      ? shortPaymentDate.format(new Date([...otherPaymentDates][0])) : null;
    return {name,value,totals,advanceDocuments,otherPaymentDate};
  });
  const showPlan = plan && plan.period >= FIRST_PLANNED_PERIOD;
  const hasUnassignedPayments = summaries.some(row => row.value?.unassigned);
  const paymentsComplete = allMatched && !hasUnassignedPayments && summaries.every(row => !row.value?.reconciliationIssue);
  const cashThrough = compactReconciliation && read.data
    ? new Intl.DateTimeFormat('ru-RU', { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC' })
      .format(new Date(read.data.cash.dateTo))
    : null;
  const paidColumns = [['first', `01.${paymentMonth}`], ['second', `16.${paymentMonth}`],
    ['advance', 'Авансы'], ['other', 'В другие дни']] as const;
  const columnTotal = (key: typeof paidColumns[number][0]) => paymentRows.reduce((sum, row) => sum + row.totals[key], 0);
  const paidCell = (key: typeof paidColumns[number][0], amount: number, complete: boolean) => {
    if (compactReconciliation && amount === 0 && (key === 'first' || key === 'second')) {
      return complete ? <span className='text-xs font-normal text-slate-600' title='Нет выдач в выгрузке'>
        Нет выдач<span className='sr-only'> в выгрузке</span>
      </span> : <span aria-label='Выдачи за дату ещё не сверены'>—</span>;
    }
    return money(amount / 100);
  };
  const knownPaid = allMatched || summaries.some(row => row.value);
  const accrualsToReconcile = compactReconciliation
    ? summaries.filter(row => paymentBalance(row.name, row.value).kind === 'accrual').length : 0;
  const showCommonReason = accrualsToReconcile > 0;
  const balanceDash = <span aria-label="Остаток ещё не сверён" className="text-slate-400">—</span>;
  const showPaymentPlan = showPlan ? <PayrollMonthlyPlan {...plan}
    onEmployee={onEmployee}
    sourceError={read.error}
    evidence={read.data?.periodKey === plan.period ? {
      asOf: read.data.cash.dateTo,
      cashCheckedAt: read.data.cash.checkedAt,
      agreement: read.data.agreement ?? null,
      documentsFor: name => {
        const value = summaries.find(row => row.name === name)?.value;
        return {
          documents: value?.documents ?? null,
          assignments: value?.assignments,
          allocationIssues: value?.allocationIssues,
          reconciliationIssue: value?.reconciliationIssue,
          postedFirstPayout: value?.postedFirstPayout,
          postedInstallments: value?.postedInstallments,
          allocatedAmounts: value?.monthly ? new Map(value.monthly.currentDocuments.map(item => [item.key, item.amount])) : undefined,
        };
      },
    } : null} /> : null;
  return <>
    <div className='admin-section-tabs mb-4' role='tablist' aria-label='Разделы зарплаты'>
      <button data-payroll-read-action type='button' role='tab' aria-selected={tab==='accruals'} className={`admin-section-tab ${tab==='accruals'?'is-active':''}`} onClick={()=>setTab('accruals')}>Начисления</button>
      <button data-payroll-read-action type='button' role='tab' aria-selected={tab==='payments'} className={`admin-section-tab ${tab==='payments'?'is-active':''}`} onClick={()=>setTab('payments')}>Выплаты</button>
    </div>
    <div hidden={tab!=='accruals'}>{children}</div>
    {tab==='payments'&&<section className={`payroll-settlement-statement rounded-xl border border-slate-200 bg-white p-4 ${compactReconciliation ? 'payroll-payment-review' : ''}`} aria-label='Выплаты сотрудникам'>
      <div className='flex flex-wrap items-center justify-between gap-3'>{periodPicker}{!isSnapshot && <button data-payroll-read-action type='button' onClick={read.retry} className='min-h-11 rounded-lg border px-4 text-sm font-semibold'>Обновить выплаты</button>}</div>
      {showPaymentPlan && <div className='mt-4'>{showPaymentPlan}</div>}
      {showPlan && <div className='mt-3 flex flex-wrap items-center justify-between gap-x-4 gap-y-1 border-t border-slate-200 pt-4'>
        <div className='flex flex-wrap items-center gap-x-3 gap-y-1'>
          <h2 id='payroll-actual-payments' tabIndex={-1} className='scroll-mt-24 text-lg font-bold'>Фактические выплаты из 1С</h2>
          {cashThrough && <p className='rounded-md bg-slate-100 px-2 py-1 text-xs font-medium text-slate-700'>Данные по {cashThrough}</p>}
        </div>
        <a data-payroll-read-action href='#upcoming-payments' className='payroll-payment-jump inline-flex min-h-8 items-center gap-1 text-sm font-semibold text-slate-700 underline decoration-slate-400 underline-offset-4 hover:text-slate-950'>
          К плану выплат <span aria-hidden='true'>↑</span>
        </a>
      </div>}
      <p className='my-2 text-sm text-slate-600'>
        Зарплата за {earningLabel} · основные выплаты: {payoutLabel}.
        {!compactReconciliation && ' Авансы уже входят в выданную сумму. Остаток в таблице сверяется по начислениям 1С.'}
      </p>
      {period && period >= '2026-12' && <p className='mb-3 text-xs text-slate-600'>Выдача Мухаммеду 16-го за выходы текущего месяца входит в авансы этого месяца.</p>}
      {read.error? (!showPlan && <p role='alert'>{read.error}</p>):!read.data?<p role='status'>Проверяем выплаты в 1С…</p>:<>
        <div className='payroll-payment-totals mb-3 grid gap-3 sm:grid-cols-3'>
          {([['Выдано за месяц', 'paid'], ['В том числе авансы', 'advances'], ['Остаток по 1С', 'remaining']] as const).map(([label, key]) => {
            const positiveAdvances = key === 'advances' && allMatched && summaryTotal('advances') > 0;
            const positiveBalance = key === 'remaining' && allMatched && (monthlyRemaining ?? 0) > 0;
            const paidHighlight = compactReconciliation && key === 'paid';
            const accent = paidHighlight ? 'border-[#eadbcf] bg-[#faf3ed]' : positiveAdvances ? 'border-blue-100 bg-blue-50'
              : positiveBalance ? 'border-amber-100 bg-amber-50' : 'border-slate-200 bg-slate-50';
            return <div key={key} className={`rounded-lg ${compactReconciliation ? 'border px-4 py-3' : 'px-3 py-2'} ${accent}`}>
              <p className='text-xs font-medium text-slate-600'>{label}</p>
              <strong className={`tabular-nums ${compactReconciliation ? 'text-xl' : 'text-lg'} ${positiveAdvances ? 'text-blue-800' : positiveBalance ? 'text-amber-900' : 'text-slate-950'}`}>
                {key === 'remaining'
                  ? monthlyRemaining === null ? compactReconciliation && showCommonReason ? 'Пока не сверен' : 'Не подтверждён' : money(monthlyRemaining)
                  : knownPaid ? money(summaryTotal(key)) : 'Нет данных'}
              </strong>
              <p className='text-xs text-slate-600'>
                {key === 'remaining' && (allMatched && !isSnapshot
                  ? `Всего за все месяцы: ${money(summaryTotal('remaining'))}` : showCommonReason ? 'За выбранный месяц' : 'Общий долг пока не подтверждён')}
                {key === 'advances' && 'Уже включены в выданное'}
                {key === 'paid' && (!compactReconciliation && !paymentsComplete
                  ? 'Сумма по сопоставленным документам'
                  : <>{hasUnassignedPayments ? 'Несверенные расходники пока вне итога. ' : null}
                    {!allMatched ? 'Итог по сотрудникам, сверенным с 1С.' : hasUnassignedPayments ? null : 'По сотрудникам в списке'}</>)}
              </p>
            </div>;
          })}
        </div>
        {showCommonReason && <p className='mb-3 rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 text-sm text-slate-700'>
          <strong className='font-semibold text-slate-900'>{read.data.ledger?.allocationEvidence
            ? `По ${accrualsToReconcile} из ${summaries.length} сотрудников итоговые начисления за месяц ещё не подтверждены в 1С.`
            : '1С пока не передала данные для сверки начислений.'}</strong>
          {' '}Остаток появится после сверки.
        </p>}
        <div className={`overflow-x-auto ${compactReconciliation ? 'payroll-fact-table-wrap' : ''}`}><table className='payroll-settlement-table payroll-live-payments-table text-sm'><thead><tr className='border-b bg-slate-50 text-left'>
          {['Сотрудник', ...paidColumns.map(([, label]) => label), 'Выдано за месяц', 'Остаток по 1С'].map(x=><th key={x} className='p-3 font-semibold'>{x}</th>)}
        </tr></thead><tbody>{paymentRows.map(({name,value,totals,advanceDocuments,otherPaymentDate})=>{
          const { amount: remaining, kind, reason } = paymentBalance(name, value);
          const actionLabel = compactReconciliation && (kind === 'month' || kind === 'source') ? 'Проверить расходники'
            : compactReconciliation && kind === 'identity' ? 'Проверить получателя' : reason;
          return <tr key={name} className='border-b border-slate-100 hover:bg-slate-50'><td className='px-3 py-2'><button data-payroll-read-action type='button' className='payroll-employee-open min-h-11 text-left font-semibold' onClick={()=>onEmployee(name)}><span>{payrollDisplayName(name, period)}</span><svg aria-hidden='true' width='16' height='16' viewBox='0 0 24 24' fill='none' stroke='currentColor' strokeWidth='1.6'><path d='m9 5 7 7-7 7'/></svg></button>{!compactReconciliation && Boolean(value?.unassigned)&&<p className='text-xs text-amber-800'>Месяц не указан · документов: {value!.unassigned}</p>}</td>
            {paidColumns.map(([key, label]) => {
              const amount = totals[key];
              const hasAdvance = key === 'advance' && value && amount > 0;
              const paymentNote = key === 'first' ? firstPaymentNote(name) : null;
              return <td key={key} data-label={label} className={`p-3 tabular-nums ${paymentNote ? 'bg-[#faf3ed]' : hasAdvance ? 'bg-blue-50/70' : ''}`}>
                <span className={`whitespace-nowrap ${value && amount === 0 ? 'text-slate-400' : hasAdvance ? 'font-semibold text-blue-800' : ''}`}>
                  {value ? paidCell(key, amount, !value.unassigned && !value.reconciliationIssue) : '—'}
                </span>
                {paymentNote && <p className='mt-1 max-w-32 text-xs leading-4 text-[#805b43]'>{paymentNote}</p>}
                {hasAdvance && advanceDocuments.size > 0 && <p className='mt-1 text-xs text-blue-700'>Выдач: {advanceDocuments.size}</p>}
                {compactReconciliation && key === 'other' && otherPaymentDate && <p className='text-xs text-slate-600'>{otherPaymentDate}</p>}
              </td>;
            })}
            <td data-label='Выдано за месяц' className='whitespace-nowrap p-3 font-semibold tabular-nums'>{value?value.periodPaid===0&&value.unassigned?(compactReconciliation ? '—' : 'Месяц не указан'):money(value.periodPaid):(compactReconciliation ? '—' : 'Нет связи с получателем')}</td>
            <td data-label='Остаток по 1С' className={`whitespace-nowrap p-3 tabular-nums ${remaining !== null && remaining>0 ? 'bg-amber-50 font-semibold text-amber-900' : remaining===0 ? 'text-slate-500' : 'text-slate-700'}`}>
              {remaining !== null ? money(remaining) : showCommonReason && kind === 'accrual' ? balanceDash
                : <button data-payroll-read-action type='button' onClick={() => onEmployee(name)}
                  aria-label={`${payrollDisplayName(name, period)}. ${reason}. Открыть выплаты`}
                  className={`max-w-44 whitespace-normal text-left text-xs text-amber-900 ${compactReconciliation
                    ? 'payroll-payment-review-action inline-flex min-h-9 items-center gap-1.5 rounded-md bg-[#f7ede3] px-2 py-1 font-semibold hover:bg-[#f1e2d4]'
                    : 'font-medium underline-offset-2 hover:underline'}`}>
                  {actionLabel}{compactReconciliation && <span aria-hidden='true'>›</span>}
                </button>}
              {value && value.balance.remainingMinor>0 && <p className='mt-1 max-w-32 whitespace-normal text-xs font-normal text-slate-600'>Всего за все месяцы: <span className='whitespace-nowrap'>{money(value.balance.remainingMinor/100)}</span></p>}
            </td>
          </tr>;
        })}</tbody><tfoot className='border-t-2 border-slate-200 bg-slate-50 font-semibold tabular-nums'><tr>
          <th scope='row' className='p-3 text-left'>{paymentsComplete ? 'Итого по списку'
            : compactReconciliation ? 'Итого по учтённым выдачам' : 'Итого по сопоставленным документам'}</th>
          {paidColumns.map(([key, label]) => <td key={key} data-label={label} className='whitespace-nowrap p-3'>
            {knownPaid ? paidCell(key, columnTotal(key), paymentsComplete) : '—'}
          </td>)}
          <td data-label='Выдано за месяц' className='whitespace-nowrap p-3'>{knownPaid ? money(summaryTotal('paid')) : '—'}</td>
          <td data-label='Остаток по 1С' className='whitespace-nowrap p-3'>{monthlyRemaining === null ? showCommonReason ? balanceDash : 'Остаток не подтверждён' : money(monthlyRemaining)}</td>
        </tr></tfoot></table></div>
        {!compactReconciliation && hasUnassignedPayments && <p className='mt-3 rounded-lg bg-amber-50 p-3 text-sm text-amber-900'>Выдачи без указанного месяца входят в общий остаток 1С. Чтобы увидеть номера и даты расходников, откройте карточку сотрудника.</p>}
        <p className='mt-3 text-xs text-slate-500'>Остатки на {read.data.balance.asOf.split('-').reverse().join('.')} · обновлено {new Date(read.data.balance.checkedAt).toLocaleString('ru-RU',{timeZone:'Europe/Moscow'})}</p>
      </>}
    </section>}
  </>;
}
