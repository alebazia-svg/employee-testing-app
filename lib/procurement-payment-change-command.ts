import 'server-only';

import type { Prisma } from '@prisma/client';
import { freshEvidence } from './procurement-plan-revision-server';
import { recordProcurementAvailability } from './procurement-source-incident';

export type PaymentChangeCommand = { id: string; version: string; operation: 'RESCHEDULE' | 'CANCEL'; date?: string; comment?: string };
export type PaymentChangeActor = { id: number; role: string; portalArea?: string | null; isActive: boolean };

export function canRequestPaymentChange(actor: PaymentChangeActor, ownerId: number) {
  return actor.isActive && (actor.role==='ADMIN' ||
    actor.role==='EMPLOYEE' && actor.portalArea==='PROCUREMENT' && actor.id===ownerId);
}

export async function assertPaymentChangeActor(tx: Prisma.TransactionClient, actor: Pick<PaymentChangeActor,'id'|'role'>, ownerId: number) {
  const current = await tx.user.findUnique({where:{id:actor.id},select:{id:true,role:true,portalArea:true,isActive:true}});
  if (!current || current.role!==actor.role || !canRequestPaymentChange(current,ownerId)) {
    throw Error('У автора действия больше нет доступа к заявке.');
  }
}

export async function completePaymentChangeCommand(tx: Prisma.TransactionClient, command: PaymentChangeCommand) {
  await tx.supplierPaymentPlanEvent.update({where:{id:command.id},data:{
    action:'PAYMENT_CHANGE_COMMAND_DONE',
    snapshot:{version:command.version,operation:command.operation,...(command.date?{date:command.date,comment:command.comment||''}:{})},
  }});
}

export class PaymentChangeSourceUnavailable extends Error {}

export async function readPaymentChangeEvidence(options: Parameters<typeof freshEvidence>[0]) {
  const startedAt = new Date();
  try {
    return await freshEvidence({...options,signal:AbortSignal.timeout(65_000)});
  } catch (error) {
    await recordProcurementAvailability(false,startedAt,error).catch(()=>{});
    throw new PaymentChangeSourceUnavailable('Не удалось проверить оплату заявки.', {cause:error});
  }
}
