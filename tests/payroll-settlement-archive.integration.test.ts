import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { once } from 'node:events';
import test from 'node:test';
import type { AddressInfo } from 'node:net';

// This suite creates its own periods and is only enabled on a disposable DB.
const database = process.env.PAYROLL_ARCHIVE_TEST_DATABASE_URL;

test('a verified month survives concurrent closure, rolls forward, and retains its evidence after a correction', { skip: !database }, async () => {
  const dbUrl = new URL(database!);
  assert.equal(dbUrl.hostname, '127.0.0.1');
  assert.equal(dbUrl.pathname, '/payroll_archive_verified');
  process.env.DATABASE_URL = database;
  const { prisma } = await import('../lib/prisma');
  const { paymentCardSummary } = await import('../lib/payroll-payment-summary');
  const { auditOneArchivedPayrollMonth, closeAdminPayrollSettlement, flagLateArchivedPayments, payrollSettlementEntryStatus, readAdminPayrollSettlement } =
    await import('../lib/payroll-settlement-archive-store');
  const name = 'Чеченова Милана', ref = '420e990c-201d-11ef-ac00-002590803daf', org = '397ab071-f886-4b54-a952-14c80ff41557';
  const base = { mode: 'read-only', ok: true, complete: true, write_operations: false, organization_filter: '' };
  const employee = { employee_name: name, employee_ref: ref, organization_ref: org };
  let octoberAmount = 1000;
  let advanceAmount = 300;
  let forbidReads = false;
  const reads: { url: string; from: string; to: string }[] = [];
  const cash = (id: string, date: string, amount: number, comment = '') => ({ ...employee,
    document_number: id, document_ref: id, line_number: 1, document_date: date, amount,
    document_comment: comment, employee_analytics_conflict: false });
  const fixtures = () => [
    cash('early', '2026-10-29', advanceAmount, 'Аванс 11.2026'),
    cash('oct', '2026-11-01', octoberAmount),
  ];
  const movements = () => [{ ...employee, document_ref: 'salary-oct', line_number: 1, period: '2026-10-20',
    sign: -1, amount: 1000, document_kind: 'asset_liability_movement', accrual_document_comment: 'зарплата за октябрь' },
  ...fixtures().map(row => ({ ...employee, document_ref: row.document_ref, line_number: 1, period: row.document_date,
    sign: 1, amount: row.amount, document_kind: 'cash_expense', accrual_document_comment: '' }))];
  const server = createServer((request, response) => {
    const url = new URL(request.url!, 'http://localhost');
    const from = url.searchParams.get('date_from') ?? '', to = url.searchParams.get('date_to') ?? '';
    reads.push({ url: url.pathname, from, to });
    if (forbidReads) { response.writeHead(503).end(); return; }
    const finish = (data: object) => response.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify(data));
    if (url.pathname === '/payroll-cash-payments') {
      const rows = fixtures().filter(row => row.document_date >= from && row.document_date <= to);
      return finish({ ...base, contract_version: 'payroll-cash-payments-v1', date_from: from, date_to: to, rows,
        totals: { rows: rows.length, amount: rows.reduce((sum, row) => sum + row.amount, 0) } });
    }
    const total = (date: string, includesDate: boolean) => movements().filter(row => includesDate ? row.period <= date : row.period < date)
      .reduce((sum, row) => sum + row.sign * row.amount, 0);
    if (url.searchParams.get('detail') === 'ledger') {
      return finish({ ...base, contract_version: 'payroll-ledger-v1', article: 'Заработная плата',
        source: 'РегистрНакопления.ПрочиеАктивыПассивы', payroll_month_assignment: 'not_inferred',
        date_from: from, date_to: to, end_exclusive: new Date(Date.parse(to) + 86_400_000).toISOString().slice(0, 10),
        opening: [{ ...employee, balance_signed: total(from,false) }],
        closing: [{ ...employee, balance_signed: total(to,true) }],
        movements: movements().filter(row => row.period >= from && row.period <= to) });
    }
    const asOf = url.searchParams.get('as_of')!;
    const signed = total(asOf,true);
    return finish({ ...base, endpoint: 'payroll-balance', contract_version: 'payroll-balance-v1', as_of: asOf,
      article: 'Заработная плата', source: 'РегистрНакопления.ПрочиеАктивыПассивы.Остатки',
      totals_scope: 'returned_rows', balance_sign_interpretation: 'not_validated_against_report',
      rows: [{ ...employee, closing_balance_signed: signed }],
      totals: { rows: 1, closing_balance_signed: signed, rows_without_employee: 0 } });
  });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  process.env['1C_BASE_URL'] = 'http://127.0.0.1:' + (server.address() as AddressInfo).port;
  process.env['1C_API_USER'] = 'test';
  process.env['1C_API_PASSWORD'] = 'test';
  const period = '2026-10', subsequent = '2026-11', today = '2026-12-02';
  try {
    const p = await prisma.payrollPeriod.create({ data: { periodKey: period, year: 2026, month: 9 } });
    await prisma.payrollRun.create({ data: { periodId: p.id, runNumber: 1, status: 'FINAL', employeeResults: { create: {
      employeeName: name, department: 'Розница', payrollDepartment: 'Розница', salaryType: 'retail_sales_bonus',
      position: 'Менеджер', salaryRule: 'test', daysSource: 'test', status: 'OK', dayPay: 1000, grossPay: 1000, netPay: 1000,
    } } } });

    await prisma.payrollEmployeeResult.updateMany({ where: { employeeName: name }, data: { grossPay: 2000 } });
    assert.ok('error' in await closeAdminPayrollSettlement(period,today,1), 'partial 1C accrual cannot close the approved salary');
    await prisma.payrollEmployeeResult.updateMany({ where: { employeeName: name }, data: { grossPay: 1000 } });
    const [closed, retry] = await Promise.all([closeAdminPayrollSettlement(period,today,1),closeAdminPayrollSettlement(period,today,1)]);
    assert.equal([closed, retry].filter(result => 'archive' in result).length, 1);
    const saved = await prisma.payrollOneCControlSnapshot.findMany({ where: { periodKey: period } });
    assert.equal(saved.length, 1);

    reads.length = 0;
    forbidReads = true;
    const archive = await readAdminPayrollSettlement(period,today,false);
    assert.equal(archive.archive?.status, 'archived');
    assert.equal(await payrollSettlementEntryStatus(period), 'closed');
    assert.equal(archive.archivedRows?.[0].paidMinor, 100000);
    assert.equal(reads.length, 0);

    forbidReads = false;
    const next = await readAdminPayrollSettlement(subsequent,today,false);
    assert.equal(next.previousMonth?.cash.documents.find(doc => doc.key === 'early:1')?.advancePeriod, subsequent);
    const nextSummary = paymentCardSummary(next, name, [name]);
    assert.equal(nextSummary?.advances, 300);
    assert.equal(nextSummary?.periodPaid, 300);
    assert.ok(!reads.some(entry => entry.from === '2026-10-01'), 'next month uses the archived calendar');

    octoberAmount = 900;
    await auditOneArchivedPayrollMonth(today);
    const readsAfterAudit = reads.length;
    await auditOneArchivedPayrollMonth(today);
    assert.equal(reads.length, readsAfterAudit, 'background requests do not repeat the audit that day');
    const changed = await readAdminPayrollSettlement(period,today,false);
    assert.equal(changed.archive?.status, 'changed');
    assert.equal(changed.archivedRows?.[0].paidMinor, 100000);
    assert.ok('settlementComparison' in changed);
    const row = changed.settlementComparison?.rows.find(item => item.name === name);
    assert.equal(row?.before?.paidMinor, 100000);
    assert.equal(row?.current?.paidMinor, 90000);
    assert.equal(row?.current?.remainingMinor, 10000);
    assert.deepEqual(row?.receipts.map(item => [item.number, item.beforeMinor, item.currentMinor]), [['oct', 100000, 90000]]);
    forbidReads = true;
    const offline = await readAdminPayrollSettlement(period,'2026-12-03',false);
    assert.ok('archiveSourceUnavailable' in offline);
    assert.equal(offline.archiveSourceUnavailable, true);
    assert.equal(offline.archivedRows?.[0].paidMinor, 100000);
    assert.ok(!('settlementComparison' in offline));
    await assert.rejects(readAdminPayrollSettlement(period,'2026-12-03',true), 'a forced live read must not masquerade as fresh');
    forbidReads = false;
    assert.ok('error' in await closeAdminPayrollSettlement(period,today,1), 'unpaid remainder prevents new closure');
    octoberAmount = 1000;
    const reclosed = await closeAdminPayrollSettlement(period,today,1);
    assert.ok('archive' in reclosed);
    assert.equal(reclosed.archive?.revision, 2);

    advanceAmount = 450;
    const advanceChanged = await readAdminPayrollSettlement(period,today,true);
    assert.equal(advanceChanged.archive?.status, 'changed', 'a forward advance change invalidates the archived calendar slice');
    const freshNext = await readAdminPayrollSettlement(subsequent,today,true);
    assert.equal(freshNext.previousMonth?.cash.documents.find(doc => doc.key === 'early:1')?.amount, 450);
    advanceAmount = 300;
    assert.ok('archive' in await closeAdminPayrollSettlement(period,today,1));

    const latestArchive = await prisma.payrollOneCControlSnapshot.findFirstOrThrow({
      where: { periodKey: period, kind: 'PAYOUT_RECONCILIATION' }, select: { sourceCheckedAt: true },
    });
    const lateCheckedAt = new Date(latestArchive.sourceCheckedAt.getTime() + 1).toISOString();
    await flagLateArchivedPayments({ ...next, cash: { ...next.cash, dateTo: '2026-12-03', checkedAt: lateCheckedAt,
      documents: [{ ...next.previousMonth!.cash.documents[0], key: 'late:1', employeeName: name, identityConfirmed:true,
        documentDate: '2026-12-03', comment: 'Зарплата за 2026-10', advancePeriod:null }] } });
    const afterLate = await readAdminPayrollSettlement(period,'2026-12-03',false);
    assert.equal(afterLate.archive?.status, 'changed');
    assert.equal(await payrollSettlementEntryStatus(period), 'changed', 'late data must reopen the period on entry');

    // Exercise the automatic first closure independently of manual re-closure.
    await prisma.payrollOneCControlSnapshot.deleteMany({ where: { periodKey: period,
      kind: { startsWith: 'PAYOUT_RECONCILIATION' } } });
    octoberAmount = 900;
    const partial = await readAdminPayrollSettlement(period, today, true, false, true);
    assert.equal(partial.archive, null);
    assert.ok('automaticCloseHold' in partial);
    assert.deepEqual(partial.automaticCloseHold, { reason: 'remaining', amountMinor: 10000 });
    octoberAmount = 1050;
    assert.equal((await readAdminPayrollSettlement(period, today, true, true)).archive, null, 'a surplus must be reviewed');
    octoberAmount = 1000;
    const displayOnly = await readAdminPayrollSettlement(period, today, true, false, true);
    assert.equal(displayOnly.archive, null, 'the UI read must not close the month');
    assert.ok('automaticCloseHold' in displayOnly);
    assert.deepEqual(displayOnly.automaticCloseHold, { reason: 'awaiting-check' });
    const automated = await readAdminPayrollSettlement(period, today, true, true);
    assert.equal(automated.archive?.status, 'archived');
    assert.equal(automated.archive?.automatically, true);
    assert.equal(await payrollSettlementEntryStatus(period), 'closed-automatically');

    octoberAmount = 950;
    await auditOneArchivedPayrollMonth('2026-12-03');
    assert.equal(await payrollSettlementEntryStatus(period), 'changed');
    const discrepancy = await readAdminPayrollSettlement(period, '2026-12-03', false, true);
    assert.ok('settlementComparison' in discrepancy);
    assert.equal(discrepancy.settlementComparison?.rows[0]?.current?.paidMinor, 95000);
    octoberAmount = 1000;
    assert.equal((await readAdminPayrollSettlement(period, '2026-12-03', true, true)).archive?.status, 'changed',
      'restored figures do not silently overwrite a flagged archive');
  } finally {
    await prisma.payrollOneCControlSnapshot.deleteMany({ where: { kind: { startsWith: 'PAYOUT_RECONCILIATION' },
      periodKey: { in: [period, today.slice(0,7)] } } });
    await prisma.payrollPeriod.deleteMany({ where: { periodKey: period } });
    await prisma.$disconnect();
    await new Promise<void>(resolve => server.close(() => resolve()));
  }
});
