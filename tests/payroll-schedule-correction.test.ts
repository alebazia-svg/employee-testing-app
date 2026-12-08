import assert from 'node:assert/strict';
import test from 'node:test';
import { applyPayrollScheduleCorrections } from '../lib/payroll-schedule-correction';

const input = {
  periodKey: '2026-11',
  today: '2026-11-25',
  dates: ['2026-11-01', '2026-11-02'],
  monthOpen: true,
};

test('cancelling a manual confirmation retains independently recorded dates', () => {
  const correction = { date: '2026-11-01', status: 'reset' } as const;
  assert.deepEqual(applyPayrollScheduleCorrections({ ...input, corrections: [correction, correction] }), input.dates);
  assert.equal(input.dates.length, 2);
});

test('a workday adds a missing date, with the last correction winning and no duplicates', () => {
  assert.deepEqual(applyPayrollScheduleCorrections({
    ...input,
    corrections: [
      { date: '2026-11-01', status: 'reset' },
      { date: '2026-11-01', status: 'working' },
      { date: '2026-11-03', status: 'working' },
      { date: '2026-11-03', status: 'working' },
    ],
  }), ['2026-11-01', '2026-11-02', '2026-11-03']);
});

test('closed months, today, and future dates retain their original accounting', () => {
  assert.deepEqual(applyPayrollScheduleCorrections({
    ...input, monthOpen: false, corrections: [{ date: '2026-11-01', status: 'reset' }],
  }), input.dates);
  assert.deepEqual(applyPayrollScheduleCorrections({
    ...input, corrections: [{ date: input.today, status: 'working' }, { date: '2026-11-26', status: 'working' }],
  }), input.dates);
});

test('cancelling a manual confirmation removes only the added date', () => {
  assert.deepEqual(applyPayrollScheduleCorrections({ ...input, corrections: [
    { date: '2026-11-03', status: 'working' },
    { date: '2026-11-03', status: 'reset' },
  ] }), input.dates);
});

test('a recorded day can be excluded and restored without changing the source dates', () => {
  const exclusion = { date: '2026-11-01', status: 'exclude' } as const;
  const restoration = { date: '2026-11-01', status: 'restore' } as const;
  assert.deepEqual(applyPayrollScheduleCorrections({ ...input, corrections: [exclusion] }), ['2026-11-02']);
  assert.deepEqual(applyPayrollScheduleCorrections({ ...input, corrections: [exclusion, restoration] }), input.dates);
  assert.deepEqual(applyPayrollScheduleCorrections({ ...input, monthOpen: false, corrections: [exclusion] }), input.dates);
});
