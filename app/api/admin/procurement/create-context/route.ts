import {getLatestProcurementUsdtRate} from '@/lib/procurement-usdt-rate';
import {getProcurementCnyRate} from '@/lib/procurement-cny-rate';
import { readAdminPlans } from '@/lib/procurement-admin-plans';
import { savedRequestContext, freshRequestContext } from '@/lib/procurement-request-context';
import { savedPaymentEvidence } from '@/lib/procurement-evidence-continuity';
import { getCurrentUser } from '@/lib/auth';
import { prisma } from '@/lib/prisma';
import { resolveProcurementCreator } from '@/lib/procurement-plan-creator';
import { creationOrderChoices } from '@/lib/procurement-create-view';
import { cargoManagerAllowed } from '@/lib/procurement-cargo';
import { expenseRequestMoscowCalendarDate } from '@/lib/expense-request-source';

export const dynamic = 'force-dynamic';
const reply = (body: unknown, status = 200) => Response.json(body, {status, headers: {'Cache-Control':'private, no-store'}});

/** Opening a form never waits for global financial history. Cached choices are
 * labelled with their date; reception cannot authorize approval or payment. */
export async function GET(req: Request) {
  const actor = await getCurrentUser();
  if (!actor) return reply({error:'Необходим вход'},401);
  if (actor.role !== 'ADMIN') return reply({error:'Нет доступа'},403);
  const selected = new URL(req.url).searchParams.get('managerUserId');
  if (selected === null) {
    const managers = await prisma.user.findMany({where:{role:'EMPLOYEE',portalArea:'PROCUREMENT',isActive:true},select:{id:true,name:true},orderBy:{name:'asc'}});
    return reply({managers});
  }
  const creator = await resolveProcurementCreator(actor, /^\d+$/.test(selected) ? Number(selected) : Number.NaN);
  if (!creator.ok) return reply({error:creator.error},creator.status);
  const manager = creator.manager;
  const managerName = manager.oneCManagerName?.trim() || manager.name;
  const todayKey = expenseRequestMoscowCalendarDate(new Date());
  const cargoAllowed = cargoManagerAllowed(managerName);
  if(new URL(req.url).searchParams.get('references')==='1'){
    const plans=await readAdminPlans();
    const own=plans.filter(p=>p.managerUserId===manager.id);
    const [usdtRateReference,cnyRateReference]=await Promise.all([getLatestProcurementUsdtRate(todayKey).catch(()=>undefined),getProcurementCnyRate(own.filter(p=>p.status!=='CANCELLED'&&p.paymentMethod!=='USDT').map(p=>({comment:p.condition,date:p.createdAt,knownCny:p.paymentMethod==='CNY',sourceLabel:'Комментарий заявки',documentNumber:p.planCode}))).catch(()=>undefined)]);
    return reply({...(usdtRateReference?.rate?{usdtRateReference}:{}),...(cnyRateReference?.rate?{cnyRateReference}:{})});
  }
  try {
    const [plans, context] = await Promise.all([readAdminPlans(), savedRequestContext(manager).then(saved=>saved || (cargoAllowed ? null : freshRequestContext(manager)))]);
    const own=plans.filter(plan=>plan.managerUserId===manager.id);
    const choices=creationOrderChoices(context?.initialOrders ?? [],own.map(plan=>({...plan,plannedAmount:Number(plan.plannedAmount),evidence:savedPaymentEvidence(plan)?.evidence??{state:'SOURCE_UNAVAILABLE',issuedAmount:0,paidAmount:0}})),todayKey);
    return reply({...choices,manager:{id:manager.id,name:manager.name},todayKey,cargoAllowed,submissionBlocked:!context,cargoSubmissionBlocked:!cargoAllowed,
      supplierBalances:context?.supplierBalances ?? {},availableUsdt:null,sourceCheckedAt:context?.checkedAt,draftStorageKey:`procurement:${actor.id}:${manager.id}`});
  } catch {
    return reply({error:'Не удалось получить список поставщиков. Сохранённого списка для этого закупщика ещё нет.'},503);
  }
}
