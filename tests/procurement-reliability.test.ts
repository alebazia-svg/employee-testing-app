import test from 'node:test';
import assert from 'node:assert/strict';
import { fetchSupplierCurrencyPaymentSnapshot } from '../lib/procurement-currency-payment-source';
import { expenseRequestMoscowCalendarDate } from '../lib/expense-request-source';
import { readPaymentDraft } from '../lib/procurement-payment-draft';
import { sourceIncidentTransition } from '../lib/procurement-source-incident';
import { needsAdminAttention } from '../lib/admin-inbox-attention-policy';
import { adminInboxEventMeta, adminInboxSourceState } from '../lib/admin-operations-view';

test('growing order history passes 100 detail reads without skipping proof; failures stay incomplete',async t=>{
  const env={...process.env};t.after(()=>{process.env=env;});delete process.env.DATABASE_URL;
  process.env['1C_BASE_URL']='https://fixture.invalid';process.env['1C_API_USER']='test';process.env['1C_API_PASSWORD']='test';
  const now=new Date(),date=new Date(now.getTime()-40*86400000).toISOString();
  const plans=Array.from({length:60},(_,i)=>({orderRefs:[`11111111-1111-4111-8111-${String(i).padStart(12,'0')}`],supplierPartner:'Supplier'}));
  let details=0,active=0,maximum=0,fail=false,incomplete=false;
  t.mock.method(globalThis,'fetch',async(input:any,options:any)=>{
    assert.ok(!options.method||options.method==='GET');const u=new URL(String(input)),mode=u.searchParams.get('detail');
    if(u.pathname.endsWith('supplier-currency-payment-diagnostics'))return Response.json({ok:true,complete:!incomplete,rows:[{ref:'payment',number:'1',date,posted:true,deleted:false,document_amount:100,document_currency:'RUB',supplier_partner:'Supplier'}]});
    if(u.pathname.endsWith('currency-exchange-diagnostics'))return Response.json({ok:true,cash_expense_orders:[]});
    if(u.pathname.endsWith('currency-cash-costing-plan'))return Response.json({ok:true,events:[]});
    assert.equal(mode,'document-evidence');details++;active++;maximum=Math.max(maximum,active);
    await new Promise(resolve=>setTimeout(resolve,1));active--;
    if(fail&&details>=101)throw Error('SOURCE_OFFLINE');
    const day=u.searchParams.get('date_to')!;
    return Response.json({ok:true,complete:true,truncated:false,write_operations:false,contract_version:'supplier-document-evidence-v1',
      as_of:day===expenseRequestMoscowCalendarDate(now)?new Date().toISOString():`${day}T12:00:00+03:00`,
      order:[{order_ref:u.searchParams.get('order_ref'),supplier_name:'Supplier',posted:true,deleted:false}],receipts:[],due_date_movements:[]});
  });
  const input={from:new Date(now.getTime()-90*86400000),to:now,plans};
  const result=await fetchSupplierCurrencyPaymentSnapshot(input);
  assert.equal(result.complete,true);assert.equal(details,120);assert.ok(maximum<=4);assert.equal(result.payments[0].settlementOrderRef,undefined,'no proof must never turn into a match');
  details=0;fail=true;await assert.rejects(fetchSupplierCurrencyPaymentSnapshot(input),/SOURCE_OFFLINE/);
  details=0;fail=false;incomplete=true;assert.equal((await fetchSupplierCurrencyPaymentSnapshot(input)).complete,false);
});

test('draft parsing preserves retry identity but refuses corrupt records',()=>{
  const saved={version:1,key:'request-key-00000001',refs:['advance:Luxo'],date:'2026-12-12',draft:{plannedAmount:'100',paymentMethod:'CASH',foreignAmount:'',exchangeRate:'',fundingSource:'',condition:'Demo'}};
  assert.deepEqual(readPaymentDraft(JSON.stringify(saved)),saved);
  for(const value of [null,'{',JSON.stringify({...saved,key:'bad'}),JSON.stringify({...saved,refs:[1]}),JSON.stringify({...saved,draft:{}})])assert.equal(readPaymentDraft(value),null);
});

test('a blocking procurement incident remains owner attention after read and closes on recovery',()=>{
  const now=new Date('2026-12-07T10:00:00Z');
  assert.equal(sourceIncidentTransition(null,false,now),'down');
  const down={checkedAt:now.toISOString(),lastSuccessAt:'',unavailable:true,code:'SOURCE_OFFLINE'};
  assert.equal(sourceIncidentTransition(down,false,new Date(now.getTime()+1000)),null);
  assert.equal(sourceIncidentTransition(down,true,new Date(now.getTime()+2000)),'recovered');
  assert.equal(sourceIncidentTransition({...down,unavailable:false},false,new Date(now.getTime()-1000)),null,'older failed reads cannot reopen a recovered incident');
  const event={type:'procurement.source_unavailable',sourceType:'procurement_source',sourceId:'requests',occurredAt:now.toISOString()};
  const active=adminInboxSourceState({sourceType:event.sourceType,eventType:event.type,current:true});
  assert.equal(needsAdminAttention({id:'incident',readAt:now.toISOString(),event,meta:adminInboxEventMeta(event.type),sourceState:active}),true);
  assert.equal(needsAdminAttention({id:'incident',readAt:null,event,meta:adminInboxEventMeta(event.type),sourceState:adminInboxSourceState({...event,current:false})}),false);
});

test('both calendars reuse one read; changing actual coverage or age disables the saved result', async t => {
  const {mkdtemp}=await import('node:fs/promises');
  const {tmpdir}=await import('node:os');
  const {join}=await import('node:path');
  const {readSharedPaymentDisplay,readSharedPaymentDisplayState,refreshSharedPaymentDisplay,COMPLETE_PAYMENT_REFRESH_MS}=await import('../lib/procurement-shared-payment-display');
  const {fullPaymentRefreshDue}=await import('../lib/procurement-readiness-probe');
  const env={...process.env};t.after(()=>{process.env=env;});delete process.env.DATABASE_URL;
  process.env.PROCUREMENT_PLANNING_CACHE_DIR=await mkdtemp(join(tmpdir(),'shared-procurement-'));
  process.env['1C_BASE_URL']='http://fixture.invalid';process.env['1C_API_USER']='test';process.env['1C_API_PASSWORD']='test';
  const now=new Date();
  let requests=0, fail=false;
  t.mock.method(globalThis,'fetch',async(input:any)=>{
    requests++;
    const path=new URL(String(input)).pathname;
    if(path.endsWith('expense-requests'))return Response.json({ok:true,rows:[],completeness:{complete:!fail}});
    if(path.endsWith('supplier-currency-payment-diagnostics'))return Response.json({ok:true,rows:[]});
    if(path.endsWith('currency-exchange-diagnostics'))return Response.json({ok:true,cash_expense_orders:[]});
    if(path.endsWith('currency-cash-costing-plan'))return Response.json({ok:true,events:[]});
    throw Error('Unexpected request');
  });
  assert.equal(await readSharedPaymentDisplay([],now),null);
  await refreshSharedPaymentDisplay([],now);
  const calls=requests;
  const waiting={id:'pending',status:'PENDING_SOURCE_VERIFICATION',createdAt:now,updatedAt:now,orderRefs:['new'],supplierPartner:'Luxo'};
  const [admin,buyer]=await Promise.all([readSharedPaymentDisplay([],now),readSharedPaymentDisplay([waiting],now)]);
  assert.ok(admin);assert.equal(admin.checkedAt,buyer?.checkedAt);assert.equal(requests,calls);
  const approvedPlans = [{...waiting,status:'APPROVED'}];
  assert.deepEqual(await readSharedPaymentDisplayState(approvedPlans,now),{snapshot:null,coveragePending:true});
  assert.equal(await readSharedPaymentDisplay(approvedPlans,now),null);
  assert.deepEqual(await readSharedPaymentDisplayState(approvedPlans,new Date(now.getTime()+21*60_000)),
    {snapshot:null,coveragePending:false},'expired source evidence is still unavailable');
  assert.equal(await readSharedPaymentDisplay([],new Date(now.getTime()+21*60_000)),null);
  fail=true;
  await assert.rejects(refreshSharedPaymentDisplay([],new Date(now.getTime()+1000)),/PAYMENT_DISPLAY_INCOMPLETE/);
  assert.equal((await readSharedPaymentDisplay([],now))?.checkedAt,admin.checkedAt);
  assert.equal(fullPaymentRefreshDue(now.getTime(),now.getTime()+3*60_000),false);
  assert.equal(fullPaymentRefreshDue(now.getTime(),now.getTime()+COMPLETE_PAYMENT_REFRESH_MS),true);

  fail=false;
  const cargo={id:'cargo',status:'SUBMITTED',createdAt:now,updatedAt:now,plannedDate:now,plannedAmount:128148,orderRefs:[],supplierPartner:'Карго Юра',paymentPurpose:'DELIVERY',manager:{name:'Buyer'}};
  await refreshSharedPaymentDisplay([cargo] as unknown as Parameters<typeof refreshSharedPaymentDisplay>[0],new Date(now.getTime()+2000));
  const checkedAt=(await readSharedPaymentDisplay([cargo],now))?.checkedAt;
  assert.ok(checkedAt);
  const approved={...cargo,status:'APPROVED',updatedAt:new Date(now.getTime()+3000)};
  const callsAfterRefresh=requests;
  assert.equal((await readSharedPaymentDisplay([approved],now))?.checkedAt,checkedAt,'approval does not invalidate source rows');
  assert.equal((await readSharedPaymentDisplay([approved,{...approved,id:'another-cargo'}],now))?.checkedAt,checkedAt,'another request for an already covered carrier is covered');
  assert.equal(await readSharedPaymentDisplay([{...approved,supplierPartner:'Different carrier'}],now),null);
  assert.equal(await readSharedPaymentDisplay([{...approved,orderRefs:['new-reference']}],now),null);
  assert.equal(requests,callsAfterRefresh,'display continuity makes no new 1C reads');
});
