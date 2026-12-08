'use client';

import { useState } from 'react';
import type { PayrollAttendanceSnapshotPayload } from '@/lib/payroll-attendance-snapshot';
import { PayrollDraftStatus, type usePayrollDraftSync } from './PayrollDraftSync';
import type { PayrollAttendancePreviewResponse, PayrollManualInput } from '@/lib/payroll-calculation-engine';

type Employee = {
  employeeName: string;
  workedDays: number | null;
  dayRate: number;
  grossPay: number;
  salaryRule: string;
  daysSource: string;
};

const money = new Intl.NumberFormat('ru-RU', { style: 'currency', currency: 'RUB' });
const dateLabel = new Intl.DateTimeFormat('ru-RU', { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC' });

export function PayrollWorkdayCorrection({ employees, attendance, manual, sync, onApply }: {
  employees: Employee[];
  attendance: (PayrollAttendancePreviewResponse & Pick<PayrollAttendanceSnapshotPayload, 'dayReviewSources'>) | null;
  manual: Record<string, PayrollManualInput>;
  sync: ReturnType<typeof usePayrollDraftSync>;
  onApply: (name: string, input: PayrollManualInput) => void;
}) {
  const [name, setName] = useState('');
  const [date, setDate] = useState('');
  const candidates = employees.flatMap(employee => {
    if (employee.salaryRule !== 'standard' || employee.daysSource !== 'attendance' || !employee.workedDays) return [];
    const source = attendance?.attendanceSources?.find(row => row.employee === employee.employeeName);
    const review = attendance?.dayReviewSources?.find(row => row.employee === employee.employeeName && row.kind === 'form');
    const dates = [...new Set([...(review?.dates ?? []), ...(source?.appDates ?? []), ...(source?.googleFallbackDates ?? []),
      ...(source?.ownerConfirmedDates ?? []), ...(source?.calendarConfirmedDates ?? [])])]
      .filter(day => !source?.calendarExcludedDates?.includes(day)).sort();
    return dates.length === employee.workedDays ? [{ ...employee, dates }] : [];
  });
  const employee = candidates.find(row => row.employeeName === name);
  const input = manual[name];
  const selectedDate = date || input?.excludedWorkday || '';
  const alreadyAdjusted = Boolean(input?.source === 'manualCorrection' && !input.excludedWorkday
    && Number(input.workedDays) !== employee?.workedDays);
  const disabled = !sync.enabled || !sync.ready || sync.saving || sync.locked;
  const valid = employee && employee.dates.includes(selectedDate);
  const applied = valid && input?.excludedWorkday === selectedDate;
  const saved = applied && sync.state.record?.payload?.manual[name]?.excludedWorkday === selectedDate && !sync.dirty;

  return (
    <section aria-label='Корректировка рабочего дня' className='grid gap-3 rounded-lg border border-slate-200 bg-white p-3 text-sm'>
      <h3 className='font-semibold text-slate-900'>Исключить день из начислений</h3>
      <div className='grid gap-3 sm:grid-cols-2'>
        <label className='grid gap-1'>Сотрудник
          <select className='min-h-11 rounded-lg border border-slate-300 px-2' disabled={disabled || !candidates.length} value={name}
            onChange={event => { setName(event.target.value); setDate(''); }}>
            <option value=''>Выберите сотрудника</option>
            {candidates.map(row => <option key={row.employeeName}>{row.employeeName}</option>)}
          </select>
        </label>
        <label className='grid gap-1'>Рабочий день
          <select className='min-h-11 rounded-lg border border-slate-300 px-2' disabled={disabled || !employee || alreadyAdjusted}
            value={selectedDate} onChange={event => setDate(event.target.value)}>
            <option value=''>Выберите дату</option>
            {employee?.dates.map(day => <option key={day} value={day}>{dateLabel.format(new Date(day))}</option>)}
          </select>
        </label>
      </div>
      {alreadyAdjusted && <p>В этом черновике уже есть ручная правка числа дней сотрудника.</p>}
      {!candidates.length && <p>{attendance ? 'Подтверждённые даты не совпали с количеством дней в ведомости.' : 'Загружаем подтверждённые даты…'}</p>}
      {valid && <p>{employee.workedDays} → {employee.workedDays! - 1} дней · −{money.format(employee.dayRate)} · начислено {money.format(employee.grossPay - employee.dayRate)}</p>}
      <div className='flex flex-wrap gap-2'>
        <button type='button' className='min-h-11 rounded-lg border px-3 font-semibold disabled:opacity-50'
          disabled={disabled || !valid || !input || alreadyAdjusted || Boolean(applied)} onClick={() => {
            if (!valid || !input || employee.workedDays === null) return;
            onApply(name, { ...input, source: 'manualCorrection', workedDays: String(employee.workedDays - 1), excludedWorkday: selectedDate });
          }}>Применить к черновику</button>
        {applied && <PayrollDraftStatus sync={sync} compact saveLabel='Сохранить черновик' />}
      </div>
      {saved && <p role='status'>Черновик сохранён. Утверждённая ведомость действует.</p>}
    </section>
  );
}
