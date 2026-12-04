import { Fragment } from 'react';

const money = (minor: number) => new Intl.NumberFormat('ru-RU', {
  style: 'currency', currency: 'RUB', minimumFractionDigits: minor % 100 ? 2 : 0,
}).format(minor / 100);

export type UpcomingPaymentRow = {
  name: string;
  amount: number | null;
  basis: string;
  overpaid?: number;
  paidAmount?: number;
  fromOneC?: boolean;
  byAgreement?: boolean;
  forecast?: boolean;
  scheduledSalary?: number;
  onOpen?: () => void;
};

type PaymentDate = { label: string; past?: boolean; next?: boolean; separateSchedule?: boolean; caption?: string; wide?: boolean; totalLabel?: string; issued?: number; rows: UpcomingPaymentRow[] };
type EmployeeLink = Pick<UpcomingPaymentRow, 'name' | 'onOpen'> & { note?: string };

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
              : row.amount === null ? <span aria-label="Сумма недоступна" className="text-slate-500">—</span>
                : <>{row.amount > 0 || row.forecast
                    ? <strong className={dates[i].past ? "whitespace-nowrap text-amber-900" : "whitespace-nowrap"}>{money(row.amount)}</strong>
                    : row.paidAmount === undefined && !row.overpaid && !row.scheduledSalary && <span className="sr-only">Нет суммы к выдаче</span>}
                  {row.paidAmount !== undefined && <span className="block text-xs text-slate-600">Выдано {money(row.paidAmount)}</span>}
                  {row.overpaid !== undefined && row.overpaid > 0 && <span className="inline-block whitespace-nowrap text-xs font-medium text-amber-900">Сверх расчёта {money(row.overpaid)}</span>}
                  {row.forecast && <span className="block text-xs text-slate-600">После выплаты 16-го</span>}
                  {row.scheduledSalary && <span className="block text-xs text-slate-600">Оклад по графику {money(row.scheduledSalary)}</span>}
                  {row.byAgreement && <span className="block text-xs text-slate-600">По договорённости</span>}
                </>}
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

export function PayrollUpcomingPayments({ dates, mainDates, employees, source, message }: {
  dates: PaymentDate[];
  mainDates?: PaymentDate[];
  employees?: EmployeeLink[];
  source: {
    status: string;
    approved: boolean;
    toDate?: boolean;
    accrualThrough?: string;
    cashReadLabel?: string;
    sourceUnavailable: boolean;
    accrualsOutdated: boolean;
  };
  message?: string;
}) {
  return <section aria-labelledby="upcoming-payments" className="mb-5">
    <div className="mb-3">
      <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-1">
        <h2 id="upcoming-payments" tabIndex={-1} className="scroll-mt-24 text-lg font-bold text-slate-950">Предстоящие выплаты</h2>
        <a data-payroll-read-action href="#payroll-actual-payments" className="payroll-payment-jump inline-flex min-h-8 items-center gap-1 text-sm font-semibold text-slate-700">
          К фактическим выплатам <span aria-hidden="true">↓</span>
        </a>
      </div>
      <dl className="mt-2 flex flex-wrap gap-x-6 gap-y-2 rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 text-sm">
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
      </dl>
      {message && <p role={source.sourceUnavailable ? "alert" : "status"} className={source.sourceUnavailable
        ? "mt-2 rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-sm text-amber-950"
        : "mt-2 text-sm text-slate-700"}>{message}</p>}
    </div>
    {employees && employees.length > 0 && mainDates && <MonthlyPaymentTable dates={mainDates} employees={employees} toDate={source.toDate} />}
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
