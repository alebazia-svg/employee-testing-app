'use client';
import { payrollDisplayName } from '@/lib/payroll-display-name';
import { useState, type ReactNode } from 'react';
import { paymentCardSummary, type PayrollPaymentRead } from './PayrollPaymentEvidence';
import { payrollPaymentDateColumn } from '@/lib/payroll-settlement-month';
import { FIRST_PLANNED_PERIOD, type PayrollPlanInput } from '@/lib/payroll-upcoming-plan';
import { buildMonthlyPaymentPlans, PayrollMonthlyPlan, remainingMonthlyPayment } from './PayrollMonthlyPlan';
import { payrollPlanSource, verifiedHistoricalPayrollRemainingMinor } from '@/lib/payroll-payment-summary';
import { currentPayrollSettlement, completeSettlementTotal } from '@/lib/payroll-current-export';
const money=(v:number)=>v.toLocaleString('ru-RU',{style:'currency',currency:'RUB',minimumFractionDigits:0,maximumFractionDigits:2});
const shortPaymentDate = new Intl.DateTimeFormat('ru-RU', { day: 'numeric', month: 'long', timeZone: 'UTC' });
const formatPaymentDate = (date: string) => shortPaymentDate.format(new Date(`${date}T00:00:00Z`));

function paymentBalance(name: string, value: ReturnType<typeof paymentCardSummary>) {
  if (!value) return { amount: null, kind: 'identity', reason: 'Получатель не сопоставлен в 1С' };
  const amount = currentPayrollSettlement(name, value).remaining;
  if (value.unassigned) return { amount: null, kind: 'month', reason: value.unassigned === 1 ? [...value.allocationIssues.values()][0] : 'Есть несверенные расходники' };
  if (value.reconciliationIssue) return { amount: null, kind: 'source', reason: value.reconciliationIssue };
  if (value.accruedInOneC == null) return { amount: null, kind: 'accrual', reason: 'Нет подтверждённого начисления' };
  return { amount, kind: 'balance', reason: amount === null ? 'Общий остаток 1С не разбит по месяцам' : '' };
}

export default function PayrollLivePayments({enabled,read,names,periodPicker,onEmployee,children,plan,isSnapshot=false,compactReconciliation=true,initialTab="accruals"}:{initialTab?:"accruals"|"payments";enabled:boolean;read:Pick<PayrollPaymentRead, 'data' | 'error' | 'retry'> & Partial<Pick<PayrollPaymentRead, 'archivePayments' | 'archiveAction'>>;names:string[];periodPicker:ReactNode;onEmployee:(name:string)=>void;children:ReactNode;isSnapshot?:boolean;compactReconciliation?:boolean;plan?:{
  period: string;
  approved: boolean;
  toDate?: boolean;
  accrualsOutdated: boolean;
  through?: string;
  accruals: (Omit<PayrollPlanInput, 'documents'> & { midMonthOnly?: boolean; scheduledSalary?: number })[];
}}) {
  const [tab,setTab]=useState(initialTab);
  if(!enabled)return <>{children}</>;
  const activeAccruals = plan?.period === read.data?.periodKey && !plan?.accrualsOutdated ? plan?.accruals : undefined;
  const summaries=names.map(name=>({name,value:paymentCardSummary(read.data,name,names,
    activeAccruals?.find(row => row.name === name && !row.midMonthOnly))}));
  const allMatched = summaries.length > 0 && summaries.every(row => row.value !== null);
  const confirmedArchive = read.data?.archive?.status === 'archived' || read.data?.archiveSourceUnavailable;
  const archivedRows = confirmedArchive ? read.data?.archivedRows : undefined;
  const summaryTotal = (key: 'paid' | 'advances') => archivedRows
    ? archivedRows.reduce((sum, row) => sum + (key === 'paid' ? row.paidMinor : row.advanceMinor), 0) / 100
    : summaries.reduce((sum, { value }) => sum + Math.round((value ? key === 'paid' ? value.periodPaid : value.advances : 0) * 100), 0) / 100;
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
    const advanceDates = new Set<string>();
    const otherPaymentDates = new Set<string>();
    for(const doc of value?.documents??[]){
      const part=value?.assignments.get(doc.key);
      if(!part || part.period!==period)continue;
      const advance = Math.round(part.advance * 100);
      const column = payrollPaymentDateColumn(period!, doc.documentDate);
      const payment = Math.round(doc.amount * 100) - advance;
      totals.advance += advance;
      if (advance > 0) advanceDates.add(doc.documentDate);
      totals[column] += payment;
      if (column === 'other' && payment > 0) otherPaymentDates.add(doc.documentDate);
    }
    if(value?.monthly){
      totals.first=0;totals.second=0;totals.other=0;totals.advance=Math.round(value.monthly.advances*100);
      advanceDates.clear();
      for(const part of value.monthly.currentDocuments){
        const doc=value.documents.find(d=>d.key===part.key)!;
        if (doc.advancePeriod === period) advanceDates.add(doc.documentDate);
        else if (!doc.advancePeriod) totals[payrollPaymentDateColumn(period!, doc.documentDate)] += Math.round(part.amount * 100);
      }
    }
    const otherPaymentDate = name === 'Улубиев Марат' && otherPaymentDates.size === 1
      ? formatPaymentDate([...otherPaymentDates][0]) : null;
    return {name,value,totals,advanceDates:[...advanceDates].sort(),otherPaymentDate};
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
  const paidCell = (amount: number, complete: boolean) => amount !== 0 ? money(amount / 100)
    : complete ? null : <span aria-label='Нет подтверждённой суммы'>—</span>;
  const knownPaid = allMatched || summaries.some(row => row.value);
  const planEvidence = showPlan && read.data?.periodKey === plan.period ? {
    asOf: read.data.cash.dateTo,
    cashCheckedAt: read.data.cash.checkedAt,
    agreement: read.data.agreement ?? null,
    documentsFor: (name: string) => payrollPlanSource(summaries.find(row => row.name === name)?.value),
  } : null;
  const plans = tab === 'payments' && planEvidence && plan ? buildMonthlyPaymentPlans(plan.accruals, plan.period, planEvidence) : [];
  const plansByEmployee = new Map(plans.map(row => [row.name, row]));
  const archivedByEmployee = new Map(archivedRows?.map(row => [row.name, row]));
  const balanceFor = (name: string, value: ReturnType<typeof paymentCardSummary>) => {
    if (showPlan) return { ...remainingMonthlyPayment(plansByEmployee.get(name)), kind: 'plan' };
    const approved = activeAccruals?.find(row => row.name === name && row.approvedAccrual);
    const remaining = approved && plan ? verifiedHistoricalPayrollRemainingMinor(value, approved, plan.period) : null;
    return remaining === null ? paymentBalance(name, value) : { amount: remaining / 100, kind: 'balance', reason: '' };
  };
  const statementRows = paymentRows.map(row => {
    const archived = archivedByEmployee.get(row.name);
    const remaining = archived
      ? { amount: archived.remainingMinor === null ? null : archived.remainingMinor / 100, kind: 'plan', reason: '' }
      : balanceFor(row.name, row.value);
    return { ...row, remaining, archivedPaid: archived?.paidMinor, priorCreditMinor: archived ? archived.priorCreditMinor : row.value?.priorCreditMinor };
  });
  const knownBalances = statementRows.flatMap(({ remaining }) =>
    remaining.amount === null ? [] : [Math.round(remaining.amount * 100)]);
  const blockedCount = statementRows.length - knownBalances.length;
  const monthlyRemaining = showPlan
    ? knownBalances.length ? knownBalances.reduce((sum, amount) => sum + amount, 0) / 100 : null
    : statementRows.length ? completeSettlementTotal(statementRows.map(row => ({
      ...currentPayrollSettlement(row.name, row.value), remaining: row.remaining.amount,
    })), 'remaining') : null;
  const balanceLabel = showPlan && plan.toDate
    ? plans.some(row => row.plan.firstByAgreement) ? 'К выдаче по текущим данным' : 'К выдаче по начисленному'
    : showPlan || read.data?.canArchive ? 'Осталось выдать' : 'Остаток по 1С';
  const balanceShown = monthlyRemaining !== null ? money(monthlyRemaining) : 'Сумма недоступна';
  const showPaymentPlan = showPlan ? <PayrollMonthlyPlan {...plan}
    plans={plans} onEmployee={onEmployee} sourceError={read.error} evidence={planEvidence} /> : null;
  const archive = read.data?.archive;
  const archiveSaved = archive?.status === 'archived';
  const canSeal = Boolean(read.archivePayments && read.data?.canArchive && !archiveSaved
    && monthlyRemaining === 0 && !blockedCount && paymentsComplete && !read.error);
  const reviewDate = archive && new Intl.DateTimeFormat('ru-RU', {
    day: 'numeric', month: 'long', year: 'numeric', timeZone: 'Europe/Moscow',
  }).format(new Date(archive.sealedAt));
  return <>
    <div className='admin-section-tabs mb-4' role='tablist' aria-label='Разделы зарплаты'>
      <button data-payroll-read-action type='button' role='tab' aria-selected={tab==='accruals'} className={`admin-section-tab ${tab==='accruals'?'is-active':''}`} onClick={()=>setTab('accruals')}>Начисления</button>
      <button data-payroll-read-action type='button' role='tab' aria-selected={tab==='payments'} className={`admin-section-tab ${tab==='payments'?'is-active':''}`} onClick={()=>setTab('payments')}>Выплаты</button>
    </div>
    <div hidden={tab!=='accruals'}>{children}</div>
    {tab==='payments'&&<section className={`payroll-settlement-statement rounded-xl border border-slate-200 bg-white p-4 ${compactReconciliation ? 'payroll-payment-review' : ''}`} aria-label='Выплаты сотрудникам'>
      <div className='flex flex-wrap items-center justify-between gap-3'>
        {periodPicker}
        <div className='flex flex-wrap items-center gap-2'>
          {!isSnapshot && <button data-payroll-read-action type='button' onClick={read.retry} className='min-h-11 rounded-lg border px-4 text-sm font-semibold'>
            {archive ? 'Пересверить с 1С' : 'Обновить выплаты'}
          </button>}
          {canSeal && <button data-payroll-read-action type='button' onClick={read.archivePayments} disabled={read.archiveAction?.busy}
            className='min-h-11 rounded-lg border border-[#dcc6b6] bg-[#faf3ed] px-4 text-sm font-semibold text-[#70472e] disabled:opacity-60'>
            {read.archiveAction?.busy ? 'Сверяем и сохраняем…' : 'Зафиксировать выплаты'}
          </button>}
        </div>
      </div>
      {read.archiveAction?.message && <p role='alert' className='my-2 rounded-lg bg-amber-50 p-3 text-sm text-amber-900'>{read.archiveAction.message}</p>}
      {archive && <div className={`mt-3 rounded-lg border px-3 py-2 text-sm ${archiveSaved ? 'border-slate-200 bg-slate-50 text-slate-700'
        : 'border-amber-200 bg-amber-50 text-amber-950'}`}>
        <p><strong>{archiveSaved ? 'Выплаты зафиксированы' : 'Нужно пересверить выплаты'}</strong> · {reviewDate}</p>
        {!archiveSaved && <p>Данные 1С или утверждённая ведомость изменились после фиксации.</p>}
        {(archive.auditFailedAt || read.data?.archiveSourceUnavailable || read.error)
          && <p>Последняя пересверка с 1С не удалась. Показан сохранённый итог.</p>}
        {!archiveSaved && Boolean(read.data?.archivedRows?.length) && <details className='mt-2'>
          <summary className='cursor-pointer font-semibold'>Последняя зафиксированная сверка</summary>
          <table className='mt-2 w-full text-left'><thead><tr><th scope='col'>Сотрудник</th><th scope='col'>Выдано</th><th scope='col'>К выдаче</th></tr></thead>
          <tbody>{read.data?.archivedRows?.map(row => <tr key={row.name}>
            <th scope='row' className='py-1 font-normal'>{payrollDisplayName(row.name, period)}</th>
            <td>{money(row.paidMinor / 100)}</td><td>{row.remainingMinor === null ? '—' : money(row.remainingMinor / 100)}</td>
          </tr>)}</tbody></table>
        </details>}
      </div>}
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
      {read.error && !read.data?.archive ? (!showPlan && <p role='alert'>{read.error}</p>)
      : !read.data ? <p role='status'>Проверяем выплаты в 1С…</p> : <>
        <div className='payroll-payment-totals mb-3 grid gap-3 sm:grid-cols-3'>
          {([['Выдано за месяц', 'paid'], ['В том числе авансы', 'advances'], [balanceLabel, 'remaining']] as const).map(([label, key]) => {
            const positiveAdvances = key === 'advances' && allMatched && summaryTotal('advances') > 0;
            const positiveBalance = key === 'remaining' && allMatched && (monthlyRemaining ?? 0) > 0;
            const paidHighlight = compactReconciliation && key === 'paid';
            const accent = paidHighlight ? 'border-[#eadbcf] bg-[#faf3ed]' : positiveAdvances ? 'border-blue-100 bg-blue-50'
              : positiveBalance ? 'border-amber-100 bg-amber-50' : 'border-slate-200 bg-slate-50';
            return <div key={key} className={`rounded-lg ${compactReconciliation ? 'border px-4 py-3' : 'px-3 py-2'} ${accent}`}>
              <p className='text-xs font-medium text-slate-600'>{label}</p>
              <strong className={`tabular-nums ${compactReconciliation ? 'text-xl' : 'text-lg'} ${positiveAdvances ? 'text-blue-800' : positiveBalance ? 'text-amber-900' : 'text-slate-950'}`}>
                {key === 'remaining'
                  ? balanceShown
                  : knownPaid ? money(summaryTotal(key)) : 'Нет данных'}
              </strong>
              <p className='text-xs text-slate-600'>
                {key === 'remaining' && (showPlan
                  ? blockedCount && monthlyRemaining !== null ? 'Частичный итог' : 'По ведомости и расходникам 1С'
                  : 'За выбранный месяц')}
                {key === 'advances' && 'Уже включены в выданное'}
                {key === 'paid' && (!compactReconciliation && !paymentsComplete
                  ? 'Сумма по сопоставленным документам'
                  : <>{hasUnassignedPayments ? 'Несверенные расходники пока вне итога. ' : null}
                    {!allMatched ? 'Итог по сотрудникам, сверенным с 1С.' : hasUnassignedPayments ? null : 'По сотрудникам в списке'}</>)}
              </p>
            </div>;
          })}
        </div>
        {showPlan && blockedCount > 0 && <p role='status' className='mb-3 rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-sm text-amber-950'>
          Не удалось посчитать остаток для {blockedCount} из {statementRows.length} сотрудников. Причина указана в строке сотрудника.
        </p>}
        <div className={`overflow-x-auto ${compactReconciliation ? 'payroll-fact-table-wrap' : ''}`}><table className='payroll-settlement-table payroll-live-payments-table text-sm'><thead><tr className='border-b bg-slate-50 text-left'>
          {['Сотрудник', ...paidColumns.map(([, label]) => label), 'Выдано за месяц', balanceLabel].map(label =>
            <th key={label} scope='col' className='p-3 font-semibold'>{label}</th>)}
        </tr></thead><tbody>{statementRows.map(({name,value,totals,advanceDates,otherPaymentDate,remaining: balance,archivedPaid,priorCreditMinor})=>{
          const { amount: remaining, kind, reason } = balance;
          const actionLabel = compactReconciliation && (kind === 'month' || kind === 'source') ? 'Проверить расходники'
            : compactReconciliation && kind === 'identity' ? 'Проверить получателя' : reason;
          return <tr key={name} className='border-b border-slate-100 hover:bg-slate-50'><td className='px-3 py-2'><button data-payroll-read-action type='button' className='payroll-employee-open min-h-11 text-left font-semibold' onClick={()=>onEmployee(name)}><span>{payrollDisplayName(name, period)}</span><svg aria-hidden='true' width='16' height='16' viewBox='0 0 24 24' fill='none' stroke='currentColor' strokeWidth='1.6'><path d='m9 5 7 7-7 7'/></svg></button>{!compactReconciliation && Boolean(value?.unassigned)&&<p className='text-xs text-amber-800'>Месяц не указан · документов: {value!.unassigned}</p>}</td>
            {paidColumns.map(([key, label]) => {
              const amount = totals[key];
              const hasAdvance = key === 'advance' && value && amount > 0;
              const paymentNote = key === 'first' ? firstPaymentNote(name) : null;
              const cellAmount = paidCell(amount, Boolean(value && !value.unassigned && !value.reconciliationIssue));
              return <td key={key} data-label={label} data-empty={cellAmount === null && !paymentNote ? '' : undefined}
                className={`p-3 tabular-nums ${paymentNote ? 'bg-[#faf3ed]' : hasAdvance ? 'bg-blue-50/70' : ''}`}>
                {cellAmount !== null && <span className={`whitespace-nowrap ${hasAdvance ? 'font-semibold text-blue-800' : ''}`}>{cellAmount}</span>}
                {paymentNote && <p className='mt-1 max-w-32 text-xs leading-4 text-[#805b43]'>{paymentNote}</p>}
                {hasAdvance && advanceDates.length > 0 && <div className='mt-1 flex flex-wrap gap-x-1.5 text-xs text-slate-600 min-[651px]:justify-end'>
                  {advanceDates.map((date, index) => <time key={date} dateTime={date} className='whitespace-nowrap'>
                    {formatPaymentDate(date)}{index < advanceDates.length - 1 ? ' ·' : ''}
                  </time>)}
                </div>}
                {compactReconciliation && key === 'other' && otherPaymentDate && <p className='text-xs text-slate-600'>{otherPaymentDate}</p>}
              </td>;
            })}
            <td data-label='Выдано за месяц' className='payroll-fact-total whitespace-nowrap p-3 font-semibold tabular-nums'>{archivedPaid !== undefined ? money(archivedPaid / 100) : value?value.periodPaid===0&&value.unassigned?(compactReconciliation ? '—' : 'Месяц не указан'):money(value.periodPaid):(compactReconciliation ? '—' : 'Нет связи с получателем')}</td>
            <td data-label={balanceLabel} className={`payroll-fact-total whitespace-nowrap p-3 tabular-nums ${remaining !== null && remaining>0 ? 'bg-amber-50 font-semibold text-amber-900' : remaining===0 ? 'text-slate-500' : 'text-slate-700'}`}>
              {remaining !== null ? money(remaining) : <button data-payroll-read-action type='button' onClick={() => onEmployee(name)}
                  aria-label={`${payrollDisplayName(name, period)}. ${reason}. Открыть выплаты`}
                  className={`max-w-44 whitespace-normal text-left text-xs text-amber-900 ${compactReconciliation
                    ? 'payroll-payment-review-action inline-flex min-h-9 items-center gap-1.5 rounded-md bg-[#f7ede3] px-2 py-1 font-semibold hover:bg-[#f1e2d4]'
                    : 'font-medium underline-offset-2 hover:underline'}`}>
                  {actionLabel}{compactReconciliation && <span aria-hidden='true'>›</span>}
                </button>}
              {remaining !== null && priorCreditMinor ? <p className='text-xs font-normal text-slate-600'>Аванс из прошлого месяца {money(priorCreditMinor / 100)}</p> : null}
            </td>
          </tr>;
        })}</tbody><tfoot className='border-t-2 border-slate-200 bg-slate-50 font-semibold tabular-nums'><tr>
          <th scope='row' className='p-3 text-left'>{paymentsComplete ? 'Итого по списку'
            : compactReconciliation ? 'Итого по учтённым выдачам' : 'Итого по сопоставленным документам'}</th>
          {paidColumns.map(([key, label]) => <td key={key} data-label={label} className='whitespace-nowrap p-3'>
            {paidCell(columnTotal(key), paymentsComplete)}
          </td>)}
          <td data-label='Выдано за месяц' className='whitespace-nowrap p-3'>{knownPaid ? money(summaryTotal('paid')) : '—'}</td>
          <td data-label={balanceLabel} className='whitespace-nowrap p-3'>{balanceShown}
            {showPlan && blockedCount > 0 && monthlyRemaining !== null && <span className='block text-xs font-normal text-amber-900'>Частичный итог</span>}</td>
        </tr></tfoot></table></div>
        {!compactReconciliation && hasUnassignedPayments && <p className='mt-3 rounded-lg bg-amber-50 p-3 text-sm text-amber-900'>Выдачи без указанного месяца входят в общий остаток 1С. Чтобы увидеть номера и даты расходников, откройте карточку сотрудника.</p>}
        <p className='mt-3 text-xs text-slate-500'>Остатки на {read.data.balance.asOf.split('-').reverse().join('.')} · обновлено {new Date(read.data.balance.checkedAt).toLocaleString('ru-RU',{timeZone:'Europe/Moscow'})}</p>
      </>}
    </section>}
  </>;
}
