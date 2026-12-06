import assert from 'node:assert/strict';
import test from 'node:test';
import { inspectPayrollSettlement, type PayrollSettlementEvidence } from '../lib/payroll-settlement-archive';
import { projectPersonalPayrollStatement } from '../lib/employee-payroll-history';

const periodKey = '2026-11';
const name = 'Хурзокова Лиана';
const employeeRef = '420e990c-201d-11ef-ac00-002590803daf';
const organizationRef = '397ab071-f886-4b54-a952-14c80ff41557';
const dateFrom = '2026-11-01', dateTo = '2026-12-17', date = '2026-12-01';
const checkedAt = dateTo + 'T12:00:00Z';
const accrual = { name, approvedAccrual: true, grossPay: 1100, dayPay: 1100, fixedDeduction: 0, advance: 0 };

function settlementCase(posted: number, paid: number, {
  partial = false, differentRecorder = false, split = false, cutoff = dateTo, balanceChange = 0,
} = {}) {
  const employee = split ? 'Костеренко Магомед' : name;
  const evidence: PayrollSettlementEvidence = {
    periodKey, cash: { dateFrom, dateTo: cutoff, checkedAt, documents: [{
      key: 'cash:1', employeeRef, employeeName: employee, documentNumber: 'cash', documentDate: date,
      amount: paid, comment: 'зарплата за 2026-11', advancePeriod: null, identityConfirmed: true,
    }] },
    balance: { version: 1, asOf: cutoff, checkedAt, rows: [{
      organizationRef, employeeRef, employeeName: employee, signedMinor: Math.round((paid - posted) * 100) + balanceChange,
    }] },
    ledger: { dateFrom, dateTo: cutoff, checkedAt, movementCount: 2, employees: [{ employeeRef, employeeName: employee }],
      allocationEvidence: { opening: [], movements: [
        { employeeRef, organizationRef, date, key: 'posted:1', sign: -1, amountMinor: Math.round(posted * 100),
          kind: 'asset_liability_movement', comment: partial ? 'выплата на 1е число' : 'зарплата за ноябрь' },
        { employeeRef, organizationRef, date, key: differentRecorder ? 'other:1' : 'cash:2', sign: 1,
          amountMinor: Math.round(paid * 100), kind: 'cash_expense', comment: '' },
      ] },
    },
  };
  return { evidence, approved: { ...accrual, name: employee, dayPay: split ? 850 : accrual.dayPay } };
}

function inspect(...args: Parameters<typeof settlementCase>) {
  const { evidence, approved } = settlementCase(...args);
  return inspectPayrollSettlement(evidence, [approved], true);
}

test('a fully reconciled 1C total within 300 rubles can close', () => {
  for (const amount of [800, 1100, 1400]) {
    const result = inspect(amount, amount);
    assert.equal(result.settlementDetails[0].needsReview, false);
    assert.equal(result.safeForAutomaticClose, true);
    assert.equal(result.rows[0].remainingMinor, 0);
  }
});

test('the personal statement uses the reconciled balance and keeps actual unpaid cash visible', () => {
  for (const [paid, remaining] of [[800, 0], [650, 150]]) {
    const { evidence, approved } = settlementCase(800, paid);
    const row = { ...approved, salaryType: 'wholesale_percent' };
    const inspection = inspectPayrollSettlement(evidence, [row], true);
    assert.equal(inspection.rows[0].remainingMinor, remaining * 100);
    assert.deepEqual(projectPersonalPayrollStatement(evidence, row, [name], 1100, undefined, true),
      { accrued: 1100, paid, remaining, paymentBasis: 'statement' });
  }
});

test('a difference above 300 rubles in either direction is visible and holds closing', () => {
  for (const amount of [799.99, 1400.01]) {
    const result = inspect(amount, amount);
    assert.equal(result.settlementDetails[0].needsReview, true);
    assert.equal(result.complete, false);
    assert.deepEqual(result.automaticCloseHold, { reason: 'amount-mismatch' });
  }
});

test('the tolerance does not erase a debt, a different receipt or a partial posting', () => {
  assert.deepEqual(inspect(800, 799.99).automaticCloseHold, { reason: 'remaining', amountMinor: 1 });
  assert.deepEqual(inspect(800, 800, { differentRecorder: true }).automaticCloseHold, { reason: 'unreconciled' });
  assert.deepEqual(inspect(850, 850, { partial: true, split: true }).automaticCloseHold, { reason: 'remaining', amountMinor: 50000 });
  assert.equal(inspect(800, 800.01).safeForAutomaticClose, false);
});


test('an agreed full first-day payout is sufficient after the 16th', () => {
  assert.equal(inspect(850, 850, { partial: true }).safeForAutomaticClose, true);
  assert.deepEqual(inspect(850, 850, { partial: true, cutoff: '2026-12-16' }).automaticCloseHold, { reason: 'payout-date' });
  assert.deepEqual(inspect(850, 850, { partial: true, balanceChange: 1 }).automaticCloseHold, { reason: 'unreconciled' });
});

test('a previous-month receipt correction does not change the next archive', () => {
  const periodKey = '2026-12', dateFrom = '2026-12-01', dateTo = '2027-01-17';
  const dates = [dateFrom, '2027-01-01'];
  function summarize(previousPaid: number) {
    const amounts = [previousPaid, 1100];
    const documents = dates.map((documentDate, index) => ({
      key: 'cash-' + index + ':1', documentNumber: 'cash-' + index,
      documentDate, identityConfirmed: true, employeeRef, employeeName: name,
      amount: amounts[index], comment: '', advancePeriod: null,
    }));
    const movements = dates.flatMap((date, index) => [{
      employeeRef, organizationRef, date, key: 'posted-' + index + ':1', sign: -1,
      amountMinor: index === 0 ? 100_000 : 110_000,
      kind: 'asset_liability_movement', comment: 'выплата на 1е число',
    }, {
      employeeRef, organizationRef, date, key: 'cash-' + index + ':2', sign: 1,
      amountMinor: amounts[index] * 100, kind: 'cash_expense', comment: '',
    }]);
    const evidence: PayrollSettlementEvidence = {
      periodKey, cash: { dateFrom, dateTo, checkedAt, documents },
      balance: { version: 1, asOf: dateTo, checkedAt, rows: [{
        employeeRef, organizationRef, employeeName: name, signedMinor: (previousPaid - 1000) * 100,
      }] },
      ledger: { dateFrom, dateTo, checkedAt, movementCount: movements.length,
        employees: [{ employeeRef, employeeName: name }], allocationEvidence: { opening: [], movements },
      },
    };
    return inspectPayrollSettlement(evidence, [accrual], true);
  }
  const original = summarize(1000);
  const corrected = summarize(950);
  assert.equal(original.safeForAutomaticClose, true);
  assert.equal(corrected.safeForAutomaticClose, true);
  assert.equal(corrected.hash, original.hash);
});

test('historical workdays and commissions form one salary with the 300-ruble tolerance', () => {
  const periodKey = '2026-10', dateFrom = '2026-10-01', dateTo = '2026-11-17';
  const date = '2026-11-01';
  const receipt = { key: 'cash:1', documentNumber: 'cash', documentDate: date, employeeRef,
    employeeName: name, amount: 114_000, comment: '', advancePeriod: null, identityConfirmed: true };
  const person = { employeeRef, organizationRef, date };
  const debit = { ...person, key: 'cash:2', sign: 1, kind: 'cash_expense', amountMinor: 11_400_000, comment: '' };
  const workdays = { ...person, key: 'workdays:1', sign: -1, kind: 'asset_liability_movement',
    amountMinor: 1_250_000, comment: 'Выход за окт' };
  const commissions = { ...workdays, key: 'commissions:1', date: '2026-11-16', amountMinor: 10_150_000, comment: 'Проценты за окт' };
  function settle(movements: typeof workdays[], grossPay: number, salaryType = 'wholesale_percent') {
    const balance = movements.reduce((total, row) => total + row.sign * row.amountMinor, 0);
    const evidence: PayrollSettlementEvidence = { periodKey,
      cash: { dateFrom, dateTo, checkedAt, documents: [receipt] },
      balance: { version: 1, asOf: dateTo, checkedAt, rows: [{ ...person, employeeName: name, signedMinor: balance }] },
      ledger: { dateFrom, dateTo, checkedAt, employees: [{ employeeRef, employeeName: name }],
        movementCount: movements.length, allocationEvidence: { opening: [], movements } },
    };
    return inspectPayrollSettlement(evidence, [{ ...accrual, grossPay, salaryType }], true);
  }
  const movements = [workdays, commissions, debit];
  assert.equal(settle(movements, 113_874.78).safeForAutomaticClose, true);
  assert.equal(settle(movements, 113_700).safeForAutomaticClose, true);
  assert.equal(settle(movements, 113_699.99).settlementDetails[0].needsReview, true);
  assert.equal(settle([workdays, debit], 113_874.78).safeForAutomaticClose, false);
  assert.equal(settle(movements, 113_874.78, 'purchase_daily').safeForAutomaticClose, false);
  const full = { ...workdays, key: 'full:1', comment: 'Зарплата за окт', amountMinor: 11_400_000 };
  assert.equal(settle([...movements, full], 228_000).safeForAutomaticClose, false);
});

test('October accepts the three verified single postings and still checks the receipt and tolerance', () => {
  function settle(name: string, salaryType: string, comment: string, date: string, grossPay: number,
    posted: number, paid = posted, partnerPaidAmount = 0, periodKey = '2026-10') {
    const dateFrom = periodKey + '-01', dateTo = '2026-11-17';
    const person = { employeeRef, organizationRef, date };
    const evidence: PayrollSettlementEvidence = { periodKey,
      cash: { dateFrom, dateTo, checkedAt, documents: [{
        key: 'cash:1', employeeRef, employeeName: name, documentNumber: 'cash', documentDate: date,
        amount: paid, comment: 'зарплата за ' + periodKey, advancePeriod: null, identityConfirmed: true,
      }] },
      balance: { version: 1, asOf: dateTo, checkedAt, rows: [{
        employeeRef, organizationRef, employeeName: name, signedMinor: Math.round((paid - posted) * 100),
      }] },
      ledger: { dateFrom, dateTo, checkedAt, movementCount: 2, employees: [{ employeeRef, employeeName: name }],
        allocationEvidence: { opening: [], movements: [
          { ...person, key: 'posted:1', sign: -1, amountMinor: Math.round(posted * 100),
            kind: 'asset_liability_movement', comment },
          { ...person, key: 'cash:2', sign: 1, amountMinor: Math.round(paid * 100),
            kind: 'cash_expense', comment: '' },
        ] },
      },
    };
    return inspectPayrollSettlement(evidence, [{ ...accrual, name, salaryType, grossPay, partnerPaidAmount }], true);
  }
  const diana = settle('Кумахова Диана', 'retail_sales_bonus', 'Проценты за окт', '2026-11-16', 99379.57, 10500, 10500, 88961.47);
  assert.equal(diana.settlementDetails[0].approvedMinor, 1041810);
  assert.equal(diana.safeForAutomaticClose, true);
  assert.equal(settle('Даудова Татьяна', 'fixed_salary', 'Выход за окт', '2026-11-01', 15000, 15000).safeForAutomaticClose, true);
  assert.equal(settle('Жамбекова Саида', 'fixed_salary', 'Выход за окт', '2026-11-01', 30000, 30000).safeForAutomaticClose, true);
  assert.equal(settle('Атабиева Марианна', 'fixed_salary', 'Выход за окт', '2026-11-01', 30000, 50000).safeForAutomaticClose, false);
  assert.equal(settle('Атабиева Марианна', 'fixed_salary', 'Выход за окт', '2026-11-01', 50000, 50000).safeForAutomaticClose, true);
  assert.equal(settle('Улубиев Марат', 'fixed_salary', 'Выход за окт', '2026-11-01', 10000, 10000).safeForAutomaticClose, true);
  assert.equal(settle('Даудова Татьяна', 'fixed_salary', 'Выход за сент', '2026-10-01', 15000, 15000, 15000, 0, '2026-09').safeForAutomaticClose, false);
  assert.deepEqual(settle('Жамбекова Саида', 'fixed_salary', 'Выход за окт', '2026-11-01', 30000, 30000, 29999).automaticCloseHold,
    { reason: 'remaining', amountMinor: 100 });
  assert.equal(settle('Жамбекова Саида', 'fixed_salary', 'Выход за окт', '2026-11-01', 30000, 30300.01).settlementDetails[0].needsReview, true);
});
