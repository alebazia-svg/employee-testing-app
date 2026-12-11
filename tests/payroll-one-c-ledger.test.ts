import test from 'node:test';
import assert from 'node:assert/strict';
import { isFullSalaryLedgerPosting, parsePayrollLedgerResponse, payrollPostedAccrual, payrollLedgerAccrualPeriod, payrollPostedComponents, payrollPostedFirstPayout, payrollPostedMuhamedNovember } from '../lib/payroll-one-c-ledger';
const row = {organization_ref:'org', employee_ref:'person', employee_name:'Сотрудник'};
const fixture = () => ({ok:true, complete:true, mode:'read-only',write_operations:false,contract_version:'payroll-ledger-v1',
  source:'РегистрНакопления.ПрочиеАктивыПассивы',article:'Заработная плата',payroll_month_assignment:'not_inferred',
  date_from:'2026-10-01',date_to:'2026-10-18',end_exclusive:'19.10.2026 0:00:00',
  opening:[{...row,balance_signed:-23000}],closing:[],movements:[{...row,document_ref:'doc',line_number:1,period:'01.10.2026 17:31:26',sign:1,amount:23000}]});
const parse = (p: unknown) => parsePayrollLedgerResponse(p,'2026-10-01','2026-10-18','2026-10-18T12:00:00Z');
test('complete movement chain reconciles including zero closing and identifies employee',()=>{
  assert.equal(parse(fixture()).movementCount,1); assert.equal(parse(fixture()).employees.length,1);
});
test('incomplete, duplicate and contradictory balances fail closed',()=>{
  const missing=fixture();missing.complete=false;assert.throws(()=>parse(missing));
  const duplicate=fixture();duplicate.movements.push(duplicate.movements[0]);assert.throws(()=>parse(duplicate));
  const mismatch=fixture();mismatch.movements[0].amount=22999;assert.throws(()=>parse(mismatch));
  const crossOrg=fixture();crossOrg.movements[0].organization_ref='other';assert.throws(()=>parse(crossOrg));
  const truncated=fixture();truncated.end_exclusive='02.10.2026 0:00:00';assert.throws(()=>parse(truncated));
});
test('posted accrual requires an explicit month and is not inferred from issuance',()=>{
 const ledger=parse(fixture());
 assert.equal(payrollPostedAccrual(ledger,'person','2026-09'),null);
 const movement={employeeRef:'person',organizationRef:'org',key:'accrual',date:'2026-10-01',sign:-1,amountMinor:10150000,kind:'asset_liability_movement',comment:'Проценты за сент\n'};
 ledger.allocationEvidence!.movements=[movement];ledger.dateFrom='2026-09-01';
 assert.equal(payrollPostedAccrual(ledger,'person','2026-09'),101500);
 assert.equal(payrollPostedAccrual(ledger,'person','2026-10'),null);
 ledger.allocationEvidence!.movements.push({...movement,key:'other',comment:'Бонусы к продажам'});
 assert.equal(payrollPostedAccrual(ledger,'person','2026-09'),null);
});
test('owner-confirmed August premiums never inflate September; changed facts need review',()=>{
 for (const [line,ref,amount] of [
  [2,'55161477-dada-11ea-971d-0025901e48ee',1000000],
  [3,'0fae75a8-b8d2-11ed-a2b7-0025901e48ee',4250000],
  [4,'b46dff11-4e74-11eb-ad6f-0025901e48ee',1000000],
 ] as const) {
  const ledger=parse(fixture());ledger.dateFrom='2026-08-01';
  const premium={employeeRef:ref,organizationRef:'1c2d6c5c-251f-11ec-ac9f-0025901e48ee',key:`d8eb7f2e-a5f9-11f1-b4fd-002590803daf:${line}`,date:'2026-09-01',sign:-1,amountMinor:amount,kind:'asset_liability_movement',comment:'Бонусы к продажам\n'};
  ledger.allocationEvidence!.movements=[premium,{...premium,key:'sept',date:'2026-10-01',amountMinor:12800000,comment:'Проценты за сент'}];
  assert.equal(payrollPostedAccrual(ledger,ref,'2026-08'),amount/100);
  assert.equal(payrollPostedAccrual(ledger,ref,'2026-09'),128000);
  for (const change of [{amountMinor:amount+100},{date:'2026-09-02'},{comment:'Бонусы к продажам за сентябрь'},{key:'another'},{organizationRef:'other'}]) {
   ledger.allocationEvidence!.movements[0]={...premium,...change};
   assert.equal(payrollPostedAccrual(ledger,ref,'2026-09'),null);
  }
 }
});


test('the confirmed Muhamed November advance posting does not duplicate October', () => {
  const row = { employeeRef: 'e046e927-d449-11f1-95c1-002590803daf', organizationRef: '1c2d6c5c-251f-11ec-ac9f-0025901e48ee',
    key: '85cfa7fa-e199-11f1-95c2-002590803daf:7', date: '2026-11-16', sign: -1, amountMinor: 2400000,
    kind: 'asset_liability_movement', comment: 'Проценты за окт' };
  const confirmed = { ...row, key: '85cfa7fa-e199-11f1-95c1-002590803daf:7' };
  assert.equal(payrollLedgerAccrualPeriod(confirmed), '2026-11');
  assert.equal(payrollLedgerAccrualPeriod(row), '2026-10');
  assert.equal(payrollLedgerAccrualPeriod({ ...confirmed, amountMinor: 2500000 }), '2026-10');
  const remainder = { ...confirmed, key: 'bebd4408-ed7b-11f1-95c2-002590803daf:5', date: '2026-12-01', amountMinor: 3000000, comment: 'ноябрь' };
  const ledger = { ...parse(fixture()), dateFrom: '2026-11-01', dateTo: '2026-12-01', allocationEvidence: { opening: [], movements: [confirmed, remainder] } };
  assert.equal(payrollPostedFirstPayout(ledger, [confirmed.employeeRef], '2026-11').amount, 30000);
  assert.equal(payrollPostedMuhamedNovember(ledger), 54000);
});

test('the same November document has full salaries and workdays that require a second posting', () => {
  const movement = { organizationRef: '1c2d6c5c-251f-11ec-ac9f-0025901e48ee', date: '2026-12-01', sign: -1,
    kind: 'asset_liability_movement', comment: 'ноябрь\n\n' };
  const marat = { ...movement, employeeRef: '830a355a-aeab-11df-8fe6-00241d5a8bc3', key: 'bebd4408-ed7b-11f1-95c2-002590803daf:4', amountMinor: 1000000 };
  const zalina = { ...movement, employeeRef: '55161477-dada-11ea-971d-0025901e48ee', key: 'bebd4408-ed7b-11f1-95c2-002590803daf:7', amountMinor: 1050000 };
  const milana = { ...movement, employeeRef: '420e990c-201d-11ef-ac00-002590803daf',
    key: 'bebd4408-ed7b-11f1-95c2-002590803daf:11', amountMinor: 1020000 };
  const commissions = { ...zalina, key: 'second:1', date: '2026-12-16', amountMinor: 10650000, comment: 'Проценты за ноябрь' };
  const ledger = { ...parse(fixture()), dateFrom: '2026-11-01', dateTo: '2026-12-17', allocationEvidence: { opening: [], movements: [marat, zalina, milana] } };
  assert.equal(payrollPostedAccrual(ledger, marat.employeeRef, '2026-11'), 10000);
  assert.equal(payrollPostedAccrual(ledger, marat.employeeRef, '2026-10'), null);
  assert.equal(isFullSalaryLedgerPosting(marat), true);
  assert.equal(isFullSalaryLedgerPosting(zalina), false);
  assert.equal(payrollLedgerAccrualPeriod(milana), '2026-11');
  assert.equal(isFullSalaryLedgerPosting(milana), false);
  assert.deepEqual(payrollPostedComponents(ledger, [milana.employeeRef], '2026-11')?.single,
    { kind: 'workdays', date: movement.date, amountMinor: 1020000 });
  assert.equal(payrollLedgerAccrualPeriod({ ...milana, amountMinor: 1080000 }), '2026-11');
  assert.equal(payrollLedgerAccrualPeriod({ ...milana, amountMinor: 1019900 }), null);
  assert.equal(payrollLedgerAccrualPeriod({ ...milana, employeeRef: zalina.employeeRef }), null);
  assert.deepEqual(payrollPostedComponents(ledger, [zalina.employeeRef], '2026-11')?.single, { kind: 'workdays', date: movement.date, amountMinor: 1050000 });
  ledger.allocationEvidence.movements.push(commissions);
  assert.equal(payrollPostedComponents(ledger, [zalina.employeeRef], '2026-11')?.amountMinor, 11700000);
  for (const change of [{ amountMinor: 1000100 }, { employeeRef: zalina.employeeRef }, { date: '2026-12-02' }, { sign: 1 }, { key: 'other:4' }]) {
    assert.equal(payrollLedgerAccrualPeriod({ ...marat, ...change }), null);
  }
});
