import assert from 'node:assert/strict';
import test from 'node:test';
import { shouldRecheckPayrollControl as mayRetry } from '../lib/payroll-control-refresh';

test('a failed month close is retried and stops after the complete reconciliation loads', () => {
  const close = { hasFinalPayroll: false, period: '2026-11', currentPeriod: '2026-12' };
  assert.equal(mayRetry({ ...close, stale: true, finalReconciled: false }), true);
  assert.equal(mayRetry({ ...close, stale: false, finalReconciled: false }), true);
  assert.equal(mayRetry({ ...close, stale: false, finalReconciled: true }), false);
  assert.equal(mayRetry({ ...close, stale: true, hasFinalPayroll: true }), false);
});
test('a current successful period or a future period does not poll 1C again', () => {
  assert.equal(mayRetry({ hasFinalPayroll: false, stale: false, period: '2026-12', currentPeriod: '2026-12' }), false);
  assert.equal(mayRetry({ hasFinalPayroll: false, stale: true, period: '2027-01', currentPeriod: '2026-12' }), false);
});
