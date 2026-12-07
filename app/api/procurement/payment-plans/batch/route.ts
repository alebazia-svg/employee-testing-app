import { ACTIVE_PAYMENT_STATUSES } from '@/lib/procurement-pending-verification';
import { resolveProcurementCreator } from '@/lib/procurement-plan-creator';
import { Prisma } from "@prisma/client";
import {readFundingBalance,assertFundingBalance} from '@/lib/procurement-usdt-funding-server';
import { getCurrentUser } from "@/lib/auth";
import { prisma } from "@/lib/prisma";
import {
  buildPaymentPlanCode,
  validatePaymentPlan,
} from "@/lib/procurement-payment-control";
import {
  ordersForManager,
  normalizeSupplierOrder,
} from "@/lib/procurement-payment-source";
import { fetchRequestOrderCatalogue as fetchSupplierOrderFinance } from '@/lib/procurement-request-catalogue';
import { notifyAdminsAboutProcurementPlans } from "@/lib/procurement-payment-notifications";
import { getLatestProcurementUsdtRate } from "@/lib/procurement-usdt-rate";
import { plannedFxRubles } from '@/lib/procurement-planned-fx';
import { expenseRequestMoscowCalendarDate } from "@/lib/expense-request-source";
import { fetchSupplierSettlements, summarizeSupplierSettlements } from '@/lib/procurement-supplier-settlements';
import { freshEvidence } from '@/lib/procurement-plan-revision-server';
import { debtRequestConflict } from '@/lib/procurement-debt-request';
import { buyerOrderPurpose, supplierPosition } from '@/lib/procurement-supplier-position';
import { mixedPaymentBasisSuppliers, mixedPaymentBasisMessage } from '@/lib/procurement-payment-basis';
import { planningSubmissionError } from '@/lib/procurement-planning-submit';
import { planningRequestOverlap } from '@/lib/procurement-planning-overlap';
import { ordersForRequest, reviewRequestCondition } from '@/lib/procurement-order-selection';
import { fetchManagerSupplierNames } from '@/lib/procurement-supplier-roster';
import {SUPPLIER_ADVANCE} from '@/lib/procurement-supplier-advance';

function jsonValue(value: unknown) {
  return JSON.parse(
    JSON.stringify(value, (_, item) =>
      typeof item === "bigint" ? String(item) : item,
    ),
  );
}

export async function POST(req: Request) {
  const actor = await getCurrentUser();
  if (!actor) return Response.json({ error: "Необходим вход" }, { status: 401 });
  if (actor.role !== "ADMIN" && (actor.role !== "EMPLOYEE" || actor.portalArea !== "PROCUREMENT"))
    return Response.json({ error: "Нет доступа" }, { status: 403 });

  const payload = (await req.json().catch(() => null)) as {
    managerUserId?: unknown;
    plannedDate?: unknown;
    rows?: Array<Record<string, unknown>>;
  } | null;
  if (!payload || !Array.isArray(payload.rows) || !payload.rows.length || payload.rows.length > 100 ||
      payload.rows.some(row => !row || typeof row !== 'object' || Array.isArray(row)))
    return Response.json({ error: "Добавьте от 1 до 100 оплат." }, { status: 400 });

  const creator = await resolveProcurementCreator(actor, payload.managerUserId);
  if (!creator.ok) return Response.json({ error: creator.error }, { status: creator.status });
  const user = creator.manager;

  let phase: 'verify' | 'save' = 'verify';
  try {
  const managerName = user.oneCManagerName?.trim() || user.name;
  const hasDebt = payload.rows.some(row => row.basis === 'DEBT' || row.basis === 'ADVANCE');
  const [source, settlements, debtSupplierNames, debtEvidence] = await Promise.all([
    fetchSupplierOrderFinance(), fetchSupplierSettlements(),
    hasDebt ? fetchManagerSupplierNames(managerName) : Promise.resolve([]),
    freshEvidence(),
  ]);
  if (!source.complete) return Response.json({ error: 'Данные 1С получены не полностью. Повторите отправку позже.' }, { status: 503,headers:{'X-Portal-Activity-Failure':'source'} });
  const managerOrders = ordersForManager(source.rows, managerName);
  const supplierNames = hasDebt ? debtSupplierNames : [...new Set(managerOrders.map(order=>order.supplierPartner))];
  const supplierBalances = settlements ? summarizeSupplierSettlements(settlements.rows, supplierNames) : null;
  if (!settlements?.complete || supplierBalances?.unsupportedCurrencyRows) return Response.json({ error: 'Не удалось подтвердить долг поставщикам. Повторите позже.' }, { status: 503,headers:{'X-Portal-Activity-Failure':'source'} });
  const allowed = new Map(
    ordersForRequest(ordersForManager(source.rows, managerName)).map((order) => [order.ref, order]),
  );
  const seen = new Set<string>();
  const checkedRows = payload.rows.map((row) => {
    const advance = row.basis === 'ADVANCE';
    if(row.paymentPurpose!=null&&row.paymentPurpose!==(advance?SUPPLIER_ADVANCE:'GOODS'))return {error:'Назначение не соответствует основанию оплаты.'} as const;
    if (row.basis != null && !['ORDER','DEBT','ADVANCE'].includes(String(row.basis))) return { error: 'Неизвестное основание оплаты.' } as const;
    const ref = typeof row.orderRef === "string" ? row.orderRef.trim() : "";
    const debt = row.basis === 'DEBT' || advance;
    const supplier = typeof row.supplierPartner === 'string' ? row.supplierPartner.trim() : '';
    const order = debt ? (supplierNames.includes(supplier)
      ? normalizeSupplierOrder({ref: `debt:${supplier}`, supplier_partner: supplier, manager: managerName}) : undefined) : allowed.get(ref);
    const rowKey = debt ? `debt:${supplier}` : ref;
    if (!order || seen.has(rowKey)) return { error: "В списке есть недоступная или повторяющаяся оплата." } as const;
    if (!debt && !['order','prepayment'].includes(buyerOrderPurpose(order, supplierBalances?.bySupplier[order.supplierPartner]))) return {error:'Заказ не предлагается для новой оплаты: долга нет или расчёты на сверке. Обновите список.'} as const;
    if (debt && ref) return {error:'Оплата поставщику без заказа не должна содержать ссылку на заказ.'} as const;
    if (debt && !advance && supplierPosition(supplierBalances?.bySupplier[supplier]) !== 'debt') return { error: 'Долг поставщику отсутствует или находится на сверке. Обновите данные.' } as const;
    seen.add(rowKey);
    const method = typeof row.paymentMethod === "string" ? row.paymentMethod : "";
    const checked = validatePaymentPlan({
      paymentPurpose: advance ? SUPPLIER_ADVANCE : 'GOODS',
      supplierPartner: order.supplierPartner,
      supplierCounterparty: debt ? '' : order.supplierCounterparty,
      orderRefs: debt ? [] : [order.ref],
      orderNumbers: debt ? [] : [order.number],
      plannedDate: payload.plannedDate,
      plannedAmount: row.plannedAmount,
      condition: row.condition,
      paymentMethod: method,
      currency: method === "USDT" ? "USDT" : "RUB",
      foreignAmount: row.foreignAmount,
      exchangeRate: row.exchangeRate,
      fundingSource: row.fundingSource,
    }, debt);
    return checked.ok ? { order, data: checked.data } as const : { error: `${order.number || order.supplierPartner}: ${checked.errors.join(" ")}` } as const;
  });
  const error = checkedRows.find((row) => "error" in row);
  if (error && "error" in error) return Response.json({ error: error.error }, { status: 400 });
  // Use supplier identity resolved from 1C above, not the submitted label.
  const mixedSuppliers = mixedPaymentBasisSuppliers(checkedRows.flatMap(row =>
    'data' in row && row.data ? [{ supplierPartner: row.data.supplierPartner,
      basis: row.data.orderRefs.length ? 'ORDER' as const : 'DEBT' as const }] : []));
  if (mixedSuppliers.length) return Response.json({ error: mixedPaymentBasisMessage(mixedSuppliers) }, { status: 409 });
  const needsUsdtRate = checkedRows.some((row) => "data" in row && row.data && !row.data.plannedAmount && row.data.paymentMethod === "USDT" && Boolean(row.data.foreignAmount));
  const rateReference = needsUsdtRate ? await getLatestProcurementUsdtRate(expenseRequestMoscowCalendarDate(new Date())) : null;
  if (needsUsdtRate && !rateReference?.rate) return Response.json({ error: "Курс пока недоступен. Укажите примерную сумму в рублях." }, { status: 400,headers:{'X-Portal-Activity-Failure':'rate'} });
  for (const row of checkedRows) if ('data' in row && row.data && !row.data.plannedAmount && row.data.paymentMethod === 'USDT') {
    row.data.plannedAmount = plannedFxRubles(row.data.foreignAmount, rateReference?.rate);
    row.data.exchangeRate = rateReference?.rate ?? null;
    if (!row.data.plannedAmount) return Response.json({error:'Проверьте сумму и курс.'},{status:400});
  }
  const planningRows = checkedRows.flatMap(row => 'data' in row && row.data?.orderRefs.length ? [row.order] : []);
  const fundingRequests=checkedRows.flatMap(row=>'data' in row&&row.data?[row.data]:[]);
  const [planningError, fundingBalance] = await Promise.all([
    planningSubmissionError(planningRows, checkedRows.flatMap(row => 'data' in row && row.data?.orderRefs.length
    ? [{ refs: row.data.orderRefs, amount: row.data.plannedAmount || Number(row.data.foreignAmount) * Number(rateReference?.rate), condition: row.data.condition }] : []), verified => {
      for (const row of checkedRows) if ('data' in row && row.data) row.data.condition = reviewRequestCondition(verified.filter(order => row.data!.orderRefs.includes(order.ref)), row.data.condition);
    }, source), readFundingBalance(fundingRequests),
  ]);
  if (planningError) return Response.json({ error: planningError }, { status: 409 });

  // All independent checks above have completed before entering the write lock.
  phase = 'save';
  const plans = await prisma.$transaction(async (tx) => {
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(73106241)`;
    await assertFundingBalance(tx,fundingRequests,fundingBalance,debtEvidence);
    {
      const existing = await tx.supplierPaymentPlan.findMany({ where: { status: { in: ACTIVE_PAYMENT_STATUSES } } });
      const currentEvidence = new Map(debtEvidence);
      if ('versions' in debtEvidence && debtEvidence.versions instanceof Map) {
        for (const plan of existing) {
          if (debtEvidence.versions.get(plan.id) !== plan.updatedAt.toISOString()) currentEvidence.delete(plan.id);
        }
      }
      for (const row of checkedRows) {
        if ('data' in row && row.data && !row.data.orderRefs.length && debtRequestConflict(existing, row.data.supplierPartner, currentEvidence, row.data.plannedDate)) {
          throw new Error('DEBT_REQUEST_EXISTS');
        }
      }
      const requests = checkedRows.flatMap(row => 'data' in row && row.data ? [{ supplierPartner: row.data.supplierPartner, orderRefs: row.data.orderRefs, plannedDate: row.data.plannedDate }] : []);
      if (planningRequestOverlap(requests, existing, currentEvidence)) throw new Error('DEBT_REQUEST_EXISTS');
    }
    const created = [];
    let notificationKey = "";
    for (const row of checkedRows) {
      if (!("data" in row) || !row.data) continue;
      const data = row.data;
      const plannedAmount = data.plannedAmount || (data.foreignAmount && rateReference?.rate ? data.foreignAmount * rateReference.rate : null);
      if (!plannedAmount) continue;
      const plan = await tx.supplierPaymentPlan.create({
        data: {
          planCode: buildPaymentPlanCode(),
          managerUserId: user.id,
          paymentPurpose: data.paymentPurpose,
          supplierPartner: data.supplierPartner,
          supplierCounterparty: data.supplierCounterparty,
          orderRefs: data.orderRefs,
          orderNumbers: data.orderNumbers,
          plannedDate: new Date(`${data.plannedDate}T00:00:00.000Z`),
          plannedAmount: new Prisma.Decimal(plannedAmount),
          condition: data.condition,
          paymentMethod: data.paymentMethod,
          fundingSource: data.fundingSource,
          currency: data.currency,
          foreignAmount: data.foreignAmount == null ? null : new Prisma.Decimal(data.foreignAmount),
          exchangeRate: data.exchangeRate == null && data.paymentMethod === 'USDT' && !data.plannedAmount
            ? new Prisma.Decimal(rateReference!.rate!)
            : data.exchangeRate == null ? null : new Prisma.Decimal(data.exchangeRate),
          commissionAmount: null,
          exchangerName: "",
          supplierConfirmation: "",
        },
      });
      const planEvent = await tx.supplierPaymentPlanEvent.create({
        data: {
          planId: plan.id,
          actorUserId: actor.id,
          action: "SUBMITTED",
          snapshot: jsonValue(plan),
        },
      });
      notificationKey ||= planEvent.id;
      created.push(plan);
    }
    await notifyAdminsAboutProcurementPlans({
      db: tx,
      eventKey: `procurement-payment-batch:${notificationKey}:submitted`,
      action: "SUBMITTED",
      managerName: actor.name,
      plans: created,
    });
    return created;
  }).catch(error => {
    if (error instanceof Error && error.message === 'DEBT_REQUEST_EXISTS') return null;
    throw error;
  });
  if (!plans) return Response.json({ error: 'Эта оплата уже включена в незавершённую заявку по заказу или долгу поставщика. Измените существующую заявку или дождитесь подтверждения оплаты.' }, { status: 409,headers:{'X-Portal-Activity-Failure':'duplicate'} });
  return Response.json({ plans: jsonValue(plans) }, { status: 201,headers:{'X-Portal-Activity-Ref':plans[0].id} });
  } catch (error) {
    if(error instanceof Error&&/^[А-ЯЁ]/.test(error.message))return Response.json({error:error.message},{status:409});
    // Do not expose Prisma messages: they can include submitted data and SQL.
    const code = error instanceof Prisma.PrismaClientKnownRequestError ? error.code : 'UNKNOWN';
    console.error('procurement_batch_failed', {phase, code});
    if (phase === 'save' && code === 'P2004') return Response.json({
      error: 'Не удалось сохранить заявку: база не приняла данные. Заявка не создана. Обратитесь к администратору.',
    }, {status: 503});
    if (phase === 'save') return Response.json({
      error: 'Не удалось подтвердить сохранение заявки. Проверьте календарь перед повторной отправкой. Если заявки нет, обратитесь к администратору.',
    }, {status: 503});
    return Response.json({ error: 'Не удалось проверить данные 1С или подтвердить сохранение. Проверьте календарь перед повторной отправкой.' }, { status: 503,headers:{'X-Portal-Activity-Failure':'source'} });
  }
}
