import { ACTIVE_PAYMENT_STATUSES } from '@/lib/procurement-pending-verification';
import { resolveProcurementCreator } from '@/lib/procurement-plan-creator';
import { Prisma } from '@prisma/client';
import {readFundingBalance,assertFundingBalance} from '@/lib/procurement-usdt-funding-server';
import { getCurrentUser } from '@/lib/auth';
import { prisma } from '@/lib/prisma';
import { buildPaymentPlanCode, validatePaymentPlan } from '@/lib/procurement-payment-control';
import { notifyAdminsAboutProcurementPlans } from '@/lib/procurement-payment-notifications';
import { getLatestProcurementUsdtRate } from '@/lib/procurement-usdt-rate';
import { plannedFxRubles } from '@/lib/procurement-planned-fx';
import { expenseRequestMoscowCalendarDate } from '@/lib/expense-request-source';
import { ordersForManager } from '@/lib/procurement-payment-source';
import { fetchRequestOrderCatalogue as fetchSupplierOrderFinance } from '@/lib/procurement-request-catalogue';
import { planningSubmissionError } from '@/lib/procurement-planning-submit';
import { freshEvidence } from '@/lib/procurement-plan-revision-server';
import { planningRequestOverlap } from '@/lib/procurement-planning-overlap';
import { ordersForRequest, reviewRequestCondition } from '@/lib/procurement-order-selection';
import { fetchSupplierSettlements, summarizeSupplierSettlements } from '@/lib/procurement-supplier-settlements';
import { buyerOrderPurpose } from '@/lib/procurement-supplier-position';
import {createCargoPayment} from '@/lib/procurement-cargo-create';

function jsonPlan(plan: unknown) { return JSON.parse(JSON.stringify(plan, (_, value) => typeof value === 'bigint' ? String(value) : value)); }

export async function GET() {
  const user = await getCurrentUser();
  if (!user) return Response.json({ error: 'Необходим вход' }, { status: 401 });
  if (user.role !== 'EMPLOYEE' || user.portalArea !== 'PROCUREMENT') return Response.json({ error: 'Нет доступа' }, { status: 403 });
  const plans = await prisma.supplierPaymentPlan.findMany({ where: { managerUserId: user.id }, orderBy: [{ plannedDate: 'asc' }, { createdAt: 'desc' }] });
  return Response.json(jsonPlan(plans));
}

export async function POST(req: Request) {
  const actor = await getCurrentUser();
  if (!actor) return Response.json({ error: 'Необходим вход' }, { status: 401 });
  if (actor.role !== 'ADMIN' && (actor.role !== 'EMPLOYEE' || actor.portalArea !== 'PROCUREMENT')) return Response.json({ error: 'Нет доступа' }, { status: 403 });
  const payload=await req.json().catch(()=>null);
  if(!payload||typeof payload!=='object'||Array.isArray(payload))return Response.json({error:'Проверьте данные заявки.'},{status:400});
  const creator = await resolveProcurementCreator(actor, payload.managerUserId);
  if (!creator.ok) return Response.json({ error: creator.error }, { status: creator.status });
  const user = creator.manager;
  if(payload.paymentPurpose==='DELIVERY')return createCargoPayment(payload,user,undefined,actor);
  const checked = validatePaymentPlan(payload);
  if (!checked.ok) return Response.json({ error: checked.errors.join(' ') }, { status: 400 });
  let plannedAmount = checked.data.plannedAmount;
  if (!plannedAmount && checked.data.paymentMethod === 'USDT' && checked.data.foreignAmount) {
    const rate = await getLatestProcurementUsdtRate(expenseRequestMoscowCalendarDate(new Date()));
    if (!rate.rate) return Response.json({ error: 'Курс пока недоступен. Укажите примерную сумму в рублях.' }, { status: 400,headers:{'X-Portal-Activity-Failure':'rate'} });
    plannedAmount = plannedFxRubles(checked.data.foreignAmount, rate.rate);
    checked.data.exchangeRate = rate.rate;
  }
  if (!plannedAmount) return Response.json({ error: 'Укажите сумму оплаты.' }, { status: 400 });
  const managerName = user.oneCManagerName?.trim() || user.name;
  const [source, settlements, evidence, funding] = await Promise.all([
    fetchSupplierOrderFinance(), fetchSupplierSettlements(), freshEvidence().catch(() => null),
    readFundingBalance([checked.data]).then(balance => ({ balance, failed: false })).catch(() => ({ balance: null, failed: true })),
  ]);
  if (!source.complete) return Response.json({ error: 'Проверка заказов не завершена. Повторите позже.' }, { status: 503,headers:{'X-Portal-Activity-Failure':'source'} });
  const allowed = new Map(ordersForRequest(ordersForManager(source.rows, managerName)).map((order) => [order.ref, order]));
  if (!checked.data.orderRefs.every((ref) => allowed.has(ref))) return Response.json({ error: 'Один из заказов не относится к вашему менеджеру в 1С.' }, { status: 400 });
  const partners = new Set(checked.data.orderRefs.map((ref) => allowed.get(ref)?.supplierPartner));
  if (partners.size !== 1 || !partners.has(checked.data.supplierPartner)) return Response.json({ error: 'Заказы должны относиться к выбранному поставщику.' }, { status: 400 });
  if (!settlements.complete) return Response.json({ error: 'Не удалось подтвердить долг поставщику. Повторите позже.' }, { status: 503,headers:{'X-Portal-Activity-Failure':'source'} });
  const balances = summarizeSupplierSettlements(settlements.rows, [checked.data.supplierPartner]);
  if (balances.unsupportedCurrencyRows) return Response.json({ error: 'Не удалось подтвердить долг поставщику. Повторите позже.' }, { status: 503,headers:{'X-Portal-Activity-Failure':'source'} });
  if (checked.data.orderRefs.some(ref => !['order', 'prepayment'].includes(buyerOrderPurpose(allowed.get(ref)!, balances.bySupplier[checked.data.supplierPartner])))) return Response.json({ error: 'Заказ не предлагается для новой оплаты: долга нет или расчёты на сверке. Обновите список.' }, { status: 400 });
  checked.data.orderNumbers = checked.data.orderRefs.map(ref => allowed.get(ref)!.number);
  // Reuse this command's fresh catalogue, retaining selection/closure guards.
  const planningError = await planningSubmissionError(checked.data.orderRefs.map(ref => allowed.get(ref)!), [{ refs: checked.data.orderRefs, amount: plannedAmount, condition: checked.data.condition }], rows => { checked.data.condition = reviewRequestCondition(rows, checked.data.condition); }, source);
  if (planningError) return Response.json({ error: planningError }, { status: 409 });
  if (!evidence) return Response.json({ error: 'Не удалось сверить уже созданные оплаты. Заявка не отправлена; повторите позже.' }, { status: 503,headers:{'X-Portal-Activity-Failure':'source'} });
  if(funding.failed)return Response.json({error:'Остаток кассы USDT пока не подтверждён. Выберите наличные для обмена или повторите позже.'},{status:409});
  const fundingBalance = funding.balance;
  let fundingError='';
  const plan = await prisma.$transaction(async (tx) => {
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(73106241)`;
    await assertFundingBalance(tx,[checked.data],fundingBalance,evidence);
    const existing = await tx.supplierPaymentPlan.findMany({ where: { status: { in: ACTIVE_PAYMENT_STATUSES } } });
    if (planningRequestOverlap([checked.data], existing, evidence)) return null;
    const created = await tx.supplierPaymentPlan.create({ data: {
      planCode: buildPaymentPlanCode(), managerUserId: user.id, supplierPartner: checked.data.supplierPartner,
      supplierCounterparty: checked.data.supplierCounterparty, orderRefs: checked.data.orderRefs, orderNumbers: checked.data.orderNumbers,
      plannedDate: new Date(`${checked.data.plannedDate}T00:00:00.000Z`), plannedAmount: new Prisma.Decimal(plannedAmount),
      condition: checked.data.condition, paymentMethod: checked.data.paymentMethod, currency: checked.data.currency,
      fundingSource: checked.data.fundingSource,
      foreignAmount: checked.data.foreignAmount == null ? null : new Prisma.Decimal(checked.data.foreignAmount),
      exchangeRate: checked.data.exchangeRate == null ? null : new Prisma.Decimal(checked.data.exchangeRate),
      commissionAmount: checked.data.commissionAmount == null ? null : new Prisma.Decimal(checked.data.commissionAmount),
      exchangerName: checked.data.exchangerName, supplierConfirmation: checked.data.supplierConfirmation,
    } });
    const planEvent = await tx.supplierPaymentPlanEvent.create({ data: { planId: created.id, actorUserId: actor.id, action: 'SUBMITTED', snapshot: JSON.parse(JSON.stringify(created)) } });
    await notifyAdminsAboutProcurementPlans({
      db: tx,
      eventKey: `procurement-payment:${planEvent.id}:submitted`,
      action: 'SUBMITTED',
      managerName: actor.name,
      plans: [created],
    });
    return created;
  }).catch(error=>{if(error instanceof Error&&/^[А-ЯЁ]/.test(error.message)){fundingError=error.message;return null;}throw error;});
  if(fundingError)return Response.json({error:fundingError},{status:409});
  if (!plan) return Response.json({ error: 'Эта оплата уже включена в незавершённую заявку. Измените её вместо повторной отправки.' }, { status: 409,headers:{'X-Portal-Activity-Failure':'duplicate'} });
  return Response.json(jsonPlan(plan), { status: 201,headers:{'X-Portal-Activity-Ref':plan.id} });
}
