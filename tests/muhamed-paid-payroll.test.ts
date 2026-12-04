import assert from 'node:assert/strict';
import test from 'node:test';
import { employeePaidPayrollMonths, validEmployeePayrollView } from '../lib/employee-payroll-view';
import { hasMuhamedPaidPayroll, muhamedPaidPayrollView } from '../lib/muhamed-paid-payroll';
import { MUHAMED_ONE_C_REF, MUHAMED_PAYROLL_NAME } from '../lib/payroll-payment-breakdown';
import type { PayrollCashRead } from '../lib/payroll-one-c-payments';
import type { PayrollLedgerRead } from '../lib/payroll-one-c-ledger';
import { buildEmployeePaymentPlan, monthlyPayrollRemainingMinor, payrollPayoutForSlot } from '../lib/payroll-upcoming-plan';

test('only the confirmed active workday account receives Muhamed’s history', () => {
  const user = { id: 11, isActive: true, role: 'EMPLOYEE', portalArea: 'WORKDAY', payrollName: MUHAMED_PAYROLL_NAME };
  assert.equal(hasMuhamedPaidPayroll(user), true);
  for (const updated of [{ id: 12 }, { isActive: false }, { role: 'ADMIN' }, { portalArea: 'PROCUREMENT' }, { payrollName: null }]) {
    assert.equal(hasMuhamedPaidPayroll({ ...user, ...updated }), false);
  }
  assert.deepEqual(employeePaidPayrollMonths('2026-12'), ['2026-11', '2026-10']);
  assert.deepEqual(employeePaidPayrollMonths('2027-01'), ['2026-12', '2026-11']);
  assert.deepEqual(employeePaidPayrollMonths('2027-02'), ['2027-01', '2026-12']);
});

test('under-month earnings preserve Astemir’s agreement and Muhamed’s exact rate', () => {
  const period = '2026-12', asOf = '2026-12-04';
  const base = { grossPay: 12_023.45, dayPay: 0, advance: 0, fixedDeduction: 0, earnedToDate: true };
  const astemir = { ...base, name: 'Тохов Астемир', documents: [] };
  assert.equal(payrollPayoutForSlot(buildEmployeePaymentPlan(astemir, period, null, asOf), 'first'), 3_000_000);
  const early = { key: 'early:1', employeeRef: 'test', employeeName: astemir.name, identityConfirmed: true,
    documentDate: '2026-12-03', documentNumber: 'test', amount: 10_000, comment: 'Аванс за 2026-12', advancePeriod: period };
  const afterAdvance = buildEmployeePaymentPlan({ ...astemir, advance: 10_000, documents: [early, early] }, period, null, asOf);
  assert.equal(payrollPayoutForSlot(afterAdvance, 'first'), 2_000_000);
  const posted = buildEmployeePaymentPlan({ ...astemir, postedFirstPayout: { amount: 28_765.43 } }, period, null, asOf);
  assert.equal(payrollPayoutForSlot(posted, 'first'), 2_876_543);
  const muhamed = buildEmployeePaymentPlan({ ...base, grossPay: 7200, dayPay: 7200, name: MUHAMED_PAYROLL_NAME,
    documents: [], midMonthAttendance: { dates: ['2026-12-01', '2026-12-02', '2026-12-03'], checkedThrough: asOf } }, period, null, asOf);
  assert.equal(payrollPayoutForSlot(muhamed, 'midMonth'), 720_000);
  assert.equal(monthlyPayrollRemainingMinor(muhamed), 720_000);
  const other = buildEmployeePaymentPlan({ ...base, grossPay: 7200, name: 'Кештова Бэла', documents: [] }, period, null, asOf);
  assert.equal(payrollPayoutForSlot(other, 'first'), 750_000);
});

test('a paid December installment and earlier advance leave the exact January balance', () => {
  const ref = MUHAMED_ONE_C_REF, period = '2026-12', checkedAt = '2027-01-02T10:00:00Z';
  const dateFrom = '2026-12-01', dateTo = '2027-01-02';
  const doc = (key: string, date: string, amount: number, early = false) => ({
    key, employeeRef: ref, employeeName: MUHAMED_PAYROLL_NAME, identityConfirmed: true,
    documentNumber: key, documentDate: date, amount, advancePeriod: early ? period : null, comment: early ? 'Аванс за 2026-12' : '',
  });
  const ledgerFor = (cash: PayrollCashRead): PayrollLedgerRead => ({
    dateFrom: cash.dateFrom, dateTo: cash.dateTo, checkedAt, movementCount: cash.documents.length, employees: [],
    allocationEvidence: { opening: [], movements: cash.documents.map(row => ({
      key: row.key, employeeRef: ref, organizationRef: 'test', date: row.documentDate, sign: 1,
      amountMinor: Math.round(row.amount * 100), kind: 'cash_expense', comment: '',
    })) },
  });
  const priorCash = { dateFrom: '2026-11-01', dateTo: '2026-11-30', checkedAt, documents: [doc('advance:1', '2026-11-30', 500, true)] };
  const previous = { cash: priorCash, ledger: ledgerFor(priorCash) };
  const cash = { dateFrom, dateTo, checkedAt, documents: [doc('mid:1', '2026-12-16', 4_300)] };
  const partial = muhamedPaidPayrollView(period, 9_600, cash, ledgerFor(cash), previous);
  assert.equal(partial.paid, 4_800);
  assert.equal(partial.remaining, 4_800);
  assert.deepEqual(partial.receipts?.map(row => row.advance), [true, false]);
  const finalCash = { ...cash, documents: [...cash.documents, doc('final:1', '2027-01-01', 4_800)] };
  const closed = muhamedPaidPayrollView(period, 9_600, finalCash, ledgerFor(finalCash), previous);
  assert.equal(closed.paid, 9_600);
  assert.equal(closed.remaining, 0);
  assert.equal(validEmployeePayrollView(closed, period), true);
  assert.equal(muhamedPaidPayrollView(period, 9_600, finalCash, ledgerFor(cash), previous).state, 'unavailable');
});
