import 'server-only';
import { freshRequestContext } from './procurement-request-context';
import { prisma } from './prisma';
import { buyerOrderPurpose, supplierPosition } from './procurement-supplier-position';
import { planBasis } from './procurement-debt-request';
import { pendingVerification } from './procurement-pending-verification';
import { readFundingBalance } from './procurement-usdt-funding-server';
import { planningSubmissionError } from './procurement-planning-submit';

export class IntakeApprovalRefusal extends Error {}

export async function verifyPendingIntake(plan: {managerUserId:number;oneCCashEvidence:unknown;supplierPartner:string;supplierCounterparty:string;orderRefs:unknown;paymentPurpose:string;paymentMethod:string;fundingSource:string|null;foreignAmount:unknown;plannedAmount:unknown;condition:string}) {
  if (!pendingVerification(plan.oneCCashEvidence)) return null;
  const manager=await prisma.user.findUnique({where:{id:plan.managerUserId}});
  if (!manager?.isActive || manager.role!=='EMPLOYEE' || manager.portalArea!=='PROCUREMENT') throw new IntakeApprovalRefusal('Закупщик больше не имеет доступа к заявкам.');
  const [context,balance]=await Promise.all([freshRequestContext(manager),readFundingBalance([{...plan,foreignAmount:plan.foreignAmount==null?null:Number(plan.foreignAmount)}])]);
  const basis=planBasis(plan),position=context.supplierBalances[plan.supplierPartner];
  if (!Object.hasOwn(context.supplierBalances,plan.supplierPartner)) throw new IntakeApprovalRefusal('Принадлежность поставщика закупщику не подтверждена в 1С.');
  if(basis==='DEBT' && supplierPosition(position)!=='debt')throw new IntakeApprovalRefusal('Актуальный долг поставщику не подтверждён. Верните заявку на исправление.');
  if(basis==='ORDER'){
    const refs=Array.isArray(plan.orderRefs)?plan.orderRefs.map(String):[];
    const rows=context.initialOrders.filter(order=>refs.includes(order.ref));
    if(!refs.length || rows.length!==refs.length || rows.some(order=>order.supplierPartner!==plan.supplierPartner || order.supplierCounterparty!==plan.supplierCounterparty
      || !['order','prepayment'].includes(buyerOrderPurpose(order,position))))throw new IntakeApprovalRefusal('Основание заявки изменилось в 1С. Верните заявку на исправление.');
    const error=await planningSubmissionError(rows,[{refs,amount:Number(plan.plannedAmount),condition:plan.condition}],undefined,
      {rows:context.initialOrders,complete:true,checkedAt:context.checkedAt,errors:[],planningVerified:true},true);
    if(error)throw new IntakeApprovalRefusal(error);
  }
  return {balance};
}
