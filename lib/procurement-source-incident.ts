import 'server-only';
import { randomUUID } from 'node:crypto';
import { prisma } from './prisma';

export const PROCUREMENT_SOURCE = 'procurement_source';
export const PROCUREMENT_SOURCE_DOWN = 'procurement.source_unavailable';
export const PROCUREMENT_SOURCE_RECOVERED = 'procurement.source_recovered';
type Health = { checkedAt:string; lastSuccessAt:string; unavailable:boolean; code:string };
export function sourceIncidentTransition(previous:Health|null, ok:boolean, startedAt:Date) {
  if(previous && Date.parse(previous.checkedAt)>startedAt.getTime())return null;
  return ok ? previous?.unavailable?'recovered':null : !previous?.unavailable?'down':null;
}
/** Record the failed BUSINESS read, even when /version and network health work.
 * One incident per outage. No receipt/read reset on retries; recovery is history.
 * Only the complete background probe may report success. */
export async function recordProcurementAvailability(ok:boolean, startedAt:Date, error?:unknown) {
  if(!process.env.DATABASE_URL)return;
  const message=error instanceof Error?error.message:'';
  const code=/^[A-Z_]{1,80}$/.test(message)?message:'SOURCE_CHECK_FAILED';
  await prisma.$transaction(async tx=>{
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(73106242)`;
    const stored=await tx.adminInboxEvent.findUnique({where:{eventKey:'procurement:source-health:v1'}});
    let previous:Health|null=null;try{previous=stored?JSON.parse(stored.body):null;}catch{}
    if(previous && Date.parse(previous.checkedAt)>startedAt.getTime())return;
    const transition=sourceIncidentTransition(previous,ok,startedAt);
    const health:Health={checkedAt:startedAt.toISOString(),lastSuccessAt:ok?startedAt.toISOString():previous?.lastSuccessAt||'',unavailable:!ok,code:ok?'':code};
    await tx.adminInboxEvent.upsert({where:{eventKey:'procurement:source-health:v1'},create:{eventKey:'procurement:source-health:v1',type:'procurement.source_health',sourceType:'procurement_source_state',sourceId:'requests',title:'Состояние проверки заявок',body:JSON.stringify(health),href:'/admin/procurement',occurredAt:startedAt},update:{body:JSON.stringify(health),occurredAt:startedAt}});
    if(!transition)return;
    const stamp=health.lastSuccessAt?new Date(health.lastSuccessAt).toLocaleString('ru-RU',{timeZone:'Europe/Moscow'})+' МСК':'ещё не зафиксирована';
    const event=await tx.adminInboxEvent.create({data:{eventKey:`procurement:source:${transition}:${randomUUID()}`,type:ok?PROCUREMENT_SOURCE_RECOVERED:PROCUREMENT_SOURCE_DOWN,
      sourceType:PROCUREMENT_SOURCE,sourceId:'requests',href:'/admin/procurement',occurredAt:startedAt,
      title:ok?'Проверка заявок восстановлена':'Заявки: проверка 1С не работает',
      body:ok?'Полная проверка поставщиков и оплат завершена. Заявки можно проверять перед согласованием.':`Затронуты кабинет закупщика и ADMIN. Новые заявки принимаются с отметкой о незавершённой проверке; согласование требует свежих данных. Последняя успешная проверка: ${stamp}. Причина: ${code}.`}});
    const admins=await tx.user.findMany({where:{role:'ADMIN',isActive:true},select:{id:true}});
    await tx.adminInboxReceipt.createMany({data:admins.map(admin=>({eventId:event.id,userId:admin.id})),skipDuplicates:true});
  });
}
