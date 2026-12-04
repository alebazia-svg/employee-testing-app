import type { EmployeePayrollView } from '@/lib/employee-payroll-view';

const money = new Intl.NumberFormat('ru-RU', { maximumFractionDigits: 2 });
const dateFormat = new Intl.DateTimeFormat('ru-RU', { day: 'numeric', month: 'long', timeZone: 'UTC' });

export function PersonalPaidPayroll({ salary }: { salary: EmployeePayrollView }) {
  return <div className='space-y-3'>
    <section aria-label='Получено за месяц' className='rounded-[24px] border border-[#e4ddd3] bg-gradient-to-br from-white via-[#faf7f2] to-[#f2e9df] px-5 py-4 text-[#252c30] shadow-[0_8px_24px_rgba(74,55,40,0.08)]'>
      <p className='text-sm font-semibold text-[#67645f]'>Получил за месяц</p>
      <p className='mt-1.5 text-[40px] font-bold leading-none tracking-tight tabular-nums'>{money.format(salary.paid!)} <span className='text-[25px] text-[#67645f]'>₽</span></p>
      <p className='mt-2 text-sm font-semibold text-[#365b48]'>{salary.remaining === 0 ? 'Выплачено полностью' : `Осталось получить ${money.format(salary.remaining!)} ₽`}</p>
      {salary.sourceFallback && salary.checkedAt && <p className='mt-1 text-xs text-[#625b52]'>Проверено {dateFormat.format(new Date(salary.checkedAt))}</p>}
    </section>
    {!!salary.receipts?.length && <section aria-labelledby='paid-payroll-dates' className='rounded-[22px] border border-[#e5ded4] bg-white px-4 pb-1 pt-3 text-[#24282d] shadow-sm'>
      <h2 id='paid-payroll-dates' className='text-sm font-bold'>Когда выплатили</h2>
      <ul className='divide-y divide-[#eee8e1] text-sm'>
        {salary.receipts.map((receipt, index) => <li key={`${receipt.date}-${index}`} className='grid grid-cols-[minmax(0,1fr)_auto] gap-x-3 py-2.5'>
          <div><time className='font-semibold' dateTime={receipt.date}>{dateFormat.format(new Date(`${receipt.date}T12:00:00Z`))}</time>
            <p className='mt-0.5 text-xs text-[#625b52]'>{receipt.advance ? 'Аванс' : 'Выплата зарплаты'}</p></div>
          <strong className='whitespace-nowrap text-right tabular-nums'>{money.format(receipt.amount)} ₽</strong>
        </li>)}
      </ul>
    </section>}
  </div>;
}
