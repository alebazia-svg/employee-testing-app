import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { PayrollCashRead } from '../lib/payroll-one-c-payments';
import { payrollPostedFirstPayout, type PayrollLedgerRead } from '../lib/payroll-one-c-ledger';
import { reconcilePayrollPayments } from '../lib/payroll-payment-allocation';
import { buildEmployeePaymentPlan, monthlyPayrollRemainingMinor, payrollPayoutForSlot } from '../lib/payroll-upcoming-plan';
import { paymentCardSummary, payrollPlanSource, type Evidence } from '../lib/payroll-payment-summary';
import { FILM_TRAINEE_NAME } from '../lib/payroll-trainee';
import { inspectPayrollSettlement } from '../lib/payroll-settlement-archive';
import { projectPersonalSettlement } from '../lib/employee-payroll-history';
import { validEmployeePayrollView } from '../lib/employee-payroll-view';
import { payrollReceiptReview } from '../lib/payroll-receipt-review';

type Payment = PayrollCashRead['documents'][number];
type Movement = NonNullable<PayrollLedgerRead['allocationEvidence']>['movements'][number];
const ref = 'employee';
const name = 'Кештова Бэла';
const checkedAt = '2026-12-01T10:00:00Z';

function payment(number: string, documentDate: string, amount: number, comment = '', advancePeriod: string | null = null): Payment {
  return { key: number + ':4', employeeRef: ref, employeeName: name, documentNumber: number, documentDate,
    amount, comment, advancePeriod, identityConfirmed: true };
}
function withdrawal(document: Payment): Movement {
  return { employeeRef: ref, organizationRef: 'organization', key: document.documentNumber + ':2', date: document.documentDate,
    sign: 1, amountMinor: document.amount * 100, kind: 'cash_expense', comment: '' };
}
function accrual(key: string, date: string, amount: number, comment: string): Movement {
  return { employeeRef: ref, organizationRef: 'organization', key, date, sign: -1,
    amountMinor: amount * 100, kind: 'asset_liability_movement', comment };
}
function reconcile(documents: Payment[], movements: Movement[], openingMinor = 0, dateTo = '2026-12-01',
  approved?: {period: string; amountMinor: number}, employee = name) {
  const cash = { dateFrom: '2026-11-01', dateTo, checkedAt, documents };
  const ledger = { dateFrom: cash.dateFrom, dateTo, checkedAt, employees: [], movementCount: movements.length,
    allocationEvidence: { opening: [{ employeeRef: ref, organizationRef: 'organization', signedMinor: openingMinor }], movements } };
  return reconcilePayrollPayments(employee, [ref], cash, ledger, undefined, { approvedAccrual: approved });
}

test('links both October installments and resolves an unmarked November advance', () => {
  const first = payment('a', '2026-11-01', 39500);
  const late = payment('b', '2026-11-04', 60500);
  const advance = payment('c', '2026-11-11', 58000);
  const movements = [withdrawal(advance), withdrawal(late), accrual('a1', '2026-11-01', 100000, 'Проценты за окт'), withdrawal(first)];
  const result = reconcile([first, late, advance], movements);
  assert.equal(result.parts.get(late.key)?.period, '2026-10');
  assert.equal(result.parts.get(late.key)?.advance, 0);
  assert.equal(result.parts.get(advance.key)?.period, '2026-11');
  assert.equal(result.parts.get(advance.key)?.advance, 58000);
  assert.equal(result.issues.size, 0);
  assert.deepEqual(reconcile([advance, late, first], movements.reverse()).parts, result.parts);

  const base = { name, grossPay: 56084, dayPay: 0, fixedDeduction: 0, advance: 0, documents: [first, late, advance], assignments: result.parts };
  const november = buildEmployeePaymentPlan(base, '2026-11', null, '2026-12-01');
  assert.equal(november.remaining.first, 0);
  assert.equal(november.overpaid, 191600);
  const december = buildEmployeePaymentPlan(base, '2026-12', null, '2026-12-01');
  assert.equal(december.remaining.first, 5608400);
  assert.equal(december.overpaid, 0);
});

test('keeps an explicit month and applies the same inference in the next month', () => {
  const explicit = payment('a', '2026-11-12', 5000, 'аванс 11.2026', '2026-11');
  const regular = payment('b', '2026-12-01', 5000);
  const next = payment('c', '2026-12-09', 6000, 'Аванс');
  const result = reconcile([explicit, regular, next], [withdrawal(explicit), withdrawal(regular), withdrawal(next),
    accrual('a1', '2026-11-30', 10000, 'зарплата за ноябрь')], 0, '2026-12-10');
  assert.equal(result.parts.get(explicit.key)?.basis, 'document');
  assert.equal(result.parts.get(regular.key)?.period, '2026-11');
  assert.equal(result.parts.get(next.key)?.period, '2026-12');
  assert.equal(result.parts.get(next.key)?.advance, 6000);
});

test('does not guess between two outstanding months or with a broken source join', () => {
  const document = payment('a', '2026-11-14', 5000);
  const movements = [accrual('a1', '2026-11-01', 5000, 'Проценты за окт'), accrual('a2', '2026-11-12', 6000, 'зарплата за ноябрь')];
  const ambiguous = reconcile([document], [...movements, withdrawal(document)]);
  assert.equal(ambiguous.parts.get(document.key), null);
  assert.match(ambiguous.issues.get(document.key) ?? '', /разным месяцам/);
  assert.equal(ambiguous.clarifications?.get(document.key)?.reason, 'period');
  assert.deepEqual(ambiguous.clarifications?.get(document.key)?.periods, ['2026-10', '2026-11']);
  const mismatched = reconcile([document], [...movements, { ...withdrawal(document), amountMinor: 400000 }]);
  assert.equal(mismatched.complete, false);
  assert.match(mismatched.issues.get(document.key) ?? '', /не совпали/);
  assert.match(mismatched.sourceIssue ?? '', /не совпали/);
  assert.equal(mismatched.clarifications?.size ?? 0, 0);
  const plan = buildEmployeePaymentPlan({ name, grossPay: 25000, dayPay: 0, fixedDeduction: 0,
    advance: 0, documents: [document], assignments: mismatched.parts, allocationIssues: mismatched.issues }, '2026-11', null, '2026-12-01');
  assert.match(plan.reasons[0], /не совпали/);
});

test('a payout date resolves one payable month and asks when the same receipt fits two posted months', () => {
  const employee = 'Чеченова Милана';
  const doc = payment('regular', '2026-12-01', 5000);
  const november = accrual('nov', '2026-11-30', 5000, 'зарплата за ноябрь');
  const december = accrual('dec', '2026-12-01', 6000, 'зарплата за декабрь');
  const single = reconcile([doc], [november, withdrawal(doc)], 0, '2026-12-01', undefined, employee);
  assert.equal(single.parts.get(doc.key)?.period, '2026-11');
  assert.equal(single.clarifications?.size, 0);
  const competing = reconcile([doc], [november, december, withdrawal(doc)], 0, '2026-12-01', undefined, employee);
  assert.equal(competing.parts.get(doc.key), null);
  assert.equal(competing.clarifications?.get(doc.key)?.reason, 'period');
  assert.deepEqual(competing.clarifications?.get(doc.key)?.periods, ['2026-11', '2026-12']);
  const plan = buildEmployeePaymentPlan({ name: employee, grossPay: 5000, dayPay: 5000, advance: 0, fixedDeduction: 0,
    documents: [doc], assignments: competing.parts, allocationIssues: competing.issues }, '2026-11', null, '2026-12-01');
  assert.equal(plan.firstPaid, 0);
  assert.match(plan.reasons.join(' '), /разным месяцам/);
  const explicit = { ...doc, comment: 'зарплата за 2026-11' };
  const known = reconcile([explicit], [november, december, withdrawal(explicit)], 0, '2026-12-01', undefined, employee);
  assert.equal(known.parts.get(doc.key)?.period, '2026-11');
  assert.equal(known.clarifications?.size, 0);

  const person = { employeeName: employee, employeeRef: '22222222-2222-4222-8222-222222222222' };
  const evidence: Evidence = { periodKey: '2026-11', cash: { dateFrom: '2026-11-01', dateTo: '2026-12-01', checkedAt, documents: [{ ...doc, ...person }] },
    balance: { version: 1, asOf: '2026-12-01', checkedAt, rows: [{ ...person, organizationRef: 'organization', signedMinor: -600000 }] },
    ledger: { dateFrom: '2026-11-01', dateTo: '2026-12-01', checkedAt, employees: [person], movementCount: 3,
      allocationEvidence: { opening: [], movements: [november, december, withdrawal(doc)].map(row => ({ ...row, ...person })) } } };
  const review = (input: Evidence) => payrollReceiptReview(input, [{ name: employee, value: paymentCardSummary(input, employee, [employee]) }]);
  const clarification = review(evidence).clarify[0];
  assert.equal(clarification.receipt.key, doc.key);
  assert.equal(review(evidence).automatic.length, 0);
  const sourceVersion = clarification.clarification?.selection?.sourceVersion;
  assert.ok(sourceVersion);
  const confirmed = { ...evidence, receiptMonthChoices: [{ receiptKey: doc.key, sourceVersion, month: '2026-11', advance: false }] };
  const summary = paymentCardSummary(confirmed, employee, [employee]);
  assert.equal(summary?.assignments.get(doc.key)?.basis, 'confirmed-month');
  assert.equal(summary?.periodPaid, 5000);
  assert.equal(review(confirmed).recorded[0].basis, 'Месяц подтверждён в портале');
  assert.equal(review(confirmed).clarify.length, 0);
  assert.equal(paymentCardSummary({ ...confirmed, periodKey: '2026-12' }, employee, [employee])?.periodPaid, 0);
  const changedRegister = { ...confirmed, ledger: { ...confirmed.ledger!, allocationEvidence: { opening: [],
    movements: confirmed.ledger!.allocationEvidence!.movements.map(row => row.sign === 1 ? { ...row, key: 'regular:3' } : row) } } };
  assert.equal(review(changedRegister).clarify.length, 1);
  assert.equal(review(changedRegister).recorded.length, 0);
  const ledger = evidence.ledger!;
  const sourceMissing = { ...evidence, ledger: { ...ledger, allocationEvidence: { opening: [], movements: ledger.allocationEvidence!.movements.slice(0, 2) } } };
  assert.equal(review(sourceMissing).clarify.length, 0);
  assert.equal(review(sourceMissing).source[0].receipt.key, doc.key);
});

test('reads the posted first-day amount separately from the whole month across year rollover', () => {
  const movement = accrual('a1', '2027-01-01', 116_000, 'выплата на 1е число\n\n');
  const ledger = { dateFrom: '2026-12-01', dateTo: '2027-01-01', checkedAt, employees: [], movementCount: 1,
    allocationEvidence: { opening: [], movements: [movement] } };
  assert.equal(payrollPostedFirstPayout(ledger, [ref], '2026-12').amount, 116_000);
  assert.equal(payrollPostedFirstPayout(ledger, [ref], '2026-11').amount, null);
  assert.equal(payrollPostedFirstPayout(ledger, ['another-recipient'], '2026-12').amount, null);
  ledger.allocationEvidence.movements.push({ ...movement, key: 'a2' });
  assert.match(payrollPostedFirstPayout(ledger, [ref], '2026-12').issue ?? '', /несколько движений/);
});

test('matches unmarked postings on both scheduled dates and consumes an advance exactly once', async () => {
  const { inferPayrollPlanInstallments } = await import('../lib/payroll-upcoming-plan');
  const worker = { name: 'Чеченова Милана', dayPay: 20_000, grossPay: 80_000, fixedDeduction: 0 };
  const advance = payment('a', '2026-11-25', 5000, 'аванс 11.2026', '2026-11');
  const issue = payment('first', '2026-12-01', 15_000);
  const first = accrual('stage-1:1', '2026-12-01', 20_000, '');
  const second = accrual('stage-2:1', '2026-12-16', 60_000, '');
  const cash = { dateFrom: '2026-11-01', dateTo: '2026-12-16', checkedAt, documents: [advance, issue] };
  const ledger = { dateFrom: cash.dateFrom, dateTo: cash.dateTo, checkedAt, employees: [], movementCount: 4,
    allocationEvidence: { opening: [], movements: [withdrawal(advance), first, withdrawal(issue), second] } };
  const noFirst = { amount: null };
  const installments = inferPayrollPlanInstallments(worker, '2026-11', ledger, [ref], noFirst);
  assert.deepEqual(installments.amounts, { first:20_000, second:60_000 });
  assert.equal(installments.issues.length, 0);
  const reconciliation = reconcilePayrollPayments(worker.name, [ref], cash, ledger, installments.matched);
  assert.equal(reconciliation.complete, true);
  const result = buildEmployeePaymentPlan({ ...worker, advance:5000, documents:cash.documents,
    assignments:reconciliation.parts, postedInstallments:installments }, '2026-11', null, cash.dateTo);
  assert.deepEqual(result.remaining, { first:0, second:6_000_000, other:0 });
  assert.deepEqual(result.fromOneC,{first:true,second:true,other:false});
  const ambiguous = { ...ledger, allocationEvidence:{...ledger.allocationEvidence, movements:[first, {...first,key:'competing:1'},second]} };
  const ambiguousResult = inferPayrollPlanInstallments(worker, '2026-11', ambiguous, [ref], noFirst);
  assert.equal(ambiguousResult.amounts.first, undefined);
  assert.equal(ambiguousResult.amounts.second, 60_000);
  assert.match(ambiguousResult.issues[0], /01\.12/);
});

test('a later unmarked issue reduces the approved previous month and appears as an advance', () => {
  const zalina = 'Ахобекова Залина';
  const first = payment('first', '2026-12-01', 10_500);
  const early = payment('early', '2026-12-10', 30_000);
  const end = payment('end', '2026-12-16', 75_500);
  const approved = { period: '2026-11', amountMinor: 11_600_000 };
  const partialPosting = accrual('a1', '2026-12-01', 10_500, 'выплата на 1е число');
  const next = payment('next', '2026-12-19', 10_000);
  const receipts = [first, early, end, next];
  const result = reconcile(receipts, [partialPosting, ...receipts.map(withdrawal)], 0, '2026-12-20', approved, zalina);
  assert.deepEqual(result.parts.get(early.key), { period: '2026-11', advance: 30_000, days: 0, basis: 'inferred' });
  assert.equal(result.parts.get(next.key)?.period, '2026-12');
  assert.equal(result.issues.size, 0);

  const base = { name: zalina, grossPay: 116_000, dayPay: 10_500, fixedDeduction: 0, advance: 0, assignments: result.parts };
  const agreement = { issuedPeriods: ['2026-08', '2026-09', '2026-10'], ambiguousPeriods: [] };
  const partial = buildEmployeePaymentPlan({ ...base, documents: [first, early], postedFirstPayout: { amount: 10_500 } },
    approved.period, agreement, '2026-12-10');
  assert.deepEqual(partial.remaining, { first: 0, second: 7_550_000, other: 0 });
  const closed = buildEmployeePaymentPlan({ ...base, documents: receipts }, approved.period, agreement, '2026-12-20');
  assert.deepEqual(closed.remaining, { first: 0, second: 0, other: 0 });
  assert.equal(closed.overpaid, 0);
});

test('Bela’s early receipt closes the sixteenth without an extra payroll posting', () => {
  const first = payment('first', '2026-12-01', 50_000);
  const early = payment('early', '2026-12-07', 50_000);
  const receipts = [first, early];
  const approved = { period: '2026-11', amountMinor: 10_000_000 };
  const result = reconcile(receipts, receipts.map(withdrawal), 0, '2026-12-07', approved);
  assert.equal(result.parts.get(early.key)?.advance, 50_000);
  const fields = { name, grossPay: 100_000, dayPay: 0, fixedDeduction: 0, advance: 0, assignments: result.parts };
  const unpaid = buildEmployeePaymentPlan({ ...fields, documents: [first] }, approved.period, null, '2026-12-02');
  assert.deepEqual(unpaid.remaining, { first: 0, second: 5_000_000, other: 0 });
  const closed = buildEmployeePaymentPlan({ ...fields, documents: receipts }, approved.period, null, '2026-12-07');
  assert.deepEqual(closed.remaining, { first: 0, second: 0, other: 0 });
  assert.equal(closed.display.second, true);
  assert.equal(closed.firstPaid, 5_000_000);
  assert.equal(closed.overpaid, 0);
  const otherPeriod = reconcile(receipts, receipts.map(withdrawal), 0, '2026-12-07',
    { period: '2026-12', amountMinor: 10_000_000 });
  assert.equal(otherPeriod.parts.get(early.key), null);
  const competing = reconcile(receipts, [...receipts.map(withdrawal),
    accrual('current', '2026-12-05', 25_000, 'зарплата за декабрь')], 0, '2026-12-07', approved);
  assert.match(competing.issues.get(early.key) ?? '', /разным месяцам/);
});

test('a known fully closed month sends the next off-schedule receipt to the following month', () => {
  const paid = payment('paid', '2026-11-24', 100_000, 'Зарплата за 2026-11');
  const advance = payment('advance', '2026-11-27', 10_000);
  const result = reconcile([paid, advance], [accrual('a1', '2026-11-22', 100_000, 'зарплата за ноябрь'),
    withdrawal(paid), withdrawal(advance)]);
  assert.equal(result.parts.get(advance.key)?.period, '2026-12');
  assert.equal(result.parts.get(advance.key)?.advance, 10_000);
});

test('credits confirmed November excess once, without moving the receipt or changing the paid total', () => {
  const employee = FILM_TRAINEE_NAME;
  const employeeRef = 'f393105e-c21e-11f0-a343-002590803daf';
  const identity = { employeeRef, employeeName: 'СтажерРозница' };
  const october = { ...payment('october', '2026-11-01', 64_800), ...identity };
  const november = { ...payment('november', '2026-11-11', 58_000, 'Аванс 11.2026', '2026-11'), ...identity };
  const cash = (dateFrom: string, dateTo: string, documents: Payment[]): PayrollCashRead =>
    ({ dateFrom, dateTo, checkedAt, documents });
  const ledger = (dateFrom: string, dateTo: string, movements: Movement[]): PayrollLedgerRead => ({
    dateFrom, dateTo, checkedAt, employees: [identity], movementCount: movements.length,
    allocationEvidence: { opening: [], movements: movements.map(row => ({ ...row, employeeRef })) },
  });
  const prior = { name: employee, grossPay: 56_084, dayPay: 0, fixedDeduction: 0, advance: 58_000, approvedAccrual: true };
  const next = { ...prior, grossPay: 3_000, advance: 0, approvedAccrual: false, earnedToDate: true };
  const evidence: Evidence = { periodKey: '2026-12', cash: cash('2026-12-01', '2026-12-04', []),
    ledger: ledger('2026-12-01', '2026-12-04', []),
    balance: { version: 1, checkedAt, asOf: '2026-12-04', rows: [{ ...identity, organizationRef: 'organization', signedMinor: 6_500_000 }] },
    timurNovemberAccrual: prior, previousMonth: { cash: cash('2026-11-01', '2026-11-30', [october, november]),
      ledger: ledger('2026-11-01', '2026-11-30', [accrual('old:1', '2026-11-01', 64_800, 'Проценты за октябрь'),
        withdrawal(october), withdrawal(november)]) } };
  const summarize = (source: Evidence) => paymentCardSummary(source, employee, [employee], next);
  const summary = summarize(evidence);
  assert.equal(summary?.priorCreditMinor, 190_000);
  assert.equal(summary?.periodPaid, 0);
  assert.deepEqual(summary?.documents, []);
  const other = { ...next, name: 'Чеченова Милана', dayPay: 1_000 };
  for (const { employee, period } of [{ employee: other, period: '2026-12' }, { employee: next, period: '2027-01' }]) {
    const input = { ...employee, documents: [] };
    const ordinary = buildEmployeePaymentPlan(input, period, null, evidence.cash.dateTo);
    assert.deepEqual(buildEmployeePaymentPlan({ ...input, priorCreditMinor: 190_000 }, period, null, evidence.cash.dateTo), ordinary);
  }
  const plan = buildEmployeePaymentPlan({ ...next, ...payrollPlanSource(summary) }, evidence.periodKey, null, evidence.cash.dateTo);
  assert.equal(payrollPayoutForSlot(plan, 'first'), 0);
  assert.equal(payrollPayoutForSlot(plan, 'second'), 100_000);
  assert.equal(monthlyPayrollRemainingMinor(plan), 100_000);
  assert.equal(summarize({ ...evidence, timurNovemberAccrual: { ...prior, approvedAccrual: false } })?.priorCreditMinor, 0);
  assert.equal(summarize({ ...evidence, timurNovemberAccrual: { ...prior, grossPay: 57_900 } })?.priorCreditMinor, 0,
    'rounding two halves up is not an overpayment');
  assert.equal(summarize({ ...evidence, previousMonth: { ...evidence.previousMonth!,
    ledger: ledger('2026-11-01', '2026-11-30', [withdrawal(october)]) } })?.priorCreditMinor, 0,
    'an unmatched expense cannot create an advance');

  const netPosting = accrual('net-january:1', '2027-01-16', 1_000, '');
  const scheduled = { ...evidence, cash: cash('2026-12-01', '2027-01-16', []),
    ledger: ledger('2026-12-01', '2027-01-16', [netPosting]) };
  const scheduledSummary = summarize(scheduled);
  assert.equal(scheduledSummary?.priorCreditMinor, 190_000);
  assert.equal(scheduledSummary?.postedInstallments?.amounts.second, 1_000);
  const scheduledPlan = buildEmployeePaymentPlan({ ...next, ...payrollPlanSource(scheduledSummary) }, evidence.periodKey, null, scheduled.cash.dateTo);
  assert.equal(monthlyPayrollRemainingMinor(scheduledPlan), 100_000, 'the posting already includes the credit');

  const paid = { ...payment('january', '2027-01-16', 1_000), ...identity };
  const settled = { ...scheduled, cash: cash('2026-12-01', '2027-01-16', [paid]),
    ledger: ledger('2026-12-01', '2027-01-16', [netPosting, withdrawal(paid)]) };
  const settledSummary = summarize(settled);
  const settledPlan = buildEmployeePaymentPlan({ ...next, ...payrollPlanSource(settledSummary) }, evidence.periodKey, null, settled.cash.dateTo);
  assert.equal(settledSummary?.periodPaid, 1_000);
  assert.equal(monthlyPayrollRemainingMinor(settledPlan), 0);
  const withoutPosting = { ...settled, ledger: ledger('2026-12-01', '2027-01-16', [withdrawal(paid)]) };
  const cashOnlyPlan = buildEmployeePaymentPlan({ ...next, ...payrollPlanSource(summarize(withoutPosting)) },
    evidence.periodKey, null, withoutPosting.cash.dateTo);
  assert.equal(monthlyPayrollRemainingMinor(cashOnlyPlan), 0, 'a rounded issue closes the cash plan');
  const gross = { ...next, grossPay: 3_570, ...payrollPlanSource(summary) };
  const beforeRounding = buildEmployeePaymentPlan(gross, evidence.periodKey, null, evidence.cash.dateTo);
  assert.equal(payrollPayoutForSlot(beforeRounding, 'first'), 0);
  assert.equal(payrollPayoutForSlot(beforeRounding, 'second'), 150_000, 'round after deducting the confirmed credit from raw earnings');
  const archive = inspectPayrollSettlement(settled, [{ ...next, approvedAccrual: true, earnedToDate: false }]);
  assert.equal(archive.complete, true);
  assert.equal(archive.rows[0].remainingMinor, 0);
  assert.equal(archive.rows[0].priorCreditMinor, 190_000);
  assert.equal(archive.rows[0].paidMinor, 100_000);
});

test('Timur’s verified older balance and November excess are credited once, including with blank 1C comments', () => {
  const name = FILM_TRAINEE_NAME;
  const identity = { employeeRef: 'c5f81026-e36a-11f1-95c1-002590803daf', employeeName: 'Назранов Тимур' };
  const opening = [{ employeeRef: identity.employeeRef, organizationRef: 'organization', signedMinor: 700_000 }];
  const october = { ...payment('october', '2026-11-01', 64_800), ...identity };
  const november = { ...payment('november', '2026-11-11', 58_000), ...identity };
  const movements = [accrual('october-accrual:1', '2026-11-01', 64_800, 'Проценты за окт'), withdrawal(october), withdrawal(november)];
  const day = '2026-12-04';
  const cash = (dateFrom: string, dateTo: string, documents: Payment[]): PayrollCashRead => ({ dateFrom, dateTo, checkedAt, documents });
  const ledger = (dateFrom: string, dateTo: string, rows: Movement[], balance = opening): PayrollLedgerRead => ({
    dateFrom, dateTo, checkedAt, employees: [identity], movementCount: rows.length,
    allocationEvidence: { opening: balance, movements: rows.map(row => ({ ...row, employeeRef: identity.employeeRef })) },
  });
  const prior = { name, grossPay: 56_084, dayPay: 0, fixedDeduction: 0, advance: 58_000, approvedAccrual: true };
  const december = { ...prior, grossPay: 3_600, advance: 0, approvedAccrual: false, earnedToDate: true };
  const nov = { cash: cash('2026-11-01', '2026-11-30', [october, november]), ledger: ledger('2026-11-01', '2026-11-30', movements) };
  const fullCash = cash('2026-11-01', day, [october, november]);
  const currentCash = cash('2026-12-01', day, []);
  const initialDecember = [{ ...opening[0], signedMinor: 6_500_000 }];
  for (const comment of ['ноябрь', '', 'Зарплата за ноябрь 2026']) {
    const posting = accrual('november-accrual:1', '2026-12-01', 56_000, comment);
    const decemberLedger = ledger('2026-12-01', day, [posting], initialDecember);
    const source: Evidence = { periodKey: '2026-12', cash: currentCash, ledger: decemberLedger,
      balance: { version: 1, checkedAt, asOf: day, rows: [{ ...identity, ...opening[0], signedMinor: 900_000 }] },
      previousMonth: nov, timurNovemberAccrual: prior };
    const summary = paymentCardSummary(source, name, [name], december);
    assert.equal(summary?.priorCreditMinor, 900_000);
    assert.equal(summary?.periodPaid, 0);
    assert.equal(summary?.reconciliationComplete, true);
    const planSource = payrollPlanSource(summary);
    const plan = buildEmployeePaymentPlan({ ...december, ...planSource }, '2026-12', null, day);
    assert.equal(monthlyPayrollRemainingMinor(plan), 0);
    const larger = buildEmployeePaymentPlan({ ...december, ...planSource, grossPay: 30_000 }, '2026-12', null, day);
    assert.equal(payrollPayoutForSlot(larger, 'first'), 600_000);
    assert.equal(payrollPayoutForSlot(larger, 'second'), 1_500_000);
    assert.equal(monthlyPayrollRemainingMinor(larger), 2_100_000);

    const novemberView = projectPersonalSettlement('2026-11', name, fullCash,
      ledger('2026-11-01', day, [...movements, posting]), 56_100, { grossPay: prior.grossPay });
    assert.deepEqual(novemberView, { accrued: 56_100, paid: 58_000, remaining: 0, paymentBasis: 'statement', creditedToNextMonth: 9_000 });
    assert.ok(validEmployeePayrollView({ ...novemberView, month: '2026-11', state: 'confirmed' }, '2026-11'));
    const finalDecember = projectPersonalSettlement('2026-12', name, currentCash, decemberLedger, 3_600,
      { grossPay: 3_600, novemberCredit: 9_000, novemberAccruedMinor: 5_608_400 });
    assert.deepEqual(finalDecember, { accrued: 3_600, paid: 0, remaining: 0, creditedFromEarlier: 3_600, remainingAdvanceDebt: 5_400 });
    assert.ok(validEmployeePayrollView({ ...finalDecember, month: '2026-12', state: 'confirmed' }, '2026-12'));
  }

  for (const entries of [[accrual('unknown:1', '2026-12-01', 25_000, '')], [
    accrual('first:1', '2026-12-01', 56_000, ''), accrual('duplicate:1', '2026-12-01', 56_000, '')]]) {
    const unclear = projectPersonalSettlement('2026-11', name, fullCash, ledger('2026-11-01', day, [...movements, ...entries]),
      56_100, { grossPay: prior.grossPay });
    assert.equal(unclear?.creditedToNextMonth, undefined);
  }
});
