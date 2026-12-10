import test from 'node:test';
import assert from 'node:assert/strict';
import {annotateLateAcquiringDocuments,checkCrossDayClaims} from '../lib/terminal-fiscal-cross-day';
import type {FiscalTransactionRow} from '../lib/terminal-fiscal-transaction-report';
function row(bank:string,status:'matched'|'covered',id='844'):FiscalTransactionRow{
  const at='2026-11-21T07:40:00Z',cell={at,amountKopecks:50000,label:'',key:id};
  return {key:bank,at,manager:'Кассир',bank:[{...cell,key:bank}],oneC:[cell],ofd:[{...cell,key:'KKT|FN|'+id+'|FP'}],complete:{bank:true,oneC:true,ofd:true},message:'',status,chain:status==='covered'};
}
test('both reports retain both sources and managers when a later day covers an already claimed receipt',async()=>{
  for(const late of [true,false]){
    const a=row('RRN1','matched'),b=row('RRN2','covered'),normal=row('RRN3','matched','842');
    const current=late?a:b,peer=late?b:a,day=late?'2026-11-20':'2026-11-21',other=late?'2026-11-21':'2026-11-20';
    const rows=[current,normal],before=structuredClone(rows);
    const disputed=await checkCrossDayClaims(day,rows,async d=>({complete:true,transactions:d===other?[peer]:[]}));
    assert.deepEqual([...disputed],[current.key]);
    assert.equal(current.status,'review');
    assert.deepEqual(rows[1],before[1]);
    assert.deepEqual({...current,status:before[0].status,message:before[0].message},before[0]);
  }
});
test('coverage stays valid when amounts coincide but receipt keys differ',async()=>{
  const current=row('RRN2','covered');
  await checkCrossDayClaims('2026-11-21',[current],async()=>({complete:true,transactions:[row('RRN1','matched','833')]}));
  assert.equal(current.status,'covered');
});

test('only the earlier individually matched payment keeps a receipt issued between the payments',async()=>{
  const earlier=row('terminal|earlier','matched'), later=row('terminal|later','covered');
  earlier.bank[0].at='2026-11-20T15:41:48Z';
  later.bank[0].at='2026-11-21T13:22:40Z';
  const peer=(day:string, candidate:FiscalTransactionRow)=>(date:string)=>Promise.resolve({complete:true,transactions:day===date?[candidate]:[]});
  assert.equal((await checkCrossDayClaims('2026-11-20',[earlier],peer('2026-11-21',later))).size,0);
  assert.deepEqual([...await checkCrossDayClaims('2026-11-21',[later],peer('2026-11-20',earlier))],[later.key]);
  assert.equal(earlier.status,'matched');
  assert.equal(later.status,'review');
});

test('a competing individual match, different terminal or incomplete peer keeps the earlier payment under review',async()=>{
  for (const scenario of ['two matched','different terminal','incomplete peer','receipt after both','different 1C document']) {
    const earlier=row('terminal|earlier','matched');
    const later=row(scenario==='different terminal'?'other|later':'terminal|later',scenario==='two matched'?'matched':'covered');
    earlier.bank[0].at='2026-11-20T15:41:48Z';
    later.bank[0].at=scenario==='receipt after both'?'2026-11-21T07:20:00Z':'2026-11-21T13:22:40Z';
    if (scenario==='different 1C document') later.oneC[0].key='another document';
    await checkCrossDayClaims('2026-11-20',[earlier],async date=>({
      complete:date!=='2026-11-21'||scenario!=='incomplete peer',
      transactions:date==='2026-11-21'?[later]:[],
    }));
    assert.equal(earlier.status,'review',scenario);
  }
});

test('a later acquiring document points to its earlier payment while the original receipt review stays open', () => {
  const documentAt = '2026-12-09T12:45:20Z';
  const ref = 'acquiring-operation:Эквайринговая операция 00OF-000099 от 09.12.2026 15:45:20';
  const later = {...row('document','matched'), at: documentAt, bank: [], ofd: [], status: 'review' as const,
    message: 'Нет фискального чека', oneC: [{key:ref,at:documentAt,amountKopecks:150000,label:'Эквайринг 00OF-000099'}]};
  const earlier = {...structuredClone(later), bank: [{key:'terminal|000725',label:'Оплата',at:'2026-12-08T14:58:44Z',amountKopecks:150000}]};
  const claim = {oneCSourceRef:ref,bankOperationAt:new Date(earlier.bank[0].at),
    status:'needs_review',reasonCode:'OFD_RECEIPT_NOT_FOUND',candidateCount:1,tbankComplete:true,oneCComplete:true,ofdComplete:true};
  const received = structuredClone(later);
  annotateLateAcquiringDocuments('2026-12-09',[received,earlier],[claim]);
  assert.equal((received as FiscalTransactionRow).originalPaymentDay,'2026-12-08');
  assert.equal(received.message,'Связано с оплатой другого дня');
  assert.equal(received.status,'review');
  assert.equal(earlier.message,'Нет фискального чека');

  for (const claims of [[{...claim,ofdComplete:false}], [{...claim,candidateCount:2}],
    [claim,{...claim,bankOperationAt:new Date('2026-12-09T11:00:00Z')}], [{...claim,reasonCode:'OFD_ITEMS_MISMATCH'}]]) {
    const ambiguous = structuredClone(later);
    annotateLateAcquiringDocuments('2026-12-09',[ambiguous],claims);
    assert.deepEqual(ambiguous,later);
  }
});

test('settled coverage ignores the separate 1500 but protects competing older payments and receipts', async () => {
  const day = '2026-12-09';
  const previous = '2026-12-08';
  const at = '2026-12-09T12:36:00Z';
  const cell = {at, amountKopecks: 200000, label: '', key: 'unused'};
  const createGroup = (terminal = '11085322'): FiscalTransactionRow => ({
    ...row(terminal + '|group', 'covered'), settledAmountCoverage: true,
    bank: [{...cell, key: terminal + '|000733'}, {...cell, key: terminal + '|000734'}],
    oneC: [{...cell, key: terminal + '|KKM'}, {...cell, key: terminal + '|acquiring'}],
    ofd: [{...cell, key: terminal + '|FN|3557'}, {...cell, key: terminal + '|FN|3558'}],
  });
  const older = (amountKopecks: number, terminal = '11085322'): FiscalTransactionRow => ({
    ...row(terminal + '|older', 'matched'), status: 'review', at: '2026-12-08T14:58:44Z',
    oneC: [], ofd: [],
    bank: [{...cell, key: terminal + '|older', amountKopecks, at: '2026-12-08T14:58:44Z'}],
  });
  const run = async (rows: FiscalTransactionRow[], prior: FiscalTransactionRow[], options?: {
    completeByTerminal?: Map<string, boolean>; settledBankKeys?: Set<string>;
  }) => checkCrossDayClaims(day, rows, async other => ({
    transactions: other === previous ? prior : [],
    complete: !options?.completeByTerminal,
    ...options,
  }));

  const unrelated = createGroup();
  assert.equal((await run([unrelated], [older(150000)])).size, 0);
  assert.equal(unrelated.status, 'covered');

  for (const contender of [older(200000), older(400000), {...older(150000), oneC: unrelated.oneC.slice(0, 1)}]) {
    const contested = createGroup();
    const separate = createGroup('10693079');
    assert.deepEqual([...await run([contested, separate], [contender])], contested.bank.map(bank => bank.key));
    assert.equal(contested.status, 'review');
    assert.equal(separate.status, 'covered');
  }

  const settledEarlier = older(200000);
  assert.equal((await run([createGroup()], [settledEarlier], {settledBankKeys: new Set([settledEarlier.bank[0].key])})).size, 0);
  const known = createGroup();
  const unavailable = createGroup('10693079');
  assert.deepEqual([...await run([known, unavailable], [], {
    completeByTerminal: new Map([['11085322', true], ['10693079', false]]),
  })], unavailable.bank.map(bank => bank.key));
});
