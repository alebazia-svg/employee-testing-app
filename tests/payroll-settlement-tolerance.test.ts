import assert from 'node:assert/strict';
import test from 'node:test';
import { inspectPayrollSettlement, type PayrollSettlementEvidence } from '../lib/payroll-settlement-archive';
import { projectPersonalPayrollStatement } from '../lib/employee-payroll-history';
import { nextPayrollDate } from '../lib/payroll-upcoming-plan';
import { FILM_PERSONAL_NAME, FILM_PERSONAL_RECIPIENT_REF, FILM_TRAINEE_NAME } from '../lib/payroll-trainee';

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

test('a fully reconciled 1C total within 1,000 rubles can close', () => {
  for (const amount of [100, 1100, 2100]) {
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

test('Timur’s November statement uses the same two allocated receipts as ADMIN and keeps the December credit separate', () => {
  const person = { employeeRef: FILM_PERSONAL_RECIPIENT_REF, employeeName: FILM_PERSONAL_NAME };
  const baseReceipt = { ...person, comment: 'аванс 11.2026', advancePeriod: periodKey, identityConfirmed: true };
  const october = { ...baseReceipt, key: '257197e1-e204-11f1-95c1-002590803daf:1', documentNumber: '00OF-002126',
    documentDate: '2026-10-25', amount: 7000 };
  const november = { ...baseReceipt, key: 'ac3af8cd-ddcf-11f1-95c1-002590803daf:1', documentNumber: '00OF-002088',
    documentDate: '2026-11-11', amount: 58000 };
  const cashMovement = (receipt: typeof october) => ({ employeeRef: person.employeeRef, organizationRef,
    date: receipt.documentDate, key: receipt.key.replace(/:1$/, ':2'), sign: 1 as const,
    amountMinor: receipt.amount * 100, kind: 'cash_expense' as const, comment: '' });
  const evidence: PayrollSettlementEvidence = {
    periodKey,
    cash: { dateFrom, dateTo, checkedAt, documents: [november] },
    balance: { version: 1, asOf: dateTo, checkedAt, rows: [{ ...person, organizationRef, signedMinor: 900000 }] },
    ledger: { dateFrom, dateTo, checkedAt, movementCount: 2, employees: [person], allocationEvidence: {
      opening: [{ employeeRef: person.employeeRef, organizationRef, signedMinor: 700000 }],
      movements: [cashMovement(november), { employeeRef: person.employeeRef, organizationRef, date,
        key: 'posted:1', sign: -1, amountMinor: 5600000, kind: 'asset_liability_movement', comment: 'зарплата за ноябрь' }],
    } },
    previousMonth: {
      cash: { dateFrom: '2026-10-01', dateTo: '2026-10-31', checkedAt, documents: [october] },
      ledger: { dateFrom: '2026-10-01', dateTo: '2026-10-31', checkedAt, movementCount: 1, employees: [person],
        allocationEvidence: { opening: [], movements: [cashMovement(october)] } },
    },
  };
  const approved = { ...accrual, name: FILM_TRAINEE_NAME, salaryType: 'retail_sales_bonus', grossPay: 56084, dayPay: 0, advance: 58000 };
  const inspection = inspectPayrollSettlement(evidence, [approved], true);
  assert.equal(inspection.rows[0].paidMinor, 5600000);
  const expected = { accrued: 56100, reconciledAccrued: 56000, paid: 56000, remaining: 0,
    paymentBasis: 'statement', creditedToNextMonth: 9000 };
  const read = (source: PayrollSettlementEvidence, archive?: typeof inspection.rows) =>
    projectPersonalPayrollStatement(source, approved, [approved.name], 56100, archive, true);
  assert.deepEqual(read(evidence), expected);
  assert.deepEqual(read(evidence, inspection.rows), expected);
  assert.equal(read({ ...evidence, previousMonth: undefined }), null);
});

test('Marianna’s personal statement preserves the original FINAL while showing the confirmed corrected salary', () => {
  const name = 'Атабиева Марианна';
  const approved = { ...accrual, name, salaryType: 'fixed_salary', grossPay: 30000, dayPay: 0 };
  for (const paid of [50000, 49999]) {
    const { evidence } = settlementCase(50000, paid);
    evidence.cash.documents[0].employeeName = name;
    evidence.balance.rows[0].employeeName = name;
    evidence.ledger!.employees[0].employeeName = name;
    const read = (archive?: { name: string; paidMinor: number; advanceMinor: number; remainingMinor: number }[]) =>
      projectPersonalPayrollStatement(evidence, approved, [name], 30000, archive, true);
    assert.equal(read()?.reconciledAccrued, paid === 50000 ? 50000 : undefined);
    assert.equal(read([{ name, paidMinor: paid * 100, advanceMinor: 0, remainingMinor: 0 }])?.reconciledAccrued,
      paid === 50000 ? 50000 : undefined);
    assert.equal(approved.grossPay, 30000);
  }
});

test('a difference above 1,000 rubles in either direction is visible and holds closing', () => {
  for (const amount of [99.99, 2100.01]) {
    const result = inspect(amount, amount);
    assert.equal(result.settlementDetails[0].needsReview, true);
    assert.equal(result.complete, false);
    assert.deepEqual(result.automaticCloseHold, { reason: 'amount-mismatch' });
  }
});

test('the tolerance does not erase a debt, a different receipt or a partial posting', () => {
  for (const [paid, delta] of [[700, 10_000], [900, -10_000]]) {
    const result = inspect(800, paid);
    assert.equal(result.safeForAutomaticClose, true);
    assert.equal(result.settlementDetails[0].payoutDifferenceMinor, delta);
    assert.equal(result.rows[0].remainingMinor, 0);
  }
  assert.deepEqual(inspect(800, 699.99).automaticCloseHold, { reason: 'remaining', amountMinor: 10_001 });
  assert.equal(inspect(800, 900.01).safeForAutomaticClose, false);
  assert.equal(inspect(90, 0).safeForAutomaticClose, false);
  assert.deepEqual(inspect(800, 800, { differentRecorder: true }).automaticCloseHold, { reason: 'unreconciled' });
  assert.deepEqual(inspect(850, 850, { partial: true, split: true }).automaticCloseHold, { reason: 'remaining', amountMinor: 50000 });
  assert.equal(inspect(800, 800.01).safeForAutomaticClose, true);
});


test('the admin statement clears the payable balance and enables closure only within the payout tolerance', async () => {
  const { default: React } = await import('react');
  const { renderToStaticMarkup } = await import('react-dom/server');
  const { default: PayrollLivePayments } = await import('../app/(dashboard)/admin/payroll/PayrollLivePayments');
  Object.assign(globalThis, { React });

  function render(paid: number, differentRecorder = false) {
    const { evidence, approved } = settlementCase(800, paid, { differentRecorder });
    const inspection = inspectPayrollSettlement(evidence, [approved], true);
    return renderToStaticMarkup(React.createElement(PayrollLivePayments, {
      enabled: true, initialTab: 'payments', layoutReview: true, names: [approved.name],
      periodPicker: null, onEmployee: () => {}, children: null,
      read: {
        data: { ...evidence, canArchive: true, settlementDetails: inspection.settlementDetails, automaticCloseHold: inspection.automaticCloseHold },
        error: '', retry: () => {}, archivePayments: async () => {},
      },
      plan: { period: periodKey, approved: true, accrualsOutdated: false, accruals: [approved] },
    }));
  }

  const accepted = render(700);
  assert.match(accepted, /Всё выдано · остаток 0 ₽/);
  assert.match(accepted, /Зафиксировать выплаты/);
  assert.match(accepted, /По проведённому осталось 100\u00a0₽ · в пределах допуска по выдаче/);
  assert.doesNotMatch(render(699.99), /Зафиксировать выплаты/);
  assert.doesNotMatch(render(700, true), /Зафиксировать выплаты/);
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

test('historical workdays and commissions form one salary with the 1,000-ruble tolerance', () => {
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
  assert.equal(settle(movements, 113_000).safeForAutomaticClose, true);
  assert.equal(settle(movements, 112_999.99).settlementDetails[0].needsReview, true);
  assert.equal(settle([workdays, debit], 113_874.78).safeForAutomaticClose, false);
  assert.equal(settle(movements, 113_874.78, 'purchase_daily').safeForAutomaticClose, false);
  const full = { ...workdays, key: 'full:1', comment: 'Зарплата за окт', amountMinor: 11_400_000 };
  assert.equal(settle([...movements, full], 228_000).safeForAutomaticClose, false);
});

test('October accepts the three verified single postings and still checks the receipt and tolerance', () => {
  function settle(name: string, salaryType: string, comment: string, date: string, grossPay: number,
    posted: number, paid = posted, partnerPaidAmount = 0, periodKey = '2026-10', receiptDate = date) {
    const dateFrom = periodKey + '-01';
    const dateTo = nextPayrollDate(periodKey, 16).replace(/-16$/, '-17');
    const ref = ({
      'Атабиева Марианна': '410fc6a4-ccc5-11ea-8232-0025901e48ee',
      'Улубиев Марат': '830a355a-aeab-11df-8fe6-00241d5a8bc3',
      'Даудова Татьяна': 'b1f3de63-a3cd-11e9-b160-0025901e48ee',
      'Жамбекова Саида': 'c1e71024-7e62-11f0-a242-002590803daf',
    } as Record<string, string>)[name] ?? employeeRef;
    const confirmedMarat = name === 'Улубиев Марат' && periodKey === '2026-09';
    const receiptRecorder = confirmedMarat ? '17ec3a31-c622-11f1-8f13-002590803daf' : 'cash';
    const person = { employeeRef: ref, organizationRef, date };
    const evidence: PayrollSettlementEvidence = { periodKey,
      cash: { dateFrom, dateTo, checkedAt, documents: [{
        key: receiptRecorder + ':1', employeeRef: ref, employeeName: name,
        documentNumber: confirmedMarat ? '00OF-001879' : 'cash', documentDate: receiptDate,
        amount: paid, comment: periodKey === '2026-09' || name === 'Атабиева Марианна' && periodKey < '2026-11' ? '' : 'зарплата за ' + periodKey,
        advancePeriod: null, identityConfirmed: true,
      }] },
      balance: { version: 1, asOf: dateTo, checkedAt, rows: [{
        employeeRef: ref, organizationRef, employeeName: name, signedMinor: Math.round((paid - posted) * 100),
      }] },
      ledger: { dateFrom, dateTo, checkedAt, movementCount: 2, employees: [{ employeeRef: ref, employeeName: name }],
        allocationEvidence: { opening: [], movements: [
          { ...person, key: 'posted:1', sign: -1, amountMinor: Math.round(posted * 100),
            kind: 'asset_liability_movement', comment },
          { ...person, date: receiptDate, key: receiptRecorder + ':2', sign: 1, amountMinor: Math.round(paid * 100),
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
  for (const [period, comment, date] of [
    ['2026-09', 'Выход за сент', '2026-10-01'],
    ['2026-10', 'Выход за окт', '2026-11-01'],
  ]) {
    const marianna = settle('Атабиева Марианна', 'fixed_salary', comment, date, 30_000, 50_000, 50_000, 0, period);
    assert.equal(marianna.safeForAutomaticClose, true, JSON.stringify({ period, blocked: marianna.blocked, details: marianna.settlementDetails, hold: marianna.automaticCloseHold }));
    assert.equal(marianna.rows[0].remainingMinor, 0);
    assert.equal(marianna.settlementDetails[0].savedApprovedMinor, 3_000_000);
    assert.equal(marianna.settlementDetails[0].approvedMinor, 5_000_000);
    assert.equal(settle('Атабиева Марианна', 'fixed_salary', comment, date, 30_000, 50_000, 49_999, 0, period).safeForAutomaticClose, false);
  }
  assert.equal(settle('Атабиева Марианна', 'fixed_salary', 'Выход за авг', '2026-09-01',
    30_000, 50_000, 50_000, 0, '2026-08').safeForAutomaticClose, false);
  assert.equal(settle('Атабиева Марианна', 'fixed_salary', 'Выход за окт', '2026-11-01', 50000, 50000).safeForAutomaticClose, true);
  const originalNovember = settle('Атабиева Марианна', 'fixed_salary', 'Зарплата за ноябрь', '2026-12-01',
    30_000, 50_000, 50_000, 0, '2026-11');
  assert.equal(originalNovember.safeForAutomaticClose, true);
  assert.equal(originalNovember.rows[0].remainingMinor, 0);
  assert.equal(originalNovember.settlementDetails[0].savedApprovedMinor, 3_000_000);
  assert.equal(originalNovember.settlementDetails[0].approvedMinor, 5_000_000);
  assert.equal(settle('Атабиева Марианна', 'fixed_salary', 'Зарплата за ноябрь', '2026-12-01',
    30_000, 50_000, 49_999, 0, '2026-11').safeForAutomaticClose, false);
  assert.equal(settle('Улубиев Марат', 'fixed_salary', 'Выход за окт', '2026-11-01', 10000, 10000).safeForAutomaticClose, true);
  for (const [name, salary, date] of [
    ['Улубиев Марат', 10_000, '2026-10-07'],
    ['Даудова Татьяна', 15_000, '2026-10-16'],
    ['Жамбекова Саида', 30_000, '2026-10-01'],
  ] as const) {
    assert.equal(settle(name, 'fixed_salary', 'Выход за сент', '2026-10-01', salary, salary, salary, 0, '2026-09', date).safeForAutomaticClose, true, name);
  }
  assert.deepEqual(settle('Жамбекова Саида', 'fixed_salary', 'Выход за окт', '2026-11-01', 30000, 30000, 29899).automaticCloseHold,
    { reason: 'remaining', amountMinor: 10_100 });
  assert.equal(settle('Жамбекова Саида', 'fixed_salary', 'Выход за окт', '2026-11-01', 30000, 31000.01).settlementDetails[0].needsReview, true);
});
