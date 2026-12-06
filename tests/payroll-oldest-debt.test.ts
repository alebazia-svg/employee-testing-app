import test from 'node:test';
import assert from 'node:assert/strict';
import { oldestPayrollDebt } from '../lib/payroll-oldest-debt';
import { currentPayrollSettlement } from '../lib/payroll-current-export';
import type { PayrollLedgerRead } from '../lib/payroll-one-c-ledger';
import type { PayrollCashRead } from '../lib/payroll-one-c-payments';
const ref='person';
function fixture(amount=80000, advancePeriod:string|null=null) {
 const base={employeeRef:ref,organizationRef:'org'};
 const ledger:PayrollLedgerRead={dateFrom:'2026-09-01',dateTo:'2026-10-18',checkedAt:'now',employees:[],movementCount:3,allocationEvidence:{
 opening:[{...base,signedMinor:-8680000}],movements:[
 {...base,key:'aug',date:'2026-09-01',sign:-1,amountMinor:10000000,kind:'asset_liability_movement',comment:'Проценты за авг\n'},
 {...base,key:'cash',date:'2026-09-02',sign:1,amountMinor:amount*100,kind:'cash_expense',comment:''},
 {...base,key:'sep',date:'2026-10-01',sign:-1,amountMinor:10150000,kind:'asset_liability_movement',comment:'Проценты за сент\n'},
 ]}};
 const cash:PayrollCashRead={dateFrom:ledger.dateFrom,dateTo:ledger.dateTo,checkedAt:'now',documents:[{key:'cash',employeeRef:ref,employeeName:'Кештова Бэла',documentNumber:'1',documentDate:'2026-09-02',amount,comment:advancePeriod?'аванс за 2026.09':'',advancePeriod,identityConfirmed:true}]};
 return {ledger,cash};
}
test('approved oldest-debt policy separates September and accumulated debt in export',()=>{
 const {ledger,cash}=fixture();
 const result=oldestPayrollDebt('Кештова Бэла',ref,'2026-09',ledger,cash,20830000)!;
 assert.equal(result.remaining,101500);assert.equal(result.olderDebt,106800);assert.equal(result.paid,0);
 assert.equal(currentPayrollSettlement('Кештова Бэла',{periodPaid:result.paid,advances:0,unassigned:0,balance:{remainingMinor:20830000,creditMinor:0},monthly:result}).remaining,101500);
});
test('explicit advance wins over oldest debt',()=>{
 const {ledger,cash}=fixture(80000,'2026-09');
 const result=oldestPayrollDebt('Кештова Бэла',ref,'2026-09',ledger,cash,20830000)!;
 assert.equal(result.remaining,21500);assert.equal(result.paid,80000);assert.equal(result.advances,80000);assert.equal(result.olderDebt,186800);
});
test('ambiguous source, mismatched balance, other employee and incomplete cash fail closed',()=>{
 const {ledger,cash}=fixture();
 assert.equal(oldestPayrollDebt('Другая',ref,'2026-09',ledger,cash,20830000),null);
 assert.equal(oldestPayrollDebt('Кештова Бэла',ref,'2026-09',ledger,cash,1),null);
 assert.equal(oldestPayrollDebt('Кештова Бэла',ref,'2026-09',ledger,{...cash,documents:[]},20830000),null);
 ledger.allocationEvidence!.movements[2].comment='Проценты';
 assert.equal(oldestPayrollDebt('Кештова Бэла',ref,'2026-09',ledger,cash,20830000),null);
});
test('one later issuance can pay older debt and part of September once',()=>{
 const {ledger,cash}=fixture(200000);
 ledger.allocationEvidence!.movements[1].date='2026-10-16';cash.documents[0].documentDate='2026-10-16';
 const result=oldestPayrollDebt('Кештова Бэла',ref,'2026-09',ledger,cash,8830000)!;
 assert.equal(result.remaining,88300);assert.equal(result.paid,13200);assert.equal(result.olderDebt,0);assert.equal(result.currentDocuments[0].amount,13200);
});

test('October closes with a different register line number and a separate November payment', () => {
  const person = { employeeRef: ref, organizationRef: 'org' };
  const receipts = [
    ['sept', '2026-10-19', 208300],
    ['nov-first', '2026-11-01', 39500],
    ['nov-rest', '2026-11-04', 60500],
    ['dec-first', '2026-12-01', 50000],
  ] as const;
  const movements: NonNullable<PayrollLedgerRead['allocationEvidence']>['movements'] = [
    { ...person, key: 'post-sept:1', date: '2026-10-01', sign: -1, amountMinor: 10150000,
      kind: 'asset_liability_movement', comment: 'Проценты за сент' },
    { ...person, key: 'post-oct:1', date: '2026-11-01', sign: -1, amountMinor: 10000000,
      kind: 'asset_liability_movement', comment: 'Проценты за окт' },
    ...receipts.map(([key, date, amount]) => ({ ...person, key: key + ':2', date, sign: 1,
      amountMinor: amount * 100, kind: 'cash_expense', comment: '' })),
  ];
  const ledger: PayrollLedgerRead = { dateFrom: '2026-10-01', dateTo: '2026-12-04', checkedAt: 'now',
    employees: [], movementCount: movements.length, allocationEvidence: {
      opening: [{ ...person, signedMinor: -10680000 }], movements,
    } };
  const cash: PayrollCashRead = { dateFrom: ledger.dateFrom, dateTo: ledger.dateTo, checkedAt: 'now',
    documents: receipts.map(([key, documentDate, amount]) => ({ ...person, key: key + ':4',
      employeeName: 'Кештова Бэла', documentNumber: key, documentDate, amount,
      advancePeriod: null, comment: '', identityConfirmed: true })),
  };
  const result = oldestPayrollDebt('Кештова Бэла', ref, '2026-10', ledger, cash, 0, 5000000);
  assert.equal(result?.paid, 100000);
  assert.equal(result?.remaining, 0);
  assert.deepEqual(result?.currentDocuments.map(row => row.key), ['nov-first:4', 'nov-rest:4']);
  assert.equal(oldestPayrollDebt('Кештова Бэла', ref, '2026-10', ledger,
    { ...cash, documents: [...cash.documents, { ...cash.documents[1], key: 'nov-first:7' }] }, 0, 5000000), null);
});

test('a blank final November accrual accounts for the earlier half exactly once', () => {
  const person = { employeeRef: ref, organizationRef: 'org' };
  const receipt = (key: string, documentDate: string) => ({
    key: key + ':4', documentNumber: key, documentDate, amount: 50000, employeeRef: ref,
    employeeName: 'Кештова Бэла', advancePeriod: null, identityConfirmed: true, comment: '',
  });
  const documents = [receipt('first', '2026-12-01'), receipt('second', '2026-12-16')];
  const cash: PayrollCashRead = { dateFrom: '2026-11-01', dateTo: '2026-12-17', checkedAt: 'now', documents };
  const movements: NonNullable<PayrollLedgerRead['allocationEvidence']>['movements'] = [
    { ...person, key: 'accrual:1', date: '2026-12-16', sign: -1,
      amountMinor: 10000000, kind: 'asset_liability_movement', comment: '' },
    ...documents.map(d => ({ ...person, key: d.documentNumber + ':2', date: d.documentDate,
      sign: 1, amountMinor: 5000000, kind: 'cash_expense', comment: '' })),
  ];
  const ledger: PayrollLedgerRead = { dateFrom: cash.dateFrom, dateTo: cash.dateTo, checkedAt: 'now',
    employees: [], movementCount: movements.length, allocationEvidence: { opening: [], movements } };
  const result = oldestPayrollDebt('Кештова Бэла', ref, '2026-11', ledger, cash, 0, 0, 10000000);
  assert.equal(result?.accrued, 100000);
  assert.equal(result?.paid, 100000);
  assert.equal(result?.remaining, 0);
  assert.deepEqual(result?.currentMovementKeys, ['accrual:1']);
  assert.equal(oldestPayrollDebt('Кештова Бэла', ref, '2026-11', ledger, cash, 0, 0, 9999999), null);
  assert.equal(oldestPayrollDebt('Кештова Бэла', ref, '2026-11', {
    ...ledger, allocationEvidence: { opening: [], movements: movements.slice(1) },
  }, cash, 0, 10000000, 10000000), null);
});
