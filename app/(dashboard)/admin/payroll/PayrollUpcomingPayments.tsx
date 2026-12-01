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
  forecast?: boolean;
  onOpen?: () => void;
};

export function PayrollUpcomingPayments({ dates, source, message }: {
  dates: { label: string; caption?: string; wide?: boolean; amountLabel?: string; totalLabel?: string; rows: UpcomingPaymentRow[] }[];
  source: {
    status: string;
    approved: boolean;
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
          <dt className="text-slate-600">Начисления</dt>
          <dd className={source.approved ? "font-semibold text-emerald-800" : source.accrualsOutdated ? "font-semibold text-amber-900" : "font-semibold text-slate-900"}>{source.status}</dd>
          {source.accrualThrough && <dd className="text-slate-600">по {source.accrualThrough} включительно</dd>}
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
    <div className="grid gap-3 lg:grid-cols-2">
      {dates.map(({ label, caption, wide, amountLabel, totalLabel, rows }) => {
        const ready = rows.filter(row => row.amount !== null);
        const unresolved = rows.filter(row => row.amount === null);
        const subtotal = ready.reduce((sum, row) => sum + (row.amount ?? 0), 0);
        const statusLabel = unresolved.length
          ? `${ready.length ? 'Частичный итог · к сверке' : 'К сверке'}: ${unresolved.length}`
          : totalLabel ?? (amountLabel ? undefined : 'Итого к выдаче');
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
              {amountLabel && ready.length > 0 && <p className="text-xs font-medium text-slate-700">{amountLabel}</p>}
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
                {row.amount !== null && <div className="shrink-0 text-right">
                  {row.paidAmount !== undefined && <p className="text-xs text-slate-600">К выдаче по расчёту</p>}
                  <span className="text-sm font-semibold tabular-nums">{money(row.amount)}</span>
                </div>}
              </li>)}
            </ul>
          </Fragment> : null)}
        </article>;
      })}
    </div>
  </section>;
}
