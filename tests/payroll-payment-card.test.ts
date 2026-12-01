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
