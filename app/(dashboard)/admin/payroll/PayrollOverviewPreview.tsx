'use client';
import { payrollIndividualNote } from '@/lib/payroll-individual-note';
import { payrollDisplayName } from '@/lib/payroll-display-name';
import { useState, type ReactNode } from 'react';
import { ChevronDown } from 'lucide-react';
import { payrollDepartmentTone } from './payroll-department-tone';
import { payrollReviewPresentation, payrollEmployeeReviewPresentation, type PayrollReviewTarget } from '@/lib/payroll-review-presentation';
import PayrollReviewPreview from './PayrollProductReview';
import type { PayrollClassifiedSalesRow } from '@/lib/payroll-sales-classification';
import type { PayrollReviewDecision } from '@/lib/payroll-review-save';

type Row = { employeeName: string; shadowGrossPay: number; shadowNetPay: number; advance: number; requiresReview: boolean; detailDifferences: string[] };
type Props = {
  layoutReview?: boolean; mobileSummaryAbove?: boolean; period: string; periodKey?: string; individualAttendanceNote?: string; date: string; updatedAt?: string; costVerified?: boolean; preliminary: boolean; stale: boolean;
  saveReasons?: string[]; exportReasons?: string[]; accrualLabel?: string;
  periodPicker?: ReactNode;
  columns: { name: string; rows: Row[] }[][];
  issues: string[]; employeeIssues: { employeeName: string; reasons: string[] }[];
  advancesValid: boolean; exportDisabled: boolean; exportLabel?: string;
  saveDisabled?: boolean; onSave?: () => void; onReviewExport?: () => void; reviewExporting?: boolean;
  onEmployee: (name: string) => void; onExport: () => void; onSource: (target?: PayrollReviewTarget, issue?: string) => void;
  advancesLoading?: boolean; attendanceLoading?: boolean;
  advanceDocuments?: { documentNumber: string; documentDate: string; employeeName: string; amount: number }[];
  onProducts: () => Promise<PayrollClassifiedSalesRow[]>;
  onSaveProducts: (decisions: PayrollReviewDecision[]) => Promise<PayrollClassifiedSalesRow[]>;
};
const money = (value: number) => new Intl.NumberFormat('ru-RU', { style: 'currency', currency: 'RUB', maximumFractionDigits: 2 }).format(value);
const button = 'min-h-11 rounded-lg border border-slate-300 bg-white px-4 py-2 text-sm font-semibold text-slate-800 hover:bg-slate-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-slate-600 disabled:opacity-40';

export default function PayrollOverviewPreview(p: Props) {
  const [review, setReview] = useState(false);
  const [products, setProducts] = useState<PayrollClassifiedSalesRow[] | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const groups = p.columns.flat();
  const rows = groups.flatMap(g => g.rows);
  // Keep teams together, but avoid placing a second team below the longest column.
  const displayColumns = p.columns.map(column => [...column]);
  const columnWeight = (column: typeof groups) => column.reduce((sum, group) => sum + 1 + group.rows.reduce((weight, row) => weight + 1 + (row.advance !== 0 || row.requiresReview ? 0.5 : 0), 0), 0);
  if (displayColumns.length === 3) {
    const longest = displayColumns.reduce((best, column, index) => columnWeight(column) > columnWeight(displayColumns[best]) ? index : best, 0);
    const shortest = displayColumns.reduce((best, column, index) => columnWeight(column) < columnWeight(displayColumns[best]) ? index : best, 0);
    const tail = displayColumns[longest].at(-1);
    if (longest !== shortest && tail && displayColumns[longest].length > 1 && columnWeight(displayColumns[shortest]) + columnWeight([tail]) < columnWeight(displayColumns[longest])) {
      displayColumns[longest].pop();
      displayColumns[shortest].push(tail);
    }
  }
  const total = (key: 'shadowGrossPay' | 'shadowNetPay' | 'advance') => rows.reduce((sum, r) => sum + Math.round((r[key] + Number.EPSILON) * 100), 0) / 100;
  const sourceIssues = [...new Set(p.issues)];
  const employeeIssues = p.employeeIssues.map(e=>({...e,reasons:[...new Set(e.reasons)]}));
  const differences = p.preliminary ? [] : rows.filter(r=>r.detailDifferences.length && !employeeIssues.some(e=>e.employeeName===r.employeeName));
  const count = sourceIssues.length + employeeIssues.length + differences.length;

  const blocked = Boolean(p.saveDisabled || p.exportDisabled);
  const visibleSaveReason = p.saveDisabled ? p.saveReasons?.find(reason => reason.trim()) : undefined;
  const blockReasons = [...new Set([...(p.saveDisabled ? p.saveReasons ?? [] : []), ...(p.exportDisabled ? p.exportReasons ?? [] : [])])];
  const reviewLabel = count ? `К проверке: ${count}` : blocked ? 'Условия сохранения' : 'Сведения о расчёте';
  const totals = (
    <div className={p.layoutReview ? "grid grid-cols-2 gap-x-4 gap-y-2 bg-slate-50 px-4 py-2 sm:grid-cols-3" : "grid gap-3 px-4 py-3 sm:grid-cols-3"}>
      {[[p.accrualLabel ?? 'Начислено', money(total('shadowGrossPay'))], ['Авансы', p.advancesValid ? money(total('advance')) : 'Не проверены'], ['После авансов и удержаний', p.advancesValid ? money(total('shadowNetPay')) : 'Не подтверждено']].map(([label,value],i)=><div key={label} className={p.mobileSummaryAbove && i === 0 ? 'hidden md:block' : undefined}><p className="text-xs text-slate-500">{label}</p><p className={'mt-0.5 tabular-nums font-bold '+(i===0?'text-xl text-slate-950':'text-lg text-slate-800')}>{value}</p></div>)}
    </div>
  );

  if (products) return <section className="rounded-xl border border-slate-200 bg-white p-5"><button data-payroll-read-action className={button+' mb-4'} onClick={()=>setProducts(null)}>← Назад к зарплате</button><PayrollReviewPreview embedded rows={products} period={p.period+' · данные по '+p.date} onSave={async decisions=>{const updated=await p.onSaveProducts(decisions);setProducts(updated);}}/></section>;
  return <section id="payroll-overview" className="overflow-hidden rounded-xl border border-slate-200 bg-white shadow-sm" aria-label="Обзор зарплаты">
    <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-100 px-4 py-3">
      <div className="flex flex-wrap items-center gap-3">{p.periodPicker ?? <h2 className="text-lg font-bold text-slate-950">{p.period}</h2>}<span className="rounded-md bg-slate-100 px-2 py-1 text-xs font-semibold text-slate-700">{p.preliminary ? 'Рабочий расчёт' : 'Сверка с финальным'}</span></div>
      <div className={p.layoutReview ? "flex min-w-0 items-center gap-2" : "flex flex-wrap gap-2"}>
        {p.exportDisabled && p.onReviewExport
          ? <button data-payroll-read-action className={button} type="button" disabled={p.reviewExporting} onClick={p.onReviewExport}>{p.reviewExporting ? 'Подготовка…' : p.layoutReview ? <><span className="md:hidden" aria-hidden="true">Для проверки</span><span className="sr-only md:not-sr-only">Скачать для проверки</span></> : 'Скачать для проверки'}</button>
          : <button data-payroll-read-action className={button} type="button" disabled={p.exportDisabled} onClick={p.onExport}>{p.layoutReview ? <><span className="md:hidden" aria-hidden="true">Excel</span><span className="sr-only md:not-sr-only">{p.exportLabel ?? 'Скачать ведомость'}</span></> : p.exportLabel ?? 'Скачать ведомость'}</button>}
        {p.onSave && <button type="button" className={button+(p.layoutReview ? " !border-slate-800 !bg-slate-800 !text-white hover:!bg-slate-700 disabled:!border-slate-200 disabled:!bg-slate-100 disabled:!text-slate-500 disabled:opacity-100" : "")} disabled={p.saveDisabled} aria-describedby={p.layoutReview && visibleSaveReason ? "payroll-visible-save-reason" : undefined} onClick={p.onSave}>{p.layoutReview ? <><span className="md:hidden" aria-hidden="true">Сохранить</span><span className="sr-only md:not-sr-only">Сохранить ведомость</span></> : 'Сохранить ведомость'}</button>}
      </div>
      {p.layoutReview && visibleSaveReason && <p id="payroll-visible-save-reason" className="w-full text-xs text-amber-900">
        <strong>Сохранение недоступно.</strong> {visibleSaveReason}
      </p>}
    </div>
    {p.layoutReview ? <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1 border-b border-slate-100 px-4 py-1.5" aria-label="Актуальность расчёта">
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-slate-600">
        <span className={p.mobileSummaryAbove ? 'hidden md:inline' : undefined}>{p.date === '—' ? 'Дата расчёта недоступна' : <>Данные по <strong className="font-semibold text-slate-800">{p.date}</strong> включительно</>}</span>
        {p.updatedAt && <span className={p.mobileSummaryAbove ? 'hidden md:inline' : undefined}>Проверено {p.updatedAt}</span>}
        {!p.costVerified && <span className="text-amber-900">Проверить себестоимость</span>}
        {p.stale && <span role="status" className="text-amber-900">Не удалось обновить</span>}
        {p.attendanceLoading && <span role="status">Рабочие дни обновляются…</span>}
      </div>
      <button data-payroll-read-action type="button" onClick={() => setReview(value => !value)} aria-expanded={review}
        aria-controls="payroll-preview-checks" className={`inline-flex min-h-11 items-center gap-1 rounded-md px-2.5 text-xs font-semibold focus-visible:outline focus-visible:outline-2 focus-visible:outline-[#8b5d3c] ${count || blocked
          ? 'bg-amber-50 text-amber-950 hover:bg-amber-100' : 'text-slate-600 hover:bg-slate-100'}`}>
        {review ? 'Свернуть сведения' : reviewLabel}
        <ChevronDown aria-hidden="true" className={`size-4 shrink-0 ${review ? 'rotate-180' : ''}`} />
      </button>
    </div> : <>
    <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-100 px-4 py-3 text-sm" aria-label="Актуальность расчёта">
      <div><p className="font-bold text-slate-900">{p.date === '—' ? 'Дата расчёта зарплаты пока недоступна' : `Зарплата рассчитана по ${p.date} включительно`}</p>
      {p.updatedAt && <p className='mt-1 text-xs text-slate-600'>Проверено {p.updatedAt}</p>}
      <p className={'mt-1 text-xs '+(p.costVerified ? 'text-emerald-800' : 'text-amber-800')}>{p.costVerified ? 'Себестоимость рассчитана в 1С' : 'Себестоимость требует проверки'}</p></div>
      {p.stale && <span role="status" className="text-xs text-amber-800">Не удалось обновить</span>}
    </div>
    {!p.layoutReview && totals}
    <div className="flex flex-wrap items-center justify-between gap-2 border-y border-slate-100 px-4 py-2">
      <button data-payroll-read-action type="button" onClick={()=>setReview(v=>!v)} aria-expanded={review} aria-controls="payroll-preview-checks" className={button+(count?' !border-amber-200 !bg-amber-50 !text-amber-950':'')}>{review?'Скрыть проверку':count?`Проверить · ${count}`:'Проверки пройдены'}</button>
      {p.attendanceLoading && <span role="status" className="text-xs text-slate-500">Рабочие дни обновляются…</span>}
      {(p.saveDisabled || p.exportDisabled) && <details className="max-w-full text-xs text-slate-600">
        <summary className="flex min-h-11 cursor-pointer items-center">Почему ведомость недоступна?</summary>
        <ul className="mb-2 max-w-xl list-disc space-y-1 pl-4">{[...new Set([...(p.saveDisabled ? p.saveReasons ?? [] : []), ...(p.exportDisabled ? p.exportReasons ?? [] : [])])].map(reason=><li key={reason}>{reason}</li>)}</ul>
        <p className="mb-2">Можно скачать начисления и замечания для проверки.</p>
      </details>}
    </div>
    </>}
    {p.layoutReview && totals}
    {review&&<section id="payroll-preview-checks" className="border-b border-slate-200 bg-slate-50 p-4" aria-label="Проверка расчёта">
      {p.layoutReview && <>
        <p className={`mb-2 text-xs ${p.costVerified ? 'text-slate-600' : 'text-amber-900'}`}>
          {p.costVerified ? 'Себестоимость рассчитана в 1С' : 'Себестоимость требует проверки'}
        </p>
        {blocked && blockReasons.length > 0 && <details className="mb-2 rounded-lg border border-slate-200 bg-white px-3 text-sm text-slate-700">
          <summary className="min-h-11 cursor-pointer py-3 font-semibold">Что мешает сохранить или скачать ведомость</summary>
          <ul className="list-disc space-y-1 pb-3 pl-4">{blockReasons.map(reason => <li key={reason}>{reason}</li>)}</ul>
        </details>}
      </>}
      {!count&&<p className="text-sm text-slate-600">Замечаний нет.</p>}
      <div className="grid gap-2">{sourceIssues.map(issue=>{
        const info=payrollReviewPresentation(issue);
        const busy = info.target === 'products' ? loading : info.target === 'advances' ? p.advancesLoading : info.target === 'attendance' ? p.attendanceLoading : false;
        const documents = info.target === 'advances' ? (p.advanceDocuments ?? []).filter(document => issue.includes(document.documentNumber)) : [];
        return <details key={issue} className="rounded-lg border border-slate-200 bg-white">
          <summary className="min-h-11 cursor-pointer px-3 py-3 text-sm font-semibold text-slate-900">{info.title}<span className="ml-2 font-normal text-slate-600">{info.reason}</span></summary>
          <div className="border-t border-slate-100 px-3 py-3 text-sm">
            {documents.map(document=><p key={document.documentNumber+document.employeeName} className="mb-2 text-slate-600">{document.documentDate} · {document.employeeName} · {money(document.amount)}</p>)}
            <p className="text-slate-700">{info.hint}</p>
            {info.reason !== issue && <details className="mt-2 text-xs text-slate-500"><summary className="min-h-8 cursor-pointer">Подробнее</summary><p className="pb-2">{issue}</p></details>}
            <button data-payroll-read-action type="button" disabled={Boolean(busy)} className={button+' mt-3'} onClick={()=>{
              if(info.target!=='products'){p.onSource(info.target, issue);return;}
              setError('');setLoading(true);void p.onProducts().then(setProducts).catch(()=>setError('Не удалось открыть товары. Попробуйте ещё раз.')).finally(()=>setLoading(false));
            }}>{busy ? 'Проверяю…' : info.action}</button>
            {info.target==='products'&&error&&<p role="alert" className="mt-2 text-sm text-amber-800">{error}</p>}
          </div>
        </details>;
      })}
      {employeeIssues.map(e=><details key={e.employeeName} className="rounded-lg border border-slate-200 bg-white">
        <summary className="min-h-11 cursor-pointer px-3 py-3 text-sm font-semibold">{payrollDisplayName(e.employeeName, p.periodKey)}<span className="ml-2 font-normal text-slate-600">{e.reasons.join('; ') || 'Проверить начисление'}</span></summary>
        <div className="border-t border-slate-100 px-3 py-3 text-sm">
          {e.reasons.map(reason=><p key={reason} className="mb-2 text-slate-700">{payrollEmployeeReviewPresentation(reason).hint}</p>)}
          <button data-payroll-read-action type="button" className={button} onClick={()=>p.onEmployee(e.employeeName)}>Открыть карточку</button>
        </div>
      </details>)}
      {differences.map(r=><details key={r.employeeName} className="rounded-lg border border-slate-200 bg-white">
        <summary className="min-h-11 cursor-pointer px-3 py-3 text-sm font-semibold">{payrollDisplayName(r.employeeName, p.periodKey)} · отличается от утверждённого</summary>
        <div className="border-t border-slate-100 px-3 py-3"><p className="mb-3 text-sm text-slate-600">{r.detailDifferences.join(', ')}</p><button data-payroll-read-action className={button} onClick={()=>p.onEmployee(r.employeeName)}>Сравнить расчёт</button></div>
      </details>)}
      </div>
    </section>}
    <div className="grid gap-3 p-4 lg:grid-cols-2 min-[1100px]:grid-cols-3" aria-label="Начислено сотрудникам">
      {displayColumns.map((column, columnIndex) => <div key={columnIndex} className="grid min-w-0 content-start gap-3">
        {column.map(g => {
          if (!g.rows.length) return null;
          return <section key={g.name} className="overflow-hidden rounded-lg border border-slate-200" aria-label={g.name}>
            <h3 className={'px-3 py-2 text-xs font-bold '+payrollDepartmentTone(g.name)}>{g.name}</h3>
            <div className="divide-y divide-slate-100">{g.rows.map(r => {
              const needsReview = p.preliminary ? r.requiresReview : r.detailDifferences.length > 0;
              const reasons = employeeIssues.find(e => e.employeeName === r.employeeName)?.reasons ?? [];
              const reviewLabel = reasons.some(reason => /отработанн.*дн|не заполнены.*дни/i.test(reason)) ? 'Не заполнены дни'
                : reasons.some(reason => /опоздан/i.test(reason)) ? 'Не указаны опоздания'
                : reasons.length ? 'Уточнить данные сотрудника' : p.preliminary ? 'Открыть вопрос по сотруднику' : 'Есть отличия от финального';
              const deduction = Math.round((r.shadowGrossPay-r.advance-r.shadowNetPay)*100)/100;
              return <button data-payroll-read-action key={r.employeeName} type="button" onClick={()=>p.onEmployee(r.employeeName)} className="grid min-h-11 w-full grid-cols-[minmax(0,1fr)_auto] items-center gap-x-3 gap-y-1 px-3 py-2 text-left hover:bg-slate-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-slate-600">
                <span className="min-w-0 break-words text-sm font-semibold text-slate-900">{payrollDisplayName(r.employeeName, p.periodKey)}</span>
                <span className="whitespace-nowrap text-sm font-bold tabular-nums text-slate-950">{money(r.shadowGrossPay)}</span>
                {payrollIndividualNote(r.employeeName, p.periodKey ?? '', p.individualAttendanceNote) && <span className="col-span-2 text-xs font-medium text-amber-800">{payrollIndividualNote(r.employeeName, p.periodKey ?? '', p.individualAttendanceNote)}</span>}
                {needsReview && reviewLabel && <span title={reasons.join('\n')} className="col-span-2 text-xs font-medium text-amber-800">{reviewLabel}</span>}
                {p.advancesValid && (r.advance!==0 || deduction!==0) && <span className={p.layoutReview ? "col-span-2 hidden text-xs leading-relaxed text-slate-600 md:inline" : "col-span-2 text-xs leading-relaxed text-slate-600"}>
                  {r.advance!==0&&<>Аванс: {money(r.advance)} · </>}{deduction!==0&&<>Удержания: {money(deduction)} · </>}После авансов: {money(r.shadowNetPay)}
                </span>}
              </button>;
            })}</div>
          </section>;
        })}
      </div>)}
    </div>
    {!rows.length&&<p className="px-4 pb-4 text-sm text-slate-500">За выбранный месяц сотрудники не найдены.</p>}
    <p className="px-4 pb-3 text-xs text-slate-500">{p.preliminary ? 'Предварительно · оклады и минимумы за полный месяц.' : 'Утверждённая ведомость не меняется.'} Сумма после авансов — не фактический долг; выплаты — во вкладке «Выплаты».</p>
  </section>;
}
