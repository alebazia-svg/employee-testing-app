'use client';
import { useRef, useState } from 'react';

type CorrectionMode = 'working' | 'reset' | 'exclude' | 'restore';
const correctionCopy = {
  working: ['Учесть день как рабочий', 'Выход за прошедший день появится в календаре и в открытом расчёте зарплаты, если она считается по дням. Время прихода останется пустым.', 'Сохранить рабочий день'],
  reset: ['Отменить ручное исправление', 'Календарь снова определит день по QR и времени окончания работы. История исправления сохранится.', 'Отменить исправление'],
  exclude: ['Исключить день из начислений', 'Из открытого расчёта уйдёт этот рабочий день. Отметки прихода и ухода останутся в Контроле дня.', 'Исключить день'],
  restore: ['Вернуть день в начисления', 'Рабочий день снова будет учтён в открытом расчёте. Причина останется в истории.', 'Вернуть день'],
} as const;

export function TeamCalendarCorrection({ employeeId, date, correctionId, active, canMarkWorking, payroll }: {
  employeeId: number; date: string; correctionId: string | null; active: boolean; canMarkWorking: boolean;
  payroll?: { id: string | null; excluded: boolean; closed: boolean };
}) {
  const [mode, setMode] = useState<CorrectionMode | null>(null);
  const [reason, setReason] = useState(''), [error, setError] = useState(''), [busy, setBusy] = useState(false), [stale, setStale] = useState(false);
  const operation = useRef<{ signature: string; id: string } | null>(null);
  const open = (next: CorrectionMode) => { setMode(next); setReason(''); setError(''); operation.current = null; };
  async function save() {
    if (!mode || busy || !reason.trim()) return;
    setBusy(true); setError('');
    const signature = `${mode}:${reason.trim()}`;
    if (operation.current?.signature !== signature) operation.current = { signature, id: crypto.randomUUID() };
    try {
      const response = await fetch('/api/admin/workday/corrections', { method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'mark_calendar_working', userId: employeeId, date, reason: reason.trim(), status: mode,
          requestId: operation.current.id, expectedCorrectionId: mode === 'exclude' || mode === 'restore' ? payroll?.id ?? null : correctionId }) });
      const data = await response.json().catch(() => null);
      if (!response.ok) { setStale(response.status === 409); throw new Error(data?.error || 'Исправление не сохранено. Повторите попытку.'); }
      window.location.reload();
    } catch (e) { setError(e instanceof Error ? e.message : 'Нет связи. Текст причины сохранён в этой форме. Повторите попытку.'); }
    finally { setBusy(false); }
  }
  if (!mode) return <div className='mt-4 flex flex-wrap gap-2'>
    {canMarkWorking && <button type='button' className='team-button' onClick={() => open('working')}>Работал, но забыл QR</button>}
    {active && <button type='button' className='team-button' onClick={() => open('reset')}>Отменить ручное исправление</button>}
    {payroll && (payroll.closed
      ? <p className='text-sm text-stone-600'>Ведомость утверждена. День можно изменить через корректировку ведомости.</p>
      : <button type='button' className='team-button' onClick={() => open(payroll.excluded ? 'restore' : 'exclude')}>
          {payroll.excluded ? 'Вернуть день в начисления' : 'Исключить день из начислений'}
        </button>)}
  </div>;
  return <form className='mt-4 rounded-xl border border-stone-200 p-4' onSubmit={event => { event.preventDefault(); void save(); }}>
    <p className='font-semibold'>{correctionCopy[mode][0]}</p>
    <p className='mt-2 text-sm text-stone-600'>{correctionCopy[mode][1]}</p>
    <label className='mt-3 block text-sm font-medium'>Причина исправления
      <textarea required maxLength={500} rows={3} value={reason} disabled={busy} onChange={event => setReason(event.target.value)} className='mt-1 w-full rounded-lg border border-stone-300 p-2' />
    </label>
    {error && <p role='alert' className='mt-2 text-sm text-red-700'>{error}</p>}
    <div className='mt-3 flex flex-wrap gap-2'>
      {stale ? <button type='button' className='team-button' onClick={() => window.location.reload()}>Обновить день</button> : <button type='submit' className='team-button' disabled={busy || !reason.trim()}>{busy ? 'Сохраняем…' : correctionCopy[mode][2]}</button>}
      <button type='button' className='team-button' disabled={busy} onClick={() => { setMode(null); setStale(false); }}>Назад</button>
    </div>
  </form>;
}
