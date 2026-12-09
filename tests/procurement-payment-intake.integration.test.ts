import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { dirname, resolve } from 'node:path';
import { createRequire } from 'node:module';
import { build } from 'esbuild';
import { PrismaClient } from '@prisma/client';
import { INTAKE_WAITING, INTAKE_RETURNED, pendingVerification } from '../lib/procurement-pending-verification';

const url='postgresql://postgres:isolated-demo-only@127.0.0.1:55807/procurement_reliability';
test('real PostgreSQL reception, retries, permissions and fresh approval boundary', {skip:process.env.DATABASE_URL!==url}, async t=>{
  const db=new PrismaClient();
  const suffix=Date.now();
  const admin=await db.user.create({data:{name:'Demo Owner',login:`owner-${suffix}`,passwordHash:'not-login',role:'ADMIN'}});
  const buyer=await db.user.create({data:{name:'Demo Buyer',login:`buyer-${suffix}`,passwordHash:'not-login',role:'EMPLOYEE',portalArea:'PROCUREMENT',oneCManagerName:'Buyer in 1C'}});
  const other=await db.user.create({data:{name:'Other Buyer',login:`other-${suffix}`,passwordHash:'not-login',role:'EMPLOYEE',portalArea:'PROCUREMENT'}});
  const ref='11111111-1111-4111-8111-111111111111';
  const state:any=(globalThis as any).intakeTest={db,actor:buyer,online:false,cached:true,paid:false,race:false,
    context:{initialOrders:[{ref,number:'TEST-1',date:new Date().toISOString(),manager:'Buyer in 1C',supplierPartner:'Luxo',supplierCounterparty:'Demo Company',planningState:'needs_review',orderPaymentGap:100}],supplierBalances:{Luxo:{debt:100,advance:0,closingBalance:-100,reviewRequired:false}},supplierDebtTotal:100,checkedAt:'2026-12-06T09:00:00Z'}};
  const mocks:Record<string,string>={
    auth:'export const getCurrentUser=async()=>globalThis.intakeTest.actor;',
    'admin-api-auth':"export const requireAdminApi=async()=>globalThis.intakeTest.actor?.role==='ADMIN'?{ok:true,user:globalThis.intakeTest.actor}:{ok:false,response:Response.json({error:'forbidden'},{status:403})};",
    prisma:'export const prisma=globalThis.intakeTest.db;',
    'procurement-shared-payment-display':`export const COMPLETE_PAYMENT_REFRESH_MS=900000;export async function refreshSharedPaymentDisplay(plans,started,signal) {
      const state=globalThis.intakeTest;
      if (!state.holdBackground) {state.backgroundCompleted=true;return;}
      state.backgroundStarted();await new Promise(resolve=>signal.addEventListener('abort',resolve,{once:true}));
      await new Promise(resolve=>setTimeout(resolve,30));state.backgroundDrained=true;signal.throwIfAborted();
    }`,
    'procurement-buyer-display-cache':`export const readBuyerDisplay=async()=>null;
      export const writeBuyerDisplay=async()=>{globalThis.intakeTest.backgroundIntervals=(globalThis.intakeTest.backgroundIntervals||0)+1;};`,

    'procurement-request-context':`export const refreshRequestContexts=async()=>[];export const savedRequestContext=async manager=>globalThis.intakeTest.cached&&manager.id===${buyer.id}?structuredClone(globalThis.intakeTest.context):null;export const freshRequestContext=async manager=>{globalThis.intakeTest.sourceReads=(globalThis.intakeTest.sourceReads||0)+1;if(!globalThis.intakeTest.online||globalThis.intakeTest.basisOffline)throw Error('SOURCE_OFFLINE');return manager.id===${buyer.id}?structuredClone(globalThis.intakeTest.context):{initialOrders:[],supplierBalances:{},checkedAt:new Date().toISOString()}};`,
    'procurement-plan-revision-server':`export const proposeApprovedRevision=()=>{throw Error("unexpected revision")};export const freshEvidence=async()=>{const s=globalThis.intakeTest;if(!s.online)throw Error('SOURCE_OFFLINE');const plans=await s.db.supplierPaymentPlan.findMany();if(s.race){s.race=false;await s.db.supplierPaymentPlan.update({where:{id:s.raceId},data:{condition:'changed',updatedAt:new Date(Date.now()+1000)}});}return Object.assign(new Map(plans.map(p=>[p.id,{state:(s.paid||s.paidPlanId===p.id)?'PAID_BY_ONE_C':s.partial?'PARTIALLY_ISSUED':'NO_EVIDENCE',issuedAmount:0,paidAmount:0,paidForeignAmount:0,remainingAmount:Number(p.plannedAmount),remainingForeignAmount:null,cashOrders:[],currencyPayments:[],actualExchangeRate:null}])),{versions:new Map(plans.map(p=>[p.id,p.updatedAt.toISOString()]))});};`,
    'procurement-planning-submit':"export const planningSubmissionError=async()=>globalThis.intakeTest.online?null:'Нет свежих данных';",
    'procurement-usdt-funding-server':'export const readFundingBalance=async()=>null;export const assertFundingBalance=async()=>{};',
  };
  async function load(entry:string, legacy=false){
    const output=await build({...(legacy ? {stdin:{contents:execFileSync('git',['show','fed25a59:'+entry],{encoding:'utf8'}),resolveDir:resolve(dirname(entry)),loader:'ts' as const}} : {entryPoints:[entry]}),bundle:true,write:false,platform:'node',format:'cjs',packages:'external',plugins:[{name:'read-adapters',setup(b){b.onResolve({filter:/^(?:@\/lib\/|\.\/)/},a=>{const name=a.path.split('/').at(-1)!;return mocks[name]?{path:name,namespace:'adapter'}:null;});b.onLoad({filter:/.*/,namespace:'adapter'},a=>({contents:mocks[a.path],loader:'js'}));}}]});
    const mod={exports:{} as any};new Function('require','module','exports',output.outputFiles[0].text)(createRequire(import.meta.url),mod,mod.exports);return mod.exports;
  }
  const intake=await load('app/api/procurement/payment-intake/route.ts');
  const approval=await load('app/api/admin/procurement/payment-plans/[id]/route.ts');
  const commands=await load('lib/procurement-approval-commands.ts');
  const slot=await load('lib/procurement-source-slot.ts');
  const readiness=await load('lib/procurement-readiness-probe.ts');

  const oldApproval=await load('app/api/admin/procurement/payment-plans/[id]/route.ts',true);
  const oldEdit=await load('app/api/procurement/payment-plans/[id]/route.ts',true);
  const edit=await load('app/api/procurement/payment-plans/[id]/route.ts');
  const body=(date:string,extra:any={})=>({plannedDate:date,rows:[{basis:'ADVANCE',paymentPurpose:'SUPPLIER_ADVANCE',supplierPartner:'Luxo',plannedAmount:250,paymentMethod:'CASH',...extra}]});
  const send=(payload:any,key='request-key-00000001')=>intake.POST(new Request('http://localhost/api/procurement/payment-intake',{method:'POST',headers:{'Idempotency-Key':key},body:JSON.stringify(payload)}));
  const decide=async(id:string,route=approval,action='APPROVE')=>{const p=await db.supplierPaymentPlan.findUniqueOrThrow({where:{id}});return route.PATCH(new Request('http://localhost/test',{method:'PATCH',body:JSON.stringify({action,reason:'Проверьте основание',version:p.updatedAt.toISOString()})}),{params:Promise.resolve({id})});};
  try{
    let response=await send(body('2026-12-12'));assert.equal(response.status,201,JSON.stringify(await response.clone().json()));
    assert.equal(state.sourceReads,undefined,'saving does not call 1C');
    const first=(await response.json()).plans[0];assert.equal(first.status,'SUBMITTED');assert.ok(pendingVerification(first.oneCCashEvidence));
    assert.equal(await db.supplierPaymentPlanEvent.count({where:{planId:first.id,actorUserId:buyer.id,action:'RECEIVED_PENDING_VERIFICATION'}}),1);
    assert.ok(await db.adminInboxReceipt.findFirst({where:{userId:admin.id,event:{sourceId:first.id}}}));
    state.cached=false;
    response=await send(body('2026-12-12'));assert.equal(response.status,200,'lost response can be replayed even with no source/cache');assert.equal((await response.json()).plans[0].id,first.id);
    state.cached=true;
    assert.equal((await send(body('2026-12-12',{plannedAmount:251}))).status,409,'same key cannot change amount');
    assert.equal((await send(body('2026-12-12'),'request-key-00000002')).status,409,'new key does not bypass overlap');
    const races=await Promise.all([send(body('2026-12-13'),'request-key-00000003'),send(body('2026-12-13'),'request-key-00000003')]);
    assert.deepEqual(races.map(r=>r.status).sort(),[200,201]);
    assert.equal((await send(body('2026-12-14',{supplierPartner:'Foreign'}),'request-key-00000004')).status,409);
    assert.equal((await send({...body('2026-12-14'),managerUserId:buyer.id},'request-key-00000005')).status,403);
    state.actor=admin;
    assert.equal((await decide(first.id)).status,503,'no approval without fresh sources');
    assert.equal((await db.supplierPaymentPlan.findUniqueOrThrow({where:{id:first.id}})).status,INTAKE_WAITING);
    state.online=true;
    assert.equal((await decide(first.id,oldApproval)).status,409,'installed 1.25.69 cannot approve an unchecked row, even when 1C is online');
    state.actor=buyer;
    const legacyEdit=async()=>oldEdit.PATCH(new Request('http://localhost/test',{method:'PATCH',body:JSON.stringify({plannedAmount:999})}),{params:Promise.resolve({id:first.id})});
    assert.equal((await legacyEdit()).status,409,'old buyer endpoint cannot promote a waiting row');
    state.actor=admin;
    state.paid=true;
    assert.equal((await decide(first.id)).status,409,'actual payment still prevents approval');state.paid=false;
    state.partial=true;
    assert.equal((await decide(first.id)).status,409,'a partial payment cannot make an unverified intake actionable');
    state.partial=false;
    response=await decide(first.id);assert.equal(response.status,200,JSON.stringify(await response.clone().json()));
    const approved=await db.supplierPaymentPlan.findUniqueOrThrow({where:{id:first.id}});assert.equal(approved.status,'APPROVED');assert.equal(pendingVerification(approved.oneCCashEvidence),null);
    assert.equal((approved.oneCCashEvidence as any).receivedRequest.key,'request-key-00000001','receipt survives approval');
    assert.equal((await send({...body('2026-12-14'),managerUserId:other.id},'request-key-00000006')).status,409);
    response=await send({...body('2026-12-15'),managerUserId:buyer.id},'request-key-00000007');assert.equal(response.status,201);
    const byAdmin=(await response.json()).plans[0];assert.equal(await db.supplierPaymentPlanEvent.count({where:{planId:byAdmin.id,actorUserId:admin.id}}),1);
    state.raceId=byAdmin.id;state.race=true;assert.equal((await decide(byAdmin.id)).status,409,'concurrent business edit invalidates approval');
    assert.equal((await decide(byAdmin.id,approval,'RETURN')).status,200);
    assert.equal((await db.supplierPaymentPlan.findUniqueOrThrow({where:{id:byAdmin.id}})).status,INTAKE_RETURNED);
    assert.equal((await decide(byAdmin.id,oldApproval)).status,409,'returned row stays inaccessible to old approval');
    state.actor=buyer;
    assert.equal((await oldEdit.PATCH(new Request('http://localhost/test',{method:'PATCH',body:'{}'}),{params:Promise.resolve({id:byAdmin.id})})).status,409,'old buyer cannot resubmit a returned unverified row');
    const current=await db.supplierPaymentPlan.findUniqueOrThrow({where:{id:byAdmin.id}});
    const editRequest=new Request('http://localhost/test',{method:'PATCH',body:JSON.stringify({
      version:current.updatedAt.toISOString(),basis:'ADVANCE',paymentPurpose:'SUPPLIER_ADVANCE',
      supplierPartner:'Luxo',plannedDate:'2026-12-15',plannedAmount:300,paymentMethod:'CASH',orderRefs:[],
    })});
    response=await edit.PATCH(editRequest,{params:Promise.resolve({id:byAdmin.id})});
    assert.equal(response.status,200,JSON.stringify(await response.clone().json()));
    const revised=await db.supplierPaymentPlan.findUniqueOrThrow({where:{id:byAdmin.id}});
    assert.equal(revised.status,INTAKE_WAITING,'resubmission retains rollback protection');
    assert.equal(Number(revised.plannedAmount),300);
    assert.ok(pendingVerification(revised.oneCCashEvidence));
    state.actor=admin;
    assert.equal((await decide(byAdmin.id,oldApproval)).status,409);
    state.actor=buyer;state.online=false;
    assert.equal((await send({supplierPartner:'forged',supplierCounterparty:'forged',orderRefs:[ref],orderNumbers:['forged'],plannedDate:'2026-12-16',plannedAmount:50,paymentMethod:'BANK'},'request-key-00000008')).status,201);
    const order=await db.supplierPaymentPlan.findFirstOrThrow({where:{managerUserId:buyer.id,paymentMethod:'BANK'}});assert.deepEqual(order.orderNumbers,['TEST-1']);assert.equal(order.supplierPartner,'Luxo');
    state.actor=admin;
    const queuedPlan=await db.supplierPaymentPlan.findUniqueOrThrow({where:{id:revised.id}});
    const sourceReadsAtQueue=state.sourceReads;
    state.holdBackground=true;
    const backgroundStarted=new Promise<void>(resolve=>{state.backgroundStarted=resolve;});
    const background=readiness.probeProcurementRequests();
    await backgroundStarted;

    const concurrent=await Promise.all([
      commands.enqueueProcurementApproval(revised.id,admin.id,queuedPlan.updatedAt.toISOString()),
      commands.enqueueProcurementApproval(revised.id,admin.id,queuedPlan.updatedAt.toISOString()),
    ]);
    assert.equal(concurrent[0].id,concurrent[1].id,'same version has one durable command');
    assert.equal(state.sourceReads,sourceReadsAtQueue,'reception never calls 1C');
    assert.equal((await db.supplierPaymentPlan.findUniqueOrThrow({where:{id:revised.id}})).status,INTAKE_WAITING);
    await commands.runProcurementApprovals();
    assert.equal(state.sourceReads,sourceReadsAtQueue,'approval waits for the current batch to finish');
    await background;
    assert.equal(state.backgroundDrained,true,'background yields before the approval reads 1C');
    assert.equal(state.backgroundIntervals,undefined,'yield does not consume the next reconciliation interval');
    state.holdBackground=false;
    await slot.withProcurementSourceSlot(async()=>{
      await commands.runProcurementApprovals();
      assert.equal(state.sourceReads,sourceReadsAtQueue,'cannot start a second source scan');
    });
    await commands.runProcurementApprovals();
    let command=(await commands.readApprovalStatuses()).find((x:any)=>x.planId===revised.id);
    assert.equal(command.state,'waiting','source failure preserves the accepted command');
    const failedReads=state.sourceReads;
    await commands.runProcurementApprovals();
    assert.equal(state.sourceReads,failedReads,'retry backoff suppresses duplicate reads');
    const failed=await db.supplierPaymentPlanEvent.findUniqueOrThrow({where:{id:command.id}});
    await db.supplierPaymentPlanEvent.update({where:{id:command.id},data:{snapshot:{...(failed.snapshot as Record<string,string>),nextAt:'2000-01-01T00:00:00.000Z'}}});
    state.online=true;
    await commands.runProcurementApprovals();
    await commands.runProcurementApprovals();
    command=(await commands.readApprovalStatuses()).find((x:any)=>x.planId===revised.id);
    assert.equal(command.state,'done');
    assert.equal((await db.supplierPaymentPlan.findUniqueOrThrow({where:{id:revised.id}})).status,'APPROVED');
    assert.equal(await db.supplierPaymentPlanEvent.count({where:{planId:revised.id,action:'APPROVED'}}),1);
    await readiness.probeProcurementRequests();
    assert.equal(state.backgroundCompleted,true,'ordinary reconciliation resumes after priority work');

    const waitingOrder=await commands.enqueueProcurementApproval(order.id,admin.id,order.updatedAt.toISOString());
    await db.supplierPaymentPlan.update({where:{id:order.id},data:{condition:'business update after enqueue',updatedAt:new Date(Date.now()+3000)}});
    const readsBeforeStale=state.sourceReads;
    await commands.runProcurementApprovals();
    assert.equal(state.sourceReads,readsBeforeStale);
    assert.equal((await commands.readApprovalStatuses()).find((x:any)=>x.id===waitingOrder.id).state,'rejected');
    assert.equal((await db.supplierPaymentPlan.findUniqueOrThrow({where:{id:order.id}})).status,INTAKE_WAITING);
    const versionedOrder=await db.supplierPaymentPlan.findUniqueOrThrow({where:{id:order.id}});
    const basisOnly=await commands.enqueueProcurementApproval(order.id,admin.id,versionedOrder.updatedAt.toISOString());
    const ordinary=await db.supplierPaymentPlan.create({data:{planCode:`ordinary-${suffix}`,managerUserId:buyer.id,
      supplierPartner:'Another fixture supplier',orderRefs:[],orderNumbers:[],plannedDate:new Date('2026-12-19'),
      plannedAmount:150,condition:'Test',paymentMethod:'CASH',status:'SUBMITTED'}});
    const independent=await commands.enqueueProcurementApproval(ordinary.id,admin.id,ordinary.updatedAt.toISOString());
    state.basisOffline=true;
    await commands.runProcurementApprovals();
    state.basisOffline=false;
    const finalCommands=await commands.readApprovalStatuses();
    assert.equal(finalCommands.find((x:any)=>x.id===basisOnly.id).state,'waiting');
    assert.equal(finalCommands.find((x:any)=>x.id===independent.id).state,'done','a source issue specific to another request does not stall this approval');
    const approvedForMove=await db.supplierPaymentPlan.findUniqueOrThrow({where:{id:ordinary.id}});
    const originalVersion=approvedForMove.updatedAt.toISOString();
    const reschedule={action:'RESCHEDULE',date:'2099-12-20',comment:'Новая дата'};
    assert.equal(await commands.enqueueProcurementPaymentChange(ordinary.id,other,originalVersion,reschedule),null,'other buyer cannot enqueue');
    const move=await commands.enqueueProcurementPaymentChange(ordinary.id,buyer,originalVersion,reschedule);
    const repeated=await commands.enqueueProcurementPaymentChange(ordinary.id,buyer,originalVersion,reschedule);
    assert.equal(move.id,repeated.id);
    await assert.rejects(commands.enqueueProcurementPaymentChange(ordinary.id,admin,originalVersion,{action:'CANCEL'}),/другого действия/);
    const otherStatus=await commands.readApprovalStatuses(other.id);
    assert.ok(otherStatus.every((x:any)=>x.planId!==ordinary.id),'other buyer cannot read an action on this request');
    state.online=false;
    await commands.runProcurementApprovals();
    assert.equal((await db.supplierPaymentPlan.findUniqueOrThrow({where:{id:ordinary.id}})).plannedDate.toISOString(),approvedForMove.plannedDate.toISOString());
    assert.equal((await commands.readApprovalStatuses(buyer.id)).find((x:any)=>x.id===move.id).state,'waiting');
    const makeDue=async (id:string)=>{
      const row=await db.supplierPaymentPlanEvent.findUniqueOrThrow({where:{id}});
      await db.supplierPaymentPlanEvent.update({where:{id},data:{snapshot:{...(row.snapshot as Record<string,string>),nextAt:'2000-01-01T00:00:00.000Z'}}});
    };
    await makeDue(move.id);
    state.online=true;
    await commands.runProcurementApprovals();
    const moved=await db.supplierPaymentPlan.findUniqueOrThrow({where:{id:ordinary.id}});
    assert.equal(moved.plannedDate.toISOString().slice(0,10),reschedule.date);
    assert.equal(moved.status,'APPROVED','buyer reschedule preserves approval');
    assert.equal(await db.supplierPaymentPlanEvent.count({where:{planId:ordinary.id,action:'UPDATED'}}),1);
    assert.equal((await commands.enqueueProcurementPaymentChange(ordinary.id,buyer,originalVersion,reschedule)).id,move.id);
    const adminMove=await commands.enqueueProcurementPaymentChange(ordinary.id,admin,moved.updatedAt.toISOString(),{action:'RESCHEDULE',date:'2099-12-22'});
    await commands.runProcurementApprovals();
    const movedByAdmin=await db.supplierPaymentPlan.findUniqueOrThrow({where:{id:ordinary.id}});
    assert.equal(movedByAdmin.plannedDate.toISOString().slice(0,10),'2099-12-22');
    assert.equal((await commands.readApprovalStatuses()).find((x:any)=>x.id===adminMove.id).state,'done');
    assert.equal(Number(movedByAdmin.plannedAmount),150);
    const cancel=await commands.enqueueProcurementPaymentChange(ordinary.id,admin,movedByAdmin.updatedAt.toISOString(),{action:'CANCEL'});
    state.online=false;
    await commands.runProcurementApprovals();
    assert.equal((await db.supplierPaymentPlan.findUniqueOrThrow({where:{id:ordinary.id}})).status,'APPROVED','awaiting cancellation preserves plan');
    await makeDue(cancel.id);
    state.online=true;
    await db.supplierPaymentReceipt.create({data:{planId:ordinary.id,authorUserId:buyer.id,originalName:'proof.pdf',
      storageKey:`test-receipt-${suffix}`,mimeType:'application/pdf',size:5,sha256:'receipt-fingerprint'}});
    await commands.runProcurementApprovals();
    const refused=(await commands.readApprovalStatuses()).find((x:any)=>x.id===cancel.id);
    assert.equal(refused.state,'rejected');
    assert.match(refused.message,/чек/);
    assert.equal((await db.supplierPaymentPlan.findUniqueOrThrow({where:{id:ordinary.id}})).status,'APPROVED');
    await db.supplierPaymentReceipt.deleteMany({where:{planId:ordinary.id}});
    const buyerCancel=await commands.enqueueProcurementPaymentChange(ordinary.id,buyer,movedByAdmin.updatedAt.toISOString(),{action:'CANCEL'});
    await commands.runProcurementApprovals();
    await commands.runProcurementApprovals();
    assert.equal((await commands.readApprovalStatuses(buyer.id)).find((x:any)=>x.id===buyerCancel.id).state,'done');
    assert.equal((await db.supplierPaymentPlan.findUniqueOrThrow({where:{id:ordinary.id}})).status,'CANCELLED');
    assert.equal(await db.supplierPaymentPlanEvent.count({where:{planId:ordinary.id,action:'CANCELLED'}}),1);
    const cargo={paymentPurpose:'DELIVERY',supplierPartner:'Карго Юра',orderRefs:[],orderNumbers:[],
      paymentMethod:'CASH',plannedDate:'2099-12-24',plannedAmount:128148};
    state.actor=other;state.cached=false;state.online=false;
    assert.equal((await send(cargo,'cargo-key-00000001')).status,409,'carrier access still requires the approved buyer');
    state.actor=await db.user.update({where:{id:buyer.id},data:{oneCManagerName:'Астемир Тохов'}});
    assert.equal((await send({...cargo,supplierPartner:'Another carrier'},'cargo-key-00000002')).status,409);
    response=await send(cargo,'cargo-key-00000001');
    assert.equal(response.status,201,await response.clone().text());
    const cargoPlan=(await response.json()).plans[0];
    assert.equal((await db.supplierPaymentPlan.findUniqueOrThrow({where:{id:cargoPlan.id}})).status,INTAKE_WAITING);
    assert.equal((await send(cargo,'cargo-key-00000001')).status,200,'cargo retries are idempotent');
    assert.equal((await send(cargo,'cargo-key-00000003')).status,409,'duplicate carrier payment stays blocked');
    state.actor=admin;
    assert.equal((await decide(cargoPlan.id)).status,503,'cargo approval still requires fresh payments');
    state.online=true;
    response=await decide(cargoPlan.id);
    assert.equal(response.status,200,await response.clone().text());
    assert.equal((await db.supplierPaymentPlan.findUniqueOrThrow({where:{id:cargoPlan.id}})).status,'APPROVED');
    state.online=false;
    assert.equal((await send({...cargo,managerUserId:buyer.id},'cargo-key-00000004')).status,409,'unknown prior delivery remains reserved');
    state.online=true;
    state.paidPlanId=cargoPlan.id;
    response=await send({...cargo,managerUserId:buyer.id},'cargo-key-00000004');
    assert.equal(response.status,201,await response.clone().text());
    assert.equal((await db.supplierPaymentPlan.findUniqueOrThrow({where:{id:(await response.json()).plans[0].id}})).status,INTAKE_WAITING);
    delete state.paidPlanId;
    state.actor=null;assert.equal((await send(body('2026-12-17'))).status,401);
  }finally{
    delete (globalThis as any).intakeTest;
    const ids=(await db.supplierPaymentPlan.findMany({where:{managerUserId:{in:[buyer.id,other.id]}},select:{id:true}})).map(p=>p.id);
    await db.workdayNotification.deleteMany({where:{userId:{in:[buyer.id,other.id]}}});
    await db.adminInboxEvent.deleteMany({where:{sourceId:{in:ids}}});
    await db.supplierPaymentReceipt.deleteMany({where:{planId:{in:ids}}});
    await db.supplierPaymentPlanEvent.deleteMany({where:{planId:{in:ids}}});
    await db.supplierPaymentPlan.deleteMany({where:{id:{in:ids}}});
    await db.user.deleteMany({where:{id:{in:[admin.id,buyer.id,other.id]}}});await db.$disconnect();
  }
});

test('real PostgreSQL incident is published once, retained after read, recovered and reopened only by newer failure', {skip:process.env.DATABASE_URL!==url}, async()=>{
  const {recordProcurementAvailability}=await import('../lib/procurement-source-incident');
  const db=new PrismaClient();
  const owner=await db.user.create({data:{name:'Incident Demo Owner',login:`incident-${Date.now()}`,passwordHash:'not-login',role:'ADMIN'}});
  const first=new Date();
  const initialIncidents=await db.adminInboxEvent.count({where:{sourceType:'procurement_source',type:'procurement.source_unavailable'}});
  try{
    await recordProcurementAvailability(true,first);
    await recordProcurementAvailability(false,new Date(first.getTime()+1000),Error('SETTLEMENT_LINK_SCOPE_LIMIT'));
    const down=await db.adminInboxEvent.findFirstOrThrow({where:{sourceType:'procurement_source',type:'procurement.source_unavailable'},orderBy:{occurredAt:'desc'}});
    await db.adminInboxReceipt.update({where:{eventId_userId:{eventId:down.id,userId:owner.id}},data:{readAt:new Date()}});
    await recordProcurementAvailability(false,new Date(first.getTime()+2000),Error('SOURCE_OFFLINE'));
    assert.equal(await db.adminInboxEvent.count({where:{sourceType:'procurement_source',type:'procurement.source_unavailable'}}),initialIncidents+1);
    assert.ok((await db.adminInboxReceipt.findUniqueOrThrow({where:{eventId_userId:{eventId:down.id,userId:owner.id}}})).readAt,'retries do not mark the same incident unread again');
    await recordProcurementAvailability(true,new Date(first.getTime()+3000));
    await recordProcurementAvailability(false,new Date(first.getTime()+2500),Error('SOURCE_OFFLINE'));
    assert.equal((await db.adminInboxEvent.findFirstOrThrow({where:{sourceType:'procurement_source'},orderBy:{occurredAt:'desc'}})).type,'procurement.source_recovered');
    await recordProcurementAvailability(false,new Date(first.getTime()+4000),Error('SOURCE_OFFLINE'));
    assert.equal(await db.adminInboxEvent.count({where:{sourceType:'procurement_source',type:'procurement.source_unavailable'}}),initialIncidents+2);
  }finally{
    await db.adminInboxEvent.deleteMany({where:{sourceType:{in:['procurement_source','procurement_source_state']}}});
    await db.user.delete({where:{id:owner.id}});await db.$disconnect();
  }
});
