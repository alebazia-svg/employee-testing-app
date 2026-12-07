import { useState } from 'react';
import { payrollDisplayName } from '@/lib/payroll-display-name';
import { PAYROLL_PAYOUT_TOLERANCE_MINOR, PAYROLL_SETTLEMENT_TOLERANCE_MINOR, type PayrollSettlementDetail } from '@/lib/payroll-settlement-tolerance';

const money = (minor: number) => (minor / 100).toLocaleString('ru-RU', {
  style: 'currency', currency: 'RUB', maximumFractionDigits: 2, minimumFractionDigits: 0,
});

export function PayrollSettlementTolerance({ rows, period, section = 'all' }: {
  rows: PayrollSettlementDetail[]; period?: string; section?: 'all' | 'warnings' | 'details' | 'collapsed-details';
}) {
  const [openFromLink] = useState(() => typeof window !== 'undefined' && window.location.hash === '#payroll-reconciliation-details');
  const warnings = rows.filter(row => row.needsReview);
  const details = rows.filter(row => !row.needsReview
    && (row.savedApprovedMinor !== undefined || row.paidMinor !== row.postedMinor || Boolean(row.payoutDifferenceMinor) || row.approvedMinor !== row.postedMinor
      && Math.abs(row.approvedMinor - row.postedMinor) <= PAYROLL_SETTLEMENT_TOLERANCE_MINOR));
  if (!warnings.length && !details.length) return null;

  function rowAmounts(row: PayrollSettlementDetail) {
    const due = row.postedMinor - row.paidMinor;
    const payoutDifference = row.payoutDifferenceMinor;
    const acceptedPayoutDifference = !row.needsReview && row.paidMinor > 0
      && payoutDifference !== undefined && payoutDifference !== 0 && Math.abs(payoutDifference) <= PAYROLL_PAYOUT_TOLERANCE_MINOR;
    const difference = row.postedMinor - row.approvedMinor;
    const compare = row.final || (row.paidMinor === row.postedMinor && Math.abs(difference) <= PAYROLL_SETTLEMENT_TOLERANCE_MINOR);
    return <li key={row.name} className='py-2'>
      <p className='font-semibold'>{payrollDisplayName(row.name, period)}</p>
      <p className='mt-0.5 tabular-nums'>
        {
          row.savedApprovedMinor !== undefined
            ? <>В сохранённой ведомости {money(row.savedApprovedMinor)} · Согласованный оклад {money(row.approvedMinor)} · </>
            : compare && <>По ведомости {money(row.approvedMinor)} · </>
        }
        Начислено в 1С {money(row.postedMinor)} · Выдано {money(row.paidMinor)}
      </p>
      <p className='mt-0.5 tabular-nums'>
        {compare && difference !== 0 && <>В 1С начислено на {money(Math.abs(difference))} {difference < 0 ? 'меньше' : 'больше'}{row.needsReview ? '.' : ' · '}</>}
        {!row.needsReview && (due < 0 ? `По проведённому выдано на ${money(-due)} больше`
          : `По проведённому осталось ${money(due)}`)}
        {acceptedPayoutDifference && ' · в пределах допуска по выдаче'}
        {!row.final && ' · итог месяца в 1С ещё не подтверждён'}
      </p>
    </li>;
  }

  return <>
    {(section === 'all' || section === 'warnings') && warnings.length > 0 && <section role='status' aria-label='Суммы требуют сверки' className='mt-3 rounded-lg border border-amber-200 bg-amber-50 px-4 py-2 text-sm text-amber-950'>
      <h3 className='font-semibold'>Проверьте начисление в 1С</h3>
      <p>Расхождение с ведомостью больше {money(PAYROLL_SETTLEMENT_TOLERANCE_MINOR)}. Месяц остаётся открытым.</p>
      <ul className='divide-y divide-amber-200'>{warnings.map(rowAmounts)}</ul>
    </section>}
    {(section === 'all' || section === 'collapsed-details') && details.length > 0 && <details id='payroll-reconciliation-details' open={openFromLink || undefined} className='mt-3 rounded-lg border border-slate-200 px-4 text-sm text-slate-700'>
      <summary className='min-h-11 cursor-pointer py-3 font-semibold'>Детали сверки с 1С</summary>
      <ul className='divide-y divide-slate-100 border-t border-slate-100'>{details.map(rowAmounts)}</ul>
    </details>}
    {section === 'details' && details.length > 0 && <section id='payroll-reconciliation-details' aria-label='Суммы по сверке'>
      <h3 className='font-semibold text-slate-900'>Суммы по сверке</h3>
      <ul className='divide-y divide-slate-100'>{details.map(rowAmounts)}</ul>
    </section>}
  </>;
}
