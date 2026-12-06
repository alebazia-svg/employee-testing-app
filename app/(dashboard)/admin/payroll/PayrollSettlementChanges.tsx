import { payrollDisplayName } from '@/lib/payroll-display-name';
import type { PayrollSettlementComparison } from '@/lib/payroll-settlement-archive';

const rubles = new Intl.NumberFormat('ru-RU', {
  style: 'currency', currency: 'RUB', minimumFractionDigits: 0, maximumFractionDigits: 2,
});
const fields = [
  ['paidMinor', 'Выдано за месяц'],
  ['advanceMinor', 'Из них авансы'],
  ['remainingMinor', 'Расчётный остаток'],
] as const;
const money = (minor: number | null | undefined) =>
  typeof minor === 'number' ? rubles.format(minor / 100) : 'Нет данных';
const difference = (before: number | null | undefined, now: number | null | undefined) =>
  typeof before === 'number' && typeof now === 'number' ? now - before : null;

export function PayrollSettlementChanges({ period, comparison, unavailable, example }: {
  period: string; comparison?: PayrollSettlementComparison; unavailable?: boolean; example?: boolean;
}) {
  const checkedAt = comparison && Number.isFinite(Date.parse(comparison.checkedAt))
    ? new Intl.DateTimeFormat('ru-RU', { dateStyle: 'short', timeStyle: 'short', timeZone: 'Europe/Moscow' })
      .format(new Date(comparison.checkedAt)) : undefined;
  return <section aria-label='Расхождения по сотрудникам' className='mt-3 rounded-xl border border-slate-200 bg-white p-3 sm:p-4'>
    <div className='mb-2 flex flex-wrap items-baseline justify-between gap-2'>
      <h2 className='font-bold text-slate-950'>Что изменилось после закрытия</h2>
      {checkedAt && <p className='text-xs text-slate-600'>Проверка 1С: {checkedAt} МСК</p>}
    </div>
    {example && <p className='mb-2 text-xs text-slate-600'>Демонстрация. Сумма при закрытии условная, текущая сумма взята из 1С.</p>}
    {unavailable ? <p className='text-sm text-amber-900'>Сравнение недоступно: нет свежей сверки с 1С. Сохранённые суммы доступны ниже.</p>
      : !comparison ? <p className='text-sm text-slate-600'>Сравнение появится после чтения свежих данных 1С.</p>
      : !comparison.rows.length ? <p className='text-sm text-slate-600'>По сотрудникам суммы выплат и расходники совпали. Проверьте изменения в начислениях или других движениях за этот период.</p>
      : <ul className='divide-y divide-slate-100'>
        {comparison.rows.map(row => {
          const paidDelta = difference(row.before?.paidMinor, row.current?.paidMinor);
          const advanceDelta = difference(row.before?.advanceMinor, row.current?.advanceMinor);
          const remainingDelta = difference(row.before?.remainingMinor, row.current?.remainingMinor);
          const sameDifference = paidDelta !== null && paidDelta !== 0 && advanceDelta === 0 && remainingDelta === -paidDelta;
          return <li key={row.name} className='py-2.5'>
            <h3 className='text-sm font-semibold text-slate-900'>{payrollDisplayName(row.name, period)}</h3>
            {fields.filter(([field]) => field === 'paidMinor'
              || (row.before?.[field] !== row.current?.[field] && (field !== 'remainingMinor' || !sameDifference)))
              .map(([field, label]) => {
                const before = row.before?.[field];
                const now = row.current?.[field];
                const delta = difference(before, now);
                const message = delta === null ? 'Сумму пока нельзя сопоставить'
                  : delta === 0 ? 'Сумма совпадает'
                    : field === 'paidMinor' ? `В 1С учтено на ${money(Math.abs(delta))} ${delta < 0 ? 'меньше' : 'больше'}`
                      : `На ${money(Math.abs(delta))} ${delta < 0 ? 'меньше' : 'больше'}`;
                return <div key={field} className='mt-1 grid grid-cols-2 gap-x-3 gap-y-1 rounded-lg bg-slate-50 px-3 py-2 tabular-nums lg:grid-cols-[minmax(9rem,1fr)_1fr_1fr_1.6fr]'>
                  <p className='col-span-2 self-center text-xs font-semibold text-slate-700 lg:col-span-1'>{label}</p>
                  <div><p className='text-xs text-slate-600'>При закрытии</p><p className='break-words text-sm font-semibold'>{money(before)}</p></div>
                  <div><p className='text-xs text-slate-600'>Сейчас по 1С</p><p className='break-words text-sm font-semibold'>{money(now)}</p></div>
                  <p className={`col-span-2 self-center text-xs font-semibold lg:col-span-1 ${delta !== 0 ? 'text-amber-900' : 'text-slate-600'}`}>
                    {message}
                  </p>
                </div>;
              })}
            {row.receipts.length > 0 && <ul className='mt-1.5 space-y-1 text-xs text-slate-700'>
              {row.receipts.map(receipt => {
                const repeatsEmployeeAmounts = row.receipts.length === 1
                  && receipt.beforeMinor === row.before?.paidMinor && receipt.currentMinor === row.current?.paidMinor;
                return <li key={receipt.key}>
                  Проверьте расходник № {receipt.number}
                  {!repeatsEmployeeAmounts && <>: {receipt.beforeMinor === null ? 'не учтён при закрытии' : money(receipt.beforeMinor)}
                    {' → '}{receipt.currentMinor === null ? 'сейчас не учтён' : money(receipt.currentMinor)}</>}
                  {receipt.advanceChanged && ' · изменился зачёт аванса'}
                  {receipt.detailsChanged && ' · изменились реквизиты документа'}
                </li>;
              })}
            </ul>}
          </li>;
        })}
      </ul>}
  </section>;
}
