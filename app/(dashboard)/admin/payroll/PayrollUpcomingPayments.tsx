import { Fragment } from 'react';

const money = (minor: number) => new Intl.NumberFormat('ru-RU', {
  style: 'currency', currency: 'RUB', minimumFractionDigits: minor % 100 ? 2 : 0,
}).format(minor / 100);

export type UpcomingPaymentRow = {
  name: string;
  amount: number | null;
  basis: string;
  forecast?: boolean;
  onOpen?: () => void;
};

export function PayrollUpcomingPayments({ dates, source, message }: {
  dates: { label: string; caption?: string; wide?: boolean; totalLabel?: string; rows: UpcomingPaymentRow[] }[];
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
        <a data-payroll-read-action href="#payroll-actual-payments" className="inline-flex min-h-8 items-center gap-1 text-sm font-semibold text-slate-700 underline decoration-slate-400 underline-offset-4 hover:text-slate-950">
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
            {source.cashReadLabel ?? (source.sourceUnavailable ? 'Недоступны' : 'Проверяются')}
          </dd>
        </div>
      </dl>
      {message && <p role={source.sourceUnavailable ? "alert" : "status"} className="mt-2 text-sm text-slate-700">{message}</p>}
    </div>
    <div className="grid gap-3 lg:grid-cols-2">
      {dates.map(({ label, caption, wide, totalLabel, rows }) => {
        const ready = rows.filter(row => row.amount !== null);
        const unresolved = rows.filter(row => row.amount === null);
        const subtotal = ready.reduce((sum, row) => sum + (row.amount ?? 0), 0);
        const sections = [
          { label: '', rows: ready },
          { label: 'Требуется уточнение', rows: unresolved },
        ];
        return <article key={label} className={`min-w-0 overflow-hidden rounded-xl border border-slate-200 bg-white ${wide ? "lg:col-span-2" : ""}`}>
          <div className="flex flex-wrap items-end justify-between gap-2 border-b border-slate-200 bg-[#faf3ed] px-4 py-3">
            <div>
              <h3 className="text-base font-bold text-slate-950">{label}</h3>
              {caption && <p className="text-xs text-slate-600">{caption}</p>}
            </div>
            <div className="text-right">
              <strong className="text-xl leading-tight tabular-nums">{ready.length ? money(subtotal) : 'Сумма уточняется'}</strong>
              <p className={unresolved.length ? "text-xs font-medium text-amber-900" : "text-xs text-slate-600"}>
                {unresolved.length ? ready.length ? `Частичный итог · к сверке: ${unresolved.length}` : `К сверке: ${unresolved.length}` : totalLabel ?? 'Итого к выдаче'}
              </p>
            </div>
          </div>
          {sections.map(section => section.rows.length ? <Fragment key={section.label}>
            {section.label && <h4 className="bg-slate-50 px-4 py-2 text-xs font-semibold text-slate-600">{section.label}</h4>}
            <ul className="divide-y divide-slate-100">
              {section.rows.map(row => <li key={row.name} className="flex items-start justify-between gap-3 px-4 py-2">
                <div className="min-w-0">
                  {row.onOpen
                    ? <button data-payroll-read-action type="button" className="text-left text-sm font-semibold text-slate-900 underline-offset-2 hover:underline" onClick={row.onOpen}>{row.name}</button>
                    : <p className="text-sm font-semibold text-slate-900">{row.name}</p>}
                  <p className="text-xs text-slate-600">{row.basis}</p>
                </div>
                {row.amount !== null && <span className="shrink-0 text-sm font-semibold tabular-nums">{money(row.amount)}</span>}
              </li>)}
            </ul>
          </Fragment> : null)}
        </article>;
      })}
    </div>
  </section>;
}
