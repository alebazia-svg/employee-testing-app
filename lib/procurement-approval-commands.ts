import 'server-only';

import { prisma } from './prisma';
import { decideProcurementPayment } from './procurement-payment-decision';
import { paymentDisplayStatus } from './procurement-pending-verification';
import { withProcurementSourceSlot } from './procurement-source-slot';
import type { ProcurementApprovalStatus } from './procurement-approval-status';

import { cancelPayment } from './procurement-cancel-server';
import { changePaymentSchedule } from './procurement-schedule-server';
import { editApprovedPlan } from './procurement-approved-edit-server';
import { canRequestPaymentChange, PaymentChangeSourceUnavailable, type PaymentChangeActor } from './procurement-payment-change-command';
import { ACTIVE_PAYMENT_STATUSES, INTAKE_WAITING } from './procurement-pending-verification';
import { readPaymentRevision } from './procurement-plan-revision';
import { scheduleDate } from './procurement-schedule';
import { expenseRequestMoscowCalendarDate } from './expense-request-source';

const APPROVAL = 'APPROVAL_COMMAND';
const CHANGE = 'PAYMENT_CHANGE_COMMAND';
const eventStates = {queued:'QUEUED',waiting:'WAITING',done:'DONE',rejected:'REJECTED'} as const;
const eventActions = (state: keyof typeof eventStates) => [APPROVAL,CHANGE].map(prefix=>prefix+'_'+eventStates[state]);
const actions = Object.keys(eventStates).flatMap(state=>eventActions(state as keyof typeof eventStates));
const select = { id:true,planId:true,actorUserId:true,action:true,snapshot:true,plan:{select:{supplierPartner:true,managerUserId:true}} } as const;

type ChangeRequest = { operation:'CANCEL'|'RESCHEDULE'; actorRole:string; date?:string; comment?:string };
type CommandData = { version:string; operation?:ProcurementApprovalStatus['operation']; actorRole?:string; date?:string; comment?:string;
  attempts?:number; nextAt?:string; message?:string; retryScope?:'shared'|'basis' };

function status(row: {id:string;planId:string;action:string;snapshot:unknown;plan:{supplierPartner:string}}): ProcurementApprovalStatus {
  const data = row.snapshot as CommandData;
  return {id:row.id,planId:row.planId,version:data.version,operation:data.operation||'APPROVE',supplierPartner:row.plan.supplierPartner,message:data.message,
    state:row.action.endsWith('_DONE')?'done':row.action.endsWith('_REJECTED')?'rejected':row.action.endsWith('_WAITING')?'waiting':'queued'};
}

export async function readApprovalStatuses(ownerId?: number) {
  const rows = await prisma.supplierPaymentPlanEvent.findMany({
    where:{action:{in:ownerId===undefined?actions:actions.filter(action=>action.startsWith(CHANGE))}, ...(ownerId===undefined?{}:{plan:{managerUserId:ownerId}})},
    orderBy:[{createdAt:'desc'},{id:'desc'}],distinct:['planId'],select,
  });
  return rows.map(status);
}

export class ProcurementCommandConflict extends Error {}

export async function enqueueProcurementApproval(planId: string, actorUserId: number, version: string) {
  return enqueue(planId,actorUserId,version);
}

export async function enqueueProcurementPaymentChange(planId: string, actor: PaymentChangeActor, version: string, payload: Record<string,unknown>) {
  const operation = payload.action;
  if (operation!=='CANCEL' && operation!=='RESCHEDULE') throw new ProcurementCommandConflict('Проверьте выбранное действие.');
  let date: string | undefined;
  let comment: string | undefined;
  if (operation==='RESCHEDULE') {
    try { date=scheduleDate(payload.date, expenseRequestMoscowCalendarDate(new Date())); }
    catch (error) { throw new ProcurementCommandConflict((error as Error).message); }
    if (payload.comment!=null && (typeof payload.comment!=='string'||payload.comment.length>500)) {
      throw new ProcurementCommandConflict('Комментарий должен быть не длиннее 500 символов.');
    }
    comment=typeof payload.comment==='string'?payload.comment.trim():'';
  }
  return enqueue(planId,actor.id,version,{operation,actorRole:actor.role,...(date?{date,comment}: {})},actor);
}

async function enqueue(planId: string, actorUserId: number, version: string, change?: ChangeRequest, actor?: PaymentChangeActor) {
  return prisma.$transaction(async tx => {
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(73106241)`;
    const plan = await tx.supplierPaymentPlan.findUnique({where:{id:planId},select:{
      status:true,updatedAt:true,managerUserId:true,plannedDate:true,oneCCashEvidence:true,
    }});
    if (!plan || (actor && !canRequestPaymentChange(actor,plan.managerUserId))) return null;
    const existing = await tx.supplierPaymentPlanEvent.findFirst({
      where:{planId,action:{in:actions},snapshot:{path:['version'],equals:version}},
      orderBy:[{createdAt:'desc'},{id:'desc'}],select,
    });
    if (existing && !existing.action.endsWith('_REJECTED')) {
      const current = existing.snapshot as CommandData;
      const sameOperation = (current.operation||'APPROVE')===(change?.operation||'APPROVE');
      if (sameOperation && current.date===change?.date && current.comment===change?.comment) return status(existing);
      if (!existing.action.endsWith('_DONE')) throw new ProcurementCommandConflict('По этой версии заявки уже идёт проверка другого действия.');
    }
    if (plan.updatedAt.toISOString()!==version) return null;
    if (!change && paymentDisplayStatus(plan.status)!=='SUBMITTED') return null;
    if (change?.operation==='CANCEL'&&!ACTIVE_PAYMENT_STATUSES.includes(plan.status)) return null;
    if (change?.operation==='RESCHEDULE') {
      const allowed=change.actorRole==='ADMIN'?['APPROVED','SUBMITTED',INTAKE_WAITING]:['APPROVED'];
      if (!allowed.includes(plan.status)) return null;
      if (plan.plannedDate.toISOString().slice(0,10)===change.date) throw new ProcurementCommandConflict('Дата не изменилась.');
    }
    if (change&&readPaymentRevision(plan.oneCCashEvidence)) throw new ProcurementCommandConflict('Сначала необходимо рассмотреть предложенные изменения.');
    const created = await tx.supplierPaymentPlanEvent.create({
      data:{planId,actorUserId,action:(change?CHANGE:APPROVAL)+'_QUEUED',snapshot:{version,attempts:0,...change}},select,
    });
    return status(created);
  });
}

async function dueApproval(now: Date) {
  const waiting = await prisma.supplierPaymentPlanEvent.findMany({
    where:{action:{in:eventActions('waiting')}}, orderBy:[{createdAt:'asc'},{id:'asc'}],select,
  });
  const sharedRetry = waiting.find(row=>(row.snapshot as CommandData).retryScope!=='basis');
  const due = (row: typeof waiting[number]) => !(Date.parse((row.snapshot as CommandData).nextAt || '') > now.getTime());
  // An unavailable shared payment source holds the queue. An unavailable
  // check on one request's basis allows the other requests to proceed.
  if (sharedRetry) return due(sharedRetry) ? sharedRetry : null;
  const ready = waiting.find(due);
  if (ready) return ready;
  return prisma.supplierPaymentPlanEvent.findFirst({
    where:{action:{in:eventActions('queued')}}, orderBy:[{createdAt:'asc'},{id:'asc'}],select,
  });
}

export async function hasDueProcurementApproval() {
  return Boolean(await dueApproval(new Date()));
}

async function processApproval() {
  const row = await dueApproval(new Date());
  if (!row) return false;
  const data = row.snapshot as CommandData;
  const actor = await prisma.user.findUnique({where:{id:row.actorUserId}});
  let response:Response;
  if (row.action.startsWith(APPROVAL)) {
    response = actor?.isActive && actor.role==='ADMIN'
      ? await decideProcurementPayment(row.planId,row.actorUserId,{action:'APPROVE',version:data.version},{id:row.id,version:data.version})
      : Response.json({error:'У автора согласования больше нет доступа. Передайте заявку другому администратору.'},{status:403});
  } else if (actor && actor.role===data.actorRole && canRequestPaymentChange(actor,row.plan.managerUserId) &&
      (data.operation==='CANCEL'||data.operation==='RESCHEDULE')) {
    const command={id:row.id,version:data.version,operation:data.operation,date:data.date,comment:data.comment};
    try {
      if (data.operation==='CANCEL') await cancelPayment(row.planId,actor,data.version,command);
      else if (actor.role==='ADMIN') {
        await editApprovedPlan(row.planId,actor.id,{plannedDate:data.date,reason:data.comment,version:data.version},command);
      } else {
        await changePaymentSchedule(row.planId,actor,{action:'RESCHEDULE',date:data.date,comment:data.comment,version:data.version},command);
      }
      return true;
    } catch (error) {
      if (error instanceof PaymentChangeSourceUnavailable) response=Response.json({}, {status:503});
      else if (error instanceof Error && /^[А-ЯЁ]/.test(error.message)) response=Response.json({error:error.message},{status:409});
      else throw error;
    }
  } else response=Response.json({error:'У автора действия больше нет доступа к заявке.'},{status:403});
  if (response.ok) return true;

  const result = await response.json() as {error?:string;retryScope?:'shared'|'basis'};
  const retry = response.status===503;
  const attempts = (data.attempts || 0) + 1;
  const retryScope = result.retryScope || 'shared';
  await prisma.supplierPaymentPlanEvent.update({where:{id:row.id},data:{
    action:(row.action.startsWith(APPROVAL)?APPROVAL:CHANGE)+'_'+(retry?'WAITING':'REJECTED'),
    snapshot:{...data,attempts,
      ...(retry?{retryScope,nextAt:new Date(Date.now()+Math.min(15, 2 ** Math.min(attempts-1,4))*60_000).toISOString()}:{}),
      message:retry ? 'Портал повторит проверку автоматически.' : result.error || 'Действие не выполнено. Обновите заявку.',
    },
  }});
  return !retry || retryScope==='basis';
}

// Stop after a source failure, so an outage does not trigger a scan per queued
// request. The planning timer resumes pending work even after an API restart.
export async function runProcurementApprovals() {
  for (let count=0; count<3; count++) {
    if (!await withProcurementSourceSlot(processApproval)) return;
  }
}
