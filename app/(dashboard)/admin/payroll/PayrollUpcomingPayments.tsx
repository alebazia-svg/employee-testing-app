import { Fragment, useEffect, useState, type ReactNode } from 'react';
import { ChevronDown } from 'lucide-react';

const money = (minor: number) => new Intl.NumberFormat('ru-RU', {
  style: 'currency', currency: 'RUB', minimumFractionDigits: minor % 100 ? 2 : 0,
}).format(minor / 100);

export type UpcomingPaymentRow = {
  name: string;
  amount: number | null;
  basis: string;
  caption?: string;
  overpaid?: number;
  paidAmount?: number;
  settled?: boolean;
  fromOneC?: boolean;
  byAgreement?: boolean;
  forecast?: boolean;
  scheduledSalary?: number;
  onOpen?: () => void;
};

type PaymentDate = { label: string; past?: boolean; next?: boolean; separateSchedule?: boolean; caption?: string; wide?: boolean; totalLabel?: string; issued?: number; rows: UpcomingPaymentRow[] };
type EmployeeLink = Pick<UpcomingPaymentRow, 'name' | 'onOpen'> & { note?: string };
export type PayrollReconciliationPanel = { content: ReactNode; notice?: string };

function MonthlyPaymentTable({ dates, employees, toDate }: { dates: PaymentDate[]; employees: EmployeeLink[]; toDate?: boolean }) {
  const perDate = dates.map(date => new Map(date.rows.map(row => [row.name, row])));
  return <div className="payroll-monthly-payment-wrap mb-3 overflow-x-auto rounded-xl border border-slate-200">
    <table className={`payroll-monthly-payment-table w-full table-fixed border-collapse text-sm ${dates.length > 2 ? 'payroll-monthly-payment-table-extra' : ''}`}>
      <colgroup><col />{dates.map(date => <col key={date.label}
        className={date.separateSchedule ? 'payroll-schedule-column payroll-separate-schedule-column' : 'payroll-schedule-column'} />)}</colgroup>
      <thead className="bg-slate-50 text-xs font-semibold text-slate-700">
        <tr><th scope="col" className="px-3 py-2 text-left">Сотрудник</th>{dates.map(date => (
          <th key={date.label} scope="col" data-payment-date={date.next ? 'next' : date.separateSchedule ? undefined : date.past ? 'past' : 'regular'} className="px-3 py-2 text-right">
            <span className="payroll-payment-date-label">{date.label}</span><br />
            {date.separateSchedule ? 'Отдельный график' : date.past ? 'Остаток с этой даты' : toDate ? 'По начисленному' : 'Осталось выдать'}
            {date.next && <span className="sr-only"> · Ближайшая дата выплаты</span>}
          </th>
        ))}</tr>
      </thead>
      <tbody>{employees.map(employee => {
        const entries = perDate.map(rows => rows.get(employee.name));
        const warnings = [...new Set(entries.flatMap(row => row?.amount === null && row.basis ? [row.basis] : []))];
        return <tr key={employee.name} className="border-t border-slate-100 align-middle">
          <th scope="row" className="px-3 py-1.5 text-left font-semibold">
            {employee.onOpen ? <button data-payroll-read-action type="button" className="payroll-plan-employee text-left" onClick={employee.onOpen}>{employee.name}</button> : employee.name}
            {employee.note && <p className="mt-0.5 text-xs font-normal text-slate-600">{employee.note}</p>}
            {warnings.map(warning => <p key={warning} className="mt-0.5 text-xs font-medium text-amber-900">{warning}</p>)}
          </th>
          {entries.map((row, i) => <td key={dates[i].label} className="px-3 py-1.5 text-right tabular-nums" title={row?.amount === null ? undefined : row?.basis || undefined}>
            {!row ? <span className="sr-only">Нет выплаты по графику</span>
              : row.amount === null ? <span className="text-xs text-slate-600">{row.caption ? 'Сумма уточняется' : <span aria-label="Сумма недоступна">—</span>}</span>
                : <>{row.amount > 0 || row.forecast || row.settled
                    ? <strong className={dates[i].past && !row.settled ? "whitespace-nowrap text-amber-900" : "whitespace-nowrap"}>{money(row.amount)}</strong>
                    : row.paidAmount === undefined && !row.overpaid && !row.scheduledSalary && <span className="sr-only">Нет суммы к выдаче</span>}
                  {row.paidAmount !== undefined && <span className="block text-xs text-slate-600">Выдано {money(row.paidAmount)}</span>}
                  {row.overpaid !== undefined && row.overpaid > 0 && <span className="inline-block whitespace-nowrap text-xs font-medium text-amber-900">Сверх расчёта {money(row.overpaid)}</span>}
                  {row.forecast && <span className="block text-xs text-slate-600">После выплаты 16-го</span>}
                  {row.scheduledSalary && <span className="block text-xs text-slate-600">Оклад по графику {money(row.scheduledSalary)}</span>}
                  {row.byAgreement && <span className="block text-xs text-slate-600">По договорённости</span>}
                </>}
            {row?.caption && <span className="block text-xs text-slate-600">{row.caption}</span>}
          </td>)}
        </tr>;
      })}</tbody>
      <tfoot className="border-t bg-[#faf3ed] tabular-nums">
        <tr><th scope="row" className="px-3 py-2 text-left">{toDate && !dates.some(date => date.rows.some(row => row.byAgreement)) ? 'Итого по начисленному' : 'Итого к выдаче'}</th>{dates.map(date => {
          const known = date.rows.filter(row => row.amount !== null);
          const unresolved = date.rows.length - known.length;
          return <td key={date.label} data-payment-date={date.next ? 'next' : undefined} className="px-3 py-2 text-right">
            <strong className="whitespace-nowrap">{known.length || !unresolved ? money(known.reduce((sum, row) => sum + (row.amount ?? 0), 0)) : '—'}</strong>
            {unresolved ? <span className="block text-xs text-amber-900">Без суммы: {unresolved}</span>
              : date.totalLabel && <span className="block text-xs text-slate-600">{date.totalLabel}</span>}
          </td>;
        })}</tr>
        {dates.some(date => date.issued) && <tr className="border-t border-[#eadbd0] text-slate-700">
          <th scope="row" className="px-3 py-1.5 text-left text-xs font-medium">Выдано по 1С</th>
          {dates.map(({ label, issued, rows }) => <td key={label} className="px-3 py-1.5 text-right text-xs">
            {issued ? <><span className="whitespace-nowrap font-semibold">{money(issued)}</span>
              {rows.some(row => row.amount === null) && <span className="block text-amber-900">Частичный итог</span>}</> : null}
          </td>)}
        </tr>}
      </tfoot>
    </table>
  </div>;
}

export function PayrollUpcomingPayments({ dates, mainDates, employees, source, message, layoutReview, reconciliation, loading, settlementClosed }: {
  dates: PaymentDate[];
  layoutReview?: boolean;
  settlementClosed?: boolean;
  loading?: boolean;
  mainDates?: PaymentDate[];
  employees?: EmployeeLink[];
  source: {
    status: string;
    approved: boolean;
    toDate?: boolean;
    accrualThrough?: string;
    cashReadLabel?: string;
    sourceUnavailable: boolean;
    refreshing?: boolean;
    accrualsOutdated: boolean;
  };
  message?: string;
  reconciliation?: PayrollReconciliationPanel;
}) {
  const next = layoutReview ? mainDates?.find(date => date.next) : undefined;
  const nextIncludesAttendance = next?.rows.some(row => row.caption);
  const nextTotal = next && nextIncludesAttendance && next.rows.every(row => row.amount !== null)
    ? next.rows.reduce((sum, row) => sum + (row.amount ?? 0), 0) : undefined;
  const [reconciliationOpen, setReconciliationOpen] = useState(false);
  useEffect(() => {
    if (['#payroll-receipt-review', '#payroll-reconciliation-details'].includes(window.location.hash)) setReconciliationOpen(true);
  }, []);
  return <section aria-busy={loading} aria-labelledby="upcoming-payments" className="mb-5">
    <div className="mb-3">
      <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-1">
        <h2 id="upcoming-payments" tabIndex={-1} className="scroll-mt-24 text-lg font-bold text-slate-950">
          {settlementClosed ? 'Выплаты по графику' : 'Предстоящие выплаты'}
        </h2>
        {layoutReview && <a data-payroll-read-action href="#payroll-paid-details"
          onClick={() => {
            const details = document.getElementById('payroll-paid-details');
            if (details instanceof HTMLDetailsElement) details.open = true;
          }} className="inline-flex min-h-11 items-center gap-1.5 rounded-lg border border-slate-200 bg-slate-50 px-3 text-sm font-semibold text-slate-700 no-underline hover:border-slate-300 hover:bg-slate-100 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-slate-500">
          Фактические выплаты <ChevronDown aria-hidden="true" className="size-4 shrink-0" />
        </a>}
        {!layoutReview && <a data-payroll-read-action href="#payroll-actual-payments" className="payroll-payment-jump inline-flex min-h-8 items-center gap-1 text-sm font-semibold text-slate-700">
          К фактическим выплатам <span aria-hidden="true">↓</span>
        </a>}
      </div>
      {layoutReview ? <div className="mt-1 flex min-h-9 flex-wrap items-center gap-x-3 gap-y-1 text-xs text-slate-600" aria-label="Данные плана выплат">
        <span className={source.accrualsOutdated ? 'font-semibold text-amber-900' : 'font-medium text-slate-700'}>
          {source.toDate && !source.accrualsOutdated && source.accrualThrough
            ? `Начислено по ${source.accrualThrough} включительно`
            : <>{source.status}{source.accrualThrough && !source.approved && ` · по ${source.accrualThrough} включительно`}</>}
        </span>
        {reconciliation ? <button data-payroll-read-action type='button'
          aria-expanded={reconciliationOpen} aria-controls='payroll-reconciliation-panel' onClick={() => setReconciliationOpen(open => !open)}
          className='inline-flex min-h-9 items-center gap-1 rounded text-sm font-medium text-[#754725] hover:text-[#4c2b17] focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2'>
          Сверка с 1С{source.cashReadLabel ? ` · ${source.cashReadLabel}` : ''}
          <ChevronDown aria-hidden='true' className={`size-3.5 ${reconciliationOpen ? 'rotate-180' : ''}`} />
        </button> : <span className={source.sourceUnavailable ? 'text-amber-900' : undefined}>
          {source.cashReadLabel ? `Сверено с 1С · ${source.cashReadLabel}`
            : source.sourceUnavailable ? 'Расходники 1С: сверка недоступна' : loading ? null : 'Проверяем расходники 1С'}
        </span>}
        {source.cashReadLabel && (source.sourceUnavailable
          ? <span role="status" className="text-amber-900">Не удалось обновить выплаты. Показаны последние данные.</span>
          : source.refreshing && <span role="status">Обновляем выплаты в 1С…</span>)}
      </div> : <dl className="mt-2 flex flex-wrap gap-x-6 gap-y-2 rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 text-sm">
        <div className="flex flex-wrap items-baseline gap-x-2 gap-y-0.5">
          {source.toDate && !source.accrualsOutdated && source.accrualThrough ? <>
            <dt className="text-slate-600">Начислено по</dt>
            <dd className="font-semibold text-slate-900">{source.accrualThrough} включительно</dd>
          </> : <>
            <dt className="text-slate-600">Начисления</dt>
            <dd className={source.approved ? "font-semibold text-emerald-800" : source.accrualsOutdated ? "font-semibold text-amber-900" : "font-semibold text-slate-900"}>{source.status}</dd>
            {source.accrualThrough && <dd className="text-slate-600">по {source.accrualThrough} включительно</dd>}
          </>}
        </div>
        <div className="flex flex-wrap items-baseline gap-x-2 gap-y-0.5">
          <dt className="text-slate-600">Расходники 1С</dt>
          <dd className={source.sourceUnavailable ? "font-semibold text-amber-900" : "font-semibold tabular-nums text-slate-900"}>
            {source.cashReadLabel ?? (source.sourceUnavailable ? 'Пока не сверены' : 'Проверяются')}
          </dd>
        </div>
      </dl>}
      {reconciliation?.notice && <button data-payroll-read-action type='button'
        aria-expanded={reconciliationOpen} aria-controls='payroll-reconciliation-panel' onClick={() => setReconciliationOpen(open => !open)}
        className='mt-1 inline-flex min-h-10 items-center gap-2 rounded-lg bg-amber-50 px-3 text-left text-sm font-semibold text-amber-950 hover:bg-amber-100'>
        {reconciliation.notice}<ChevronDown aria-hidden='true' className={`size-4 shrink-0 ${reconciliationOpen ? 'rotate-180' : ''}`} />
      </button>}
      {reconciliation && <div id='payroll-reconciliation-panel' hidden={!reconciliationOpen}
        className='mt-2 space-y-3 rounded-lg border border-slate-200 p-3 text-sm text-slate-700'>
        {reconciliation.content}
      </div>}
      {message && <p role={source.sourceUnavailable ? "alert" : "status"} className={source.sourceUnavailable
        ? "mt-2 rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-sm text-amber-950"
        : "mt-2 text-sm text-slate-700"}>{message}</p>}
    </div>
    {loading && <div aria-hidden='true' className='h-14 rounded-xl border border-slate-100 bg-slate-50' />}
    {employees && employees.length > 0 && mainDates && <>
      <div className={next ? 'hidden md:block' : undefined}>
        <MonthlyPaymentTable dates={mainDates} employees={employees} toDate={source.toDate} />
      </div>
      {next && <div className="md:hidden">
        <h3 className="mb-2 flex flex-wrap justify-between gap-x-2 text-sm font-semibold text-[#754725]">
          <span>К выдаче сотрудникам{nextIncludesAttendance && ` · ${next.label}`}</span>
          {nextTotal !== undefined && <span className="whitespace-nowrap tabular-nums">{money(nextTotal)}</span>}
        </h3>
        <ul className="divide-y divide-slate-100 rounded-lg border border-slate-200">
          {next.rows.filter(row => row.amount === null || row.amount > 0).map(row => <li key={row.name}>
            <button data-payroll-read-action type="button" onClick={row.onOpen}
              className="flex min-h-12 w-full items-center justify-between gap-2 px-3 py-2 text-left text-sm font-semibold hover:bg-slate-50">
              <span>{row.name}{row.caption && <span className="block text-xs font-normal text-slate-600">{row.caption}</span>}</span><span className={row.amount === null ? 'text-xs text-amber-900' : 'whitespace-nowrap tabular-nums'}>
                {row.amount === null ? 'К сверке' : money(row.amount)}
              </span>
            </button>
          </li>)}
        </ul>
        <details className="mt-2 rounded-lg border border-slate-200">
          <summary className="min-h-11 cursor-pointer px-3 py-2.5 text-sm font-semibold">Все даты выплат</summary>
          <MonthlyPaymentTable dates={mainDates} employees={employees} toDate={source.toDate} />
        </details>
      </div>}
    </>}
    <div className="grid gap-3 lg:grid-cols-2">
      {dates.map(({ label, caption, wide, totalLabel, rows }) => {
        const ready = rows.filter(row => row.amount !== null);
        const unresolved = rows.filter(row => row.amount === null);
        const subtotal = ready.reduce((sum, row) => sum + (row.amount ?? 0), 0);
        const statusLabel = unresolved.length
          ? `${ready.length ? 'Частичный итог · к сверке' : 'К сверке'}: ${unresolved.length}`
          : totalLabel ?? 'Итого к выдаче';
        const sections = [
          { label: '', rows: ready },
          { label: 'Требуется уточнение', rows: unresolved },
        ];
        return <article key={label} className={`min-w-0 overflow-hidden rounded-xl border border-slate-200 bg-white ${wide ? "lg:col-span-2" : ""}`}>
          <div className="payroll-plan-date-heading flex flex-wrap items-end justify-between gap-2 border-b border-slate-200 bg-[#faf3ed] px-4 py-3">
            <div>
              <h3 className="text-base font-bold text-slate-950">{label}</h3>
              {caption && <p className="text-xs text-slate-600">{caption}</p>}
            </div>
            <div className="text-right">
              <strong className="text-xl leading-tight tabular-nums">{ready.length ? money(subtotal) : 'Сумма уточняется'}</strong>
              {statusLabel && <p className={unresolved.length ? "text-xs font-medium text-amber-900" : "text-xs text-slate-600"}>{statusLabel}</p>}
              {unresolved.length > 0 && ready.length > 0 && totalLabel && <p className="text-xs text-slate-600">{totalLabel}</p>}
            </div>
          </div>
          {sections.map(section => section.rows.length ? <Fragment key={section.label}>
            {section.label && <h4 className="bg-slate-50 px-4 py-2 text-xs font-semibold text-slate-600">{section.label}</h4>}
            <ul className="divide-y divide-slate-100">
              {section.rows.map(row => <li key={row.name} className="flex items-start justify-between gap-3 px-4 py-2">
                <div className="min-w-0">
                  {row.onOpen
                    ? <button data-payroll-read-action type="button" className="text-left text-sm font-semibold text-slate-900 hover:text-[#70472e]" onClick={row.onOpen}>{row.name}</button>
                    : <p className="text-sm font-semibold text-slate-900">{row.name}</p>}
                  {row.basis && <p className="text-xs text-slate-600">{row.basis}</p>}
                  {row.paidAmount !== undefined && <p className="mt-1 text-xs font-medium text-slate-700">Уже выдано по 1С {money(row.paidAmount)}</p>}
                  {row.overpaid !== undefined && row.overpaid > 0 && <p className="mt-1 text-xs font-medium text-amber-900">
                    {source.accrualsOutdated
                      ? `Выдано на ${money(row.overpaid)} больше предыдущего расчёта`
                      : `Сверх расчёта ${money(row.overpaid)} · к зачёту после подтверждения`}
                  </p>}
                </div>
                {row.amount !== null && (row.amount > 0 || row.paidAmount === undefined) && <div className="shrink-0 text-right">
                  {row.paidAmount !== undefined && <p className="text-xs text-slate-600">К выдаче по расчёту</p>}
                  {row.amount > 0 ? <span className="text-sm font-semibold tabular-nums">{money(row.amount)}</span>
                    : <span className="text-xs text-slate-500">Нет остатка</span>}
                </div>}
              </li>)}
            </ul>
          </Fragment> : null)}
        </article>;
      })}
    </div>
  </section>;
}
