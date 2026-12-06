import test from 'node:test';
import assert from 'node:assert/strict';
import { paymentCardSummary, type Evidence } from '../app/(dashboard)/admin/payroll/PayrollPaymentEvidence';
const ref = '13300392-e2e6-11e1-a47e-0025901e48ef';
const data: Evidence = { periodKey: '2026-09', balance: { version: 1, asOf:'2026-10-18',checkedAt:'2026-10-18T10:00:00Z', rows:[] },
  cash:{ dateFrom:'2026-09-01',dateTo:'2026-10-18',checkedAt:'2026-10-18T10:00:00Z',documents:[
    {key:'doc:1',employeeRef:ref,employeeName:'Чеченова Милана',documentNumber:'1',documentDate:'2026-10-01',amount:12500,comment:'',advancePeriod:null,identityConfirmed:true},
    {key:'doc:2',employeeRef:ref,employeeName:'Чеченова Милана',documentNumber:'2',documentDate:'2026-10-16',amount:76500,comment:'',advancePeriod:null,identityConfirmed:true},
  ]} };
test('card headline and detail share cash sum and authoritative zero without portal rounding debt',()=>{
  const result=paymentCardSummary(data,'Чеченова Милана',['Чеченова Милана']);
  assert.equal(result?.paid,89000);assert.equal(result?.balance.remainingMinor,0);assert.equal(result?.documents.length,2);
  assert.equal(result?.periodPaid,89000);
  assert.equal(paymentCardSummary({...data,periodKey:'2026-10'},'Чеченова Милана',['Чеченова Милана'])?.periodPaid,0);
});
test('missing evidence and unmatched identity remain unknown',()=>{
  assert.equal(paymentCardSummary(null,'Чеченова Милана',['Чеченова Милана']),null);
  assert.equal(paymentCardSummary(data,'Другой сотрудник',['Другой сотрудник']),null);
});

test('a recipient with no current cash or movements uses the verified prior identity without importing old payouts', () => {
  const name = 'Кумахова Диана';
  const current = { dateFrom: '2026-12-01', dateTo: '2026-12-03', checkedAt: '2026-12-03T14:27:00Z' };
  const previous = { dateFrom: '2026-11-01', dateTo: '2026-11-30', checkedAt: current.checkedAt };
  const old = { ...data.cash.documents[0], documentDate: '2026-11-16', employeeName: name };
  const evidence: Evidence = { periodKey: '2026-12', balance: { ...data.balance, asOf: current.dateTo, checkedAt: current.checkedAt },
    cash: { ...current, documents: [] }, ledger: { ...current, employees: [], movementCount: 0 },
    previousMonth: { cash: { ...previous, documents: [old] }, ledger: { ...previous, employees: [], movementCount: 0 } } };
  assert.equal(paymentCardSummary(evidence, name, [name])?.periodPaid, 0);
  const conflicting = { ...evidence, ledger: { ...evidence.ledger!, employees: [{ employeeName: 'Другой сотрудник', employeeRef: ref }] } };
  assert.equal(paymentCardSummary(conflicting, name, [name, 'Другой сотрудник']), null);
  const unverified = { ...evidence, cash: { ...evidence.cash, documents: [{ ...old, documentDate: current.dateTo, identityConfirmed: false }] } };
  assert.equal(paymentCardSummary(unverified, name, [name]), null);
});
test('confirmed mixed advance updates the card without changing total paid or another month',()=>{
  const evidence: Evidence = {...data,cash:{...data.cash,documents:[{...data.cash.documents[0],employeeName:'Ахобекова Залина',documentNumber:'00OF-001802',amount:23000,comment:'13000 аванс 09.2026'}]}};
  const result=paymentCardSummary(evidence,'Ахобекова Залина',['Ахобекова Залина']);
  assert.equal(result?.advances,13000);assert.equal(result?.paid,23000);
  assert.equal(paymentCardSummary({...evidence,periodKey:'2026-10'},'Ахобекова Залина',['Ахобекова Залина'])?.advances,0);
});

test('November full-month postings reconcile only for the two confirmed recipients', () => {
  const cases = [
    { name: 'Даудова Татьяна', posted: 15000, paid: 0, expected: 15000 },
    { name: 'Тохов Астемир', posted: 100000, paid: 50000, expected: 50000 },
    { name: 'Кумахова Диана', posted: 15000, paid: 0, expected: null },
  ];
  for (const { name, posted, paid, expected } of cases) {
    const org = 'organization';
    const doc = {key:'paid:1', employeeRef:ref, employeeName:name, documentNumber:'paid', documentDate:'2026-11-29',
      amount:paid, comment:'аванс 11.2026', advancePeriod:'2026-11', identityConfirmed:true};
    const entry = {employeeRef:ref, organizationRef:org, key:'posting:1', date:'2026-12-01', sign:-1,
      amountMinor:posted*100, kind:'asset_liability_movement', comment:'выплата на 1е число'};
    const movements = paid ? [entry, { ...entry, key:'paid:2', date:doc.documentDate, sign:1, amountMinor:paid*100, kind:'cash_expense', comment:'' }] : [entry];
    const monthEvidence: Evidence = {
      periodKey:'2026-11', balance:{ ...data.balance, asOf:'2026-12-02', rows:[{ employeeRef:ref, employeeName:name, organizationRef:org, signedMinor:(paid-posted)*100 }] },
      cash:{ ...data.cash, dateFrom:'2026-11-01', dateTo:'2026-12-02', documents:paid ? [doc] : [] },
      ledger:{ dateFrom:'2026-11-01', dateTo:'2026-12-02', checkedAt:data.cash.checkedAt, employees:[{employeeRef:ref, employeeName:name}], movementCount:movements.length,
        allocationEvidence:{ opening:[], movements } },
    };
    assert.equal(paymentCardSummary(monthEvidence,name,[name])?.verifiedRemaining,expected);
    const laterWindow = { dateFrom:'2026-12-01', dateTo:'2027-01-02' };
    const later: Evidence = {
      ...monthEvidence, periodKey:'2026-12', cash:{ ...monthEvidence.cash, ...laterWindow, documents:[] },
      ledger:{ ...monthEvidence.ledger!, ...laterWindow, allocationEvidence:{ opening:[], movements:[{ ...entry, date:'2027-01-01' }] } },
    };
    assert.equal(paymentCardSummary(later,name,[name])?.verifiedRemaining,null);
    const mixed = {...monthEvidence,ledger:{...monthEvidence.ledger!, allocationEvidence:{ opening:[], movements:[...movements, {...entry,key:'extra:1',comment:'Зарплата за ноябрь'}] }}};
    assert.equal(paymentCardSummary(mixed,name,[name])?.verifiedRemaining,null,'do not add a separate month posting to a first-day posting');
  }
});

test('an advance paid after October salary closed appears only in November and reduces its plan', async () => {
  const { buildEmployeePaymentPlan } = await import('../lib/payroll-upcoming-plan');
  const name = 'Чеченова Милана';
  const dateFrom = '2026-10-01', dateTo = '2026-10-31';
  const previousWindow = { dateFrom, dateTo, checkedAt: data.cash.checkedAt };
  const doc = (key: string, documentDate: string, amount: number, comment = '') => ({
    ...data.cash.documents[0], key: key + ':1', documentNumber: key, documentDate, amount, comment,
  });
  const octoberPaid = doc('october-payment', '2026-10-22', 100_000, 'Зарплата за 2026-10');
  const advance = doc('november-advance', '2026-10-29', 10_000);
  const movementBase = { employeeRef: ref, organizationRef: 'organization', comment: '' };
  const withdrawal = (document: typeof advance) => ({ ...movementBase,
    key: document.documentNumber + ':2', date: document.documentDate, sign: 1,
    amountMinor: document.amount * 100, kind: 'cash_expense' });
  const movements = [{ ...movementBase, key: 'salary:1', date: '2026-10-20', sign: -1,
    amountMinor: 10_000_000, kind: 'asset_liability_movement', comment: 'зарплата за октябрь' },
  withdrawal(octoberPaid), withdrawal(advance)];
  const window = { ...previousWindow, dateFrom: '2026-11-01', dateTo: '2026-11-30' };
  const ledger = { ...window, employees: [{ employeeName: name, employeeRef: ref }], movementCount: 0,
    allocationEvidence: { opening: [], movements: [] } };
  const evidence: Evidence = { periodKey: '2026-11', balance: { ...data.balance, rows: [] },
    cash: { ...window, documents: [] }, ledger,
    previousMonth: {
      cash: { ...previousWindow, documents: [octoberPaid, advance] },
      ledger: { ...ledger, ...previousWindow, movementCount: movements.length, allocationEvidence: { opening: [], movements } },
    },
  };
  const fields = { name, grossPay: 116_000, dayPay: 10_500, fixedDeduction: 0, advance: 0, approvedAccrual: true };
  const summary = paymentCardSummary(evidence, name, [name], fields);
  assert.ok(summary);
  assert.equal(summary.advances, 10_000);
  assert.equal(summary.periodPaid, 10_000);
  assert.deepEqual(summary.documents.map(document => document.key), [advance.key]);
  const plan = buildEmployeePaymentPlan({ ...fields, ...summary }, '2026-11', null, window.dateTo);
  assert.deepEqual(plan.remaining, { first: 50_000, second: 10_550_000, other: 0 });
});

test('Marat’s settled payout is separated from an unconfirmed 1C accrual across months', async () => {
  const { default: React } = await import('react');
  const { renderToStaticMarkup } = await import('react-dom/server');
  const { default: PayrollPaymentEvidence } = await import('../app/(dashboard)/admin/payroll/PayrollPaymentEvidence');
  Object.assign(globalThis, { React });
  const employee = 'Улубиев Марат';
  const employeeRef = '830a355a-aeab-11df-8fe6-00241d5a8bc3';
  for (const [periodKey, checkedThrough, documentNumber] of [
    ['2026-11', '2026-12-02', '00OF-002217'],
    ['2026-12', '2027-01-02', 'later'],
  ]) {
    const evidence: Evidence = {
      periodKey,
      balance: { ...data.balance, asOf: checkedThrough, rows: [
        { employeeRef, employeeName: employee, organizationRef: 'org', signedMinor: 1_000_000 },
      ] },
      cash: { ...data.cash, dateFrom: periodKey + '-01', dateTo: checkedThrough, documents: [
        { ...data.cash.documents[0], employeeRef, employeeName: employee, documentNumber,
          documentDate: periodKey + '-25', amount: 10_000 },
      ] },
    };
    const plan = { name: employee, approvedAccrual: true, salaryType: 'fixed_salary', grossPay: 10_000,
      dayPay: 0, fixedDeduction: 0, advance: 0 };
    const render = (fields: typeof plan, source = evidence) => renderToStaticMarkup(React.createElement(PayrollPaymentEvidence, {
      employee, periodKey, names: [employee], plan: fields, read: { data: source, error: '', retry: () => {} },
    }));
    assert.match(render(plan), /По ведомости выплачено полностью.*К выдаче 0 ₽.*в 1С пока не подтверждено/);
    assert.doesNotMatch(render(plan), /Выдано больше, чем начислено/);
    const dateFrom = evidence.cash.dateFrom, dateTo = evidence.cash.dateTo;
    const movement = { employeeRef, organizationRef: 'org', key: 'posting:1', date: checkedThrough.slice(0, 7) + '-01',
      sign: -1, amountMinor: 1_000_000, kind: 'asset_liability_movement', comment: 'выплата на 1е число' };
    const receipt = { ...movement, key: 'doc:2', date: periodKey + '-25', sign: 1, kind: 'cash_expense', comment: '' };
    const ledger = { dateFrom, dateTo, checkedAt: data.cash.checkedAt, employees: [], movementCount: 2,
      allocationEvidence: { opening: [], movements: [movement, receipt] } };
    assert.match(render(plan, { ...evidence, ledger }), /По ведомости выплачено полностью/);
    const conflictingLedger = { ...ledger, allocationEvidence: { opening: [], movements: [
      { ...movement, amountMinor: 1_200_000 }, receipt,
    ] } };
    assert.match(render(plan, { ...evidence, ledger: conflictingLedger }), /Выдано больше, чем начислено/);
    assert.match(render({ ...plan, grossPay: 9_000 }), /Выдано больше, чем начислено/);
    assert.match(render({ ...plan, approvedAccrual: false }), /Выдано больше, чем начислено/);
    const nextPayment = { ...evidence.cash.documents[0], key: 'other:1', documentNumber: 'Other', documentDate: checkedThrough, amount: 2000 };
    const later = { ...evidence, cash: { ...evidence.cash, documents: [...evidence.cash.documents, nextPayment] } };
    assert.doesNotMatch(render(plan, later), /Other|Расходники для сверки/);
    const inconsistent = { ...evidence, cash: { ...evidence.cash, documents: [
      ...evidence.cash.documents, { ...nextPayment, comment: 'Назначение не указано' },
    ] } };
    assert.match(render(plan, inconsistent), /Расходники для сверки/);
    assert.doesNotMatch(render(plan, inconsistent), /По ведомости выплачено полностью/);
  }
});
