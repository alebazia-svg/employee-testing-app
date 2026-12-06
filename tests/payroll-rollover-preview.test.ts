import assert from 'node:assert/strict';
import test from 'node:test';
import { buildEmployeePaymentPlan, monthlyPayrollRemainingMinor } from '../lib/payroll-upcoming-plan';
import { parsePayrollRolloverScenario, payrollRolloverDate, projectFullyPaidPlan } from '../lib/payroll-rollover-preview';

const november = '2026-11';
const accrual = { name: 'Даудова Татьяна', grossPay: 15_000, dayPay: 0, fixedDeduction: 0, advance: 0 };

test('17 December preview projects the remaining payout without editing the original plan', () => {
  const plan = buildEmployeePaymentPlan({ ...accrual, documents: [] }, november, null, payrollRolloverDate);
  assert.equal(monthlyPayrollRemainingMinor(plan), 1_500_000);
  const result = projectFullyPaidPlan(plan);
  assert.equal(result.addedMinor, 1_500_000);
  assert.equal(result.plan.secondPaid, 1_500_000);
  assert.equal(monthlyPayrollRemainingMinor(result.plan), 0);
  assert.equal(monthlyPayrollRemainingMinor(plan), 1_500_000);
});

test('preview does not project payments when the source could not be reconciled', () => {
  const plan = buildEmployeePaymentPlan({ ...accrual, documents: null }, november, null, payrollRolloverDate);
  const result = projectFullyPaidPlan(plan);
  assert.equal(result.addedMinor, 0);
  assert.equal(monthlyPayrollRemainingMinor(result.plan), null);
  assert.equal(parsePayrollRolloverScenario('other'), undefined);
});
