import test from 'node:test';
import assert from 'node:assert/strict';
import { payrollSettlementWindow } from '../lib/payroll-settlement-window';
import { payrollPaymentDateColumn } from '../lib/payroll-settlement-month';
test('a late issuance on the first is not mislabeled as the planned payment date', () => {
  assert.equal(payrollPaymentDateColumn('2026-08','2026-09-01'),'first');
  assert.equal(payrollPaymentDateColumn('2026-08','2026-09-16'),'second');
  assert.equal(payrollPaymentDateColumn('2026-08','2026-10-01'),'other');
  assert.equal(payrollPaymentDateColumn('2025-12','2026-01-01'),'first');
});
test('old months include payments after the next month, without changing earning month', () => {
  assert.deepEqual(payrollSettlementWindow('2026-08', '2026-10-18'), {dateFrom:'2026-08-01',dateTo:'2026-10-18'});
  assert.deepEqual(payrollSettlementWindow('2025-12', '2026-10-18'), {dateFrom:'2025-12-01',dateTo:'2026-10-18'});
});
test('current month ends today and invalid/future windows are rejected', () => {
  assert.deepEqual(payrollSettlementWindow('2026-10','2026-10-18'),{dateFrom:'2026-10-01',dateTo:'2026-10-18'});
  for (const [period,today] of [['2026-11','2026-10-18'],['2026-13','2026-10-18'],['2026-02','2026-02-30']]) assert.equal(payrollSettlementWindow(period,today),null);
});

test('long cash history remains complete across the third agreed advance', async () => {
  const { readPayrollCashWindow } = await import('../lib/payroll-one-c-payments');
  const { readZalinaAgreement } = await import('../lib/payroll-zalina-agreement');
  const dates = ['2026-12-01', '2027-01-01', '2027-02-01'];
  const documents = dates.map((documentDate, index) => ({
    documentDate, key: 'issue:' + index, employeeRef: '55161477-dada-11ea-971d-0025901e48ee',
    employeeName: 'Ахобекова Залина', identityConfirmed: true, documentNumber: String(index),
    amount: 25_000, advancePeriod: ['2026-11', '2026-12', '2027-01'][index], comment: '',
  }));
  const calls: string[][] = [];
  const read = async (dateFrom: string, dateTo: string) => {
    calls.push([dateFrom, dateTo]);
    return { dateFrom, dateTo, checkedAt: '2027-02-02T09:00:00Z',
      documents: documents.filter(doc => doc.documentDate >= dateFrom && doc.documentDate <= dateTo) };
  };
  const full = await readPayrollCashWindow('2026-12-01', '2027-02-02', read);
  assert.deepEqual(calls, [['2026-12-01', '2027-01-29'], ['2027-01-30', '2027-02-02']]);
  assert.deepEqual(readZalinaAgreement(full), { issuedPeriods: ['2026-11', '2026-12', '2027-01'], ambiguousPeriods: [] });
  await assert.rejects(readPayrollCashWindow('2026-12-01', '2027-02-02', (from, to) => {
    if (from === '2027-01-30') throw Error('1C unavailable');
    return read(from,to);
  }), /1C unavailable/);
});
