import { INTAKE_WAITING } from '@/lib/procurement-pending-verification';
import 'server-only';
import { createHash } from 'node:crypto';
import { Prisma } from '@prisma/client';
import { prisma } from './prisma';
import { savedRequestContext, type RequestManager } from './procurement-request-context';
import { validatePaymentPlan, buildPaymentPlanCode } from './procurement-payment-control';
import { planningRequestOverlap } from './procurement-planning-overlap';
import { notifyAdminsAboutProcurementPlans } from './procurement-payment-notifications';
import { SUPPLIER_ADVANCE } from './procurement-supplier-advance';
import { supplierPosition } from './procurement-supplier-position';

/** Durable reception only. All financial guards are repeated before approval. */
export async function receivePendingPayment(actor:{id:number;name:string}, manager:RequestManager, payload:Record<string,any>, key:string) {
  if (!/^[a-zA-Z0-9_-]{16,80}$/.test(key)) throw Error('Обновите форму перед отправкой заявки.');
  if (payload.paymentPurpose === 'DELIVERY') throw Error('Для доставки используйте отдельную заявку.');
  const fingerprint=createHash('sha256').update(JSON.stringify({managerId:manager.id,payload})).digest('hex');
  const replay=await prisma.supplierPaymentPlan.findMany({where:{managerUserId:manager.id,oneCCashEvidence:{path:['receivedRequest','key'],equals:key}}});
  if(replay.length){
    if(replay.some(plan=>(plan.oneCCashEvidence as any)?.receivedRequest?.fingerprint!==fingerprint))throw Error('Эта отправка уже сохранена с другими данными. Откройте новую форму.');
    return {plans:JSON.parse(JSON.stringify(replay)),replayed:true};
  }
  const context = await savedRequestContext(manager);
  if (!context) throw Error('Для этого закупщика ещё нет проверенного списка поставщиков. Черновик можно сохранить и отправить после обновления списка.');
  const rows = Array.isArray(payload.rows) ? payload.rows : [{...payload,basis:'ORDER'}];
  if (!rows.length || rows.length > 100) throw Error('Добавьте от 1 до 100 оплат.');
  const orders = new Map(context.initialOrders.map(order=>[order.ref,order]));
  const checked = rows.map((row:Record<string,any>)=>{
    if (!row || typeof row !== 'object' || !['ORDER','DEBT','ADVANCE'].includes(row.basis)) throw Error('Неизвестное основание оплаты.');
    const supplierOnly = row.basis !== 'ORDER';
    const refs = supplierOnly ? [] : Array.isArray(row.orderRefs) ? row.orderRefs : [row.orderRef];
    if (supplierOnly && row.orderRef || !supplierOnly && (!refs.length || refs.length > 20 || new Set(refs).size !== refs.length)) throw Error('Проверьте основание оплаты.');
    const selected = refs.map((ref:unknown)=>typeof ref==='string'?orders.get(ref):undefined);
    if (selected.some(order=>!order) || selected.some(order=>order?.planningState==='settled')) throw Error('Заказ отсутствует в сохранённом списке или уже оплачен. Обновите список.');
    const supplier = supplierOnly ? row.supplierPartner : selected[0]!.supplierPartner;
    if (typeof supplier !== 'string' || !Object.hasOwn(context.supplierBalances,supplier)
      || selected.some(order=>order?.supplierPartner!==supplier || order?.supplierCounterparty!==selected[0]?.supplierCounterparty)) throw Error('Поставщик недоступен этому закупщику.');
    if (row.basis==='DEBT' && supplierPosition(context.supplierBalances[supplier])!=='debt') throw Error('В последней проверке долг поставщику не подтверждён. Выберите аванс или обновите данные.');
    const purpose = row.basis==='ADVANCE'?SUPPLIER_ADVANCE:'GOODS';
    if (row.paymentPurpose!=null && row.paymentPurpose!==purpose) throw Error('Назначение не соответствует основанию оплаты.');
    const result=validatePaymentPlan({...row,paymentPurpose:purpose,supplierPartner:supplier,
      supplierCounterparty:supplierOnly?'':selected[0]!.supplierCounterparty,
      orderRefs:refs,orderNumbers:selected.map(order=>order!.number),plannedDate:payload.plannedDate,
      currency:['USDT','CNY'].includes(row.paymentMethod)?row.paymentMethod:'RUB'},supplierOnly);
    if (!result.ok) throw Error(result.errors.join(' '));
    const calendarDate=new Date(`${result.data.plannedDate}T00:00:00Z`);
    if(!Number.isFinite(calendarDate.getTime())||calendarDate.toISOString().slice(0,10)!==result.data.plannedDate)throw Error('Укажите существующую дату подготовки денег.');
    if (!result.data.plannedAmount) throw Error('Укажите сумму заявки в рублях: расчёт по неподтверждённому курсу недоступен.');
    return result.data;
  });
  return prisma.$transaction(async tx=>{
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(73106241)`;
    const existing=await tx.supplierPaymentPlan.findMany();
    const previous=existing.filter(plan=>plan.managerUserId===manager.id && (plan.oneCCashEvidence as any)?.receivedRequest?.key===key);
    if(previous.length){
      if(previous.some(plan=>(plan.oneCCashEvidence as any)?.receivedRequest?.fingerprint!==fingerprint))throw Error('Эта отправка уже сохранена с другими данными. Откройте новую форму.');
      return {plans:JSON.parse(JSON.stringify(previous)),replayed:true};
    }
    // Unknown evidence cannot release a reservation. The same lock is used by
    // ordinary create/edit/approval, including concurrent online/offline sends.
    const used:typeof checked=[];
    for(const request of checked){
      if(planningRequestOverlap([request],existing,new Map()) || planningRequestOverlap([request],used.map((r,i)=>({...r,id:String(i),status:'SUBMITTED'})),new Map()))throw Error('Эта оплата уже включена в незавершённую заявку. Проверьте календарь.');
      used.push(request);
    }
    const now=new Date(),plans=[];
    for(const data of checked){
      const plan=await tx.supplierPaymentPlan.create({data:{...data,plannedAmount:new Prisma.Decimal(data.plannedAmount!),
        status:INTAKE_WAITING,planCode:buildPaymentPlanCode(),managerUserId:manager.id,plannedDate:new Date(`${data.plannedDate}T00:00:00Z`),
        oneCCashEvidence:{receivedRequest:{key,fingerprint},pendingSourceVerification:{version:1,receivedAt:now.toISOString(),sourceCheckedAt:context.checkedAt,requestKey:key,fingerprint}}}});
      await tx.supplierPaymentPlanEvent.create({data:{planId:plan.id,actorUserId:actor.id,action:'RECEIVED_PENDING_VERIFICATION',snapshot:JSON.parse(JSON.stringify(plan))}});
      plans.push(plan);
    }
    await notifyAdminsAboutProcurementPlans({db:tx,eventKey:`procurement-intake:${plans[0].id}`,action:'SUBMITTED',managerName:actor.name,plans:plans.map(plan=>({...plan,condition:`Проверка 1С не завершена. ${plan.condition}`}))});
    return {plans:JSON.parse(JSON.stringify(plans)),replayed:false};
  });
}
