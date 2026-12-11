import {readSharedPaymentDisplayState} from '@/lib/procurement-shared-payment-display';
import { paymentDisplayStatus } from '@/lib/procurement-pending-verification';
import {calculateDayPreparation} from '@/lib/procurement-day-preparation';
import { confirmedPayments } from '@/lib/procurement-confirmed-payment';
import { AdminProcurementUpdate } from "./AdminProcurementStream";
import { type AdminPlans, sameAdminPlanVersions } from "@/lib/procurement-admin-plans";
import { preservePaymentEvidenceViews } from '@/lib/procurement-evidence-continuity';
import {readQrFunding,attachQrFunding} from '@/lib/procurement-qr-funding-source';

import { prisma } from "@/lib/prisma";
import { calculateOrderPlanning } from "@/lib/procurement-payment-control";
import { matchProcurementPaymentEvidence } from "@/lib/procurement-currency-payment-evidence";
import { paymentTimestamp, uniqueSupplierPayments } from "@/lib/procurement-ruble-payment-evidence";
import { manualPaymentLinks, samePaymentSupplier } from "@/lib/procurement-manual-payment-links";
import { paymentCompletion, COMPLETED_WITHOUT_TOPUP } from '@/lib/procurement-payment-completion';
import { ProcurementUnlinkedPayments } from "@/components/ProcurementUnlinkedPayments";
import {attachRequestOrderLinks} from '@/lib/procurement-request-payment-link';
import { readPaymentRevision, paymentMatchCreatedAt } from "@/lib/procurement-plan-revision";
import { isFinishedPaymentState } from '@/lib/procurement-small-remainder';
import { ProcurementRevisionReview } from "@/components/ProcurementRevisionReview";
import {
  fetchSupplierOrderFinance,
  normalizeManagerName,
  ordersRequiringPayment,
} from "@/lib/procurement-payment-source";

import { getProcurementBalances } from "@/lib/procurement-currency-balance";
import { expenseRequestMoscowCalendarDate } from "@/lib/expense-request-source";
import { getLatestProcurementUsdtRate } from "@/lib/procurement-usdt-rate";
import { fetchSupplierSettlements, summarizeSupplierSettlements } from "@/lib/procurement-supplier-settlements";
import { procurementOrderCommentText } from "@/lib/procurement-order-comment";

import { buildAdminProcurementForecast, type AdminForecastInput } from '@/lib/procurement-admin-forecast';

export async function AdminProcurementLive({ initialPlans, generation }: { initialPlans: AdminPlans; generation: string }) {
  try {
    return await readLive(initialPlans, generation);
  } catch {
    return <AdminProcurementUpdate generation={generation} failed />;
  }
}

async function readLive(initialPlans: AdminPlans, generation: string) {
  const { snapshot: shared, coveragePending } = await readSharedPaymentDisplayState(initialPlans);
  const evidenceReadStartedAt = shared ? new Date(shared.checkedAt) : new Date();
  const todayKey = expenseRequestMoscowCalendarDate(new Date());
  const plansQuery = Promise.resolve(initialPlans);
  const qrFundingPromise=readQrFunding(initialPlans.map(p=>({...p,plannedAmount:Number(p.plannedAmount),createdAt:paymentMatchCreatedAt(p),hasPendingRevision:!!readPaymentRevision(p.oneCCashEvidence)})),todayKey);
  const [plansResult, managersResult, ordersResult, settlementsResult, requestsResult, balancesResult, rateResult, currencyPaymentsResult] =
    await Promise.allSettled([
      plansQuery,
      prisma.user.findMany({
        where: { portalArea: "PROCUREMENT" },
        select: { name: true, oneCManagerName: true },
      }),
      fetchSupplierOrderFinance(),
      fetchSupplierSettlements(),
      shared ? Promise.resolve(shared.requests) : Promise.reject(Error("PAYMENT_DISPLAY_UNAVAILABLE")),
      getProcurementBalances(todayKey),
      getLatestProcurementUsdtRate(todayKey),
      shared ? Promise.resolve(shared.payments) : Promise.reject(Error("PAYMENT_DISPLAY_UNAVAILABLE")),
    ]);
  const plans = plansResult.status === "fulfilled" ? plansResult.value : [];
  const procurementManagers =
    managersResult.status === "fulfilled" ? managersResult.value : [];
  const warnings: string[] = [];
  if (plansResult.status === "rejected") warnings.push("сохранённые планы");
  const ordersSource =
    ordersResult.status === "fulfilled" ? ordersResult.value : null;
  if (!ordersSource) warnings.push("заказы поставщикам");
  else if (!ordersSource.complete) warnings.push("неполная выгрузка заказов");
  const requestSource =
    requestsResult.status === "fulfilled" ? requestsResult.value : null;
  if (!requestSource && !coveragePending) warnings.push("расходные кассовые ордера");
  else if (requestSource && !requestSource.complete) warnings.push("неполная выгрузка РКО");
  const requests = requestSource?.rows || [];
  const currencySource = currencyPaymentsResult.status === "fulfilled" ? currencyPaymentsResult.value : null;
  if (!currencySource && !coveragePending) warnings.push("оплаты поставщикам");
  else if (currencySource && !currencySource.complete) warnings.push("неполная выгрузка оплат поставщикам");
  else if (currencySource && !currencySource.rubPaymentsSupported) warnings.push("для сверки рублёвых оплат требуется обновление API 1С");
  const paymentEvidence = matchProcurementPaymentEvidence(
    plans.map((plan) => ({
      id: plan.id,
      planCode: plan.planCode,
      supplierPartner: plan.supplierPartner,
      supplierCounterparty: plan.supplierCounterparty,
      orderRefs: Array.isArray(plan.orderRefs) ? plan.orderRefs.map(String) : [],
      plannedAmount: Number(plan.plannedAmount),
      paymentMethod: plan.paymentMethod,
      paymentPurpose: plan.paymentPurpose,
      foreignAmount: plan.foreignAmount == null ? null : Number(plan.foreignAmount),
      managerName: plan.manager.oneCManagerName || plan.manager.name,
      plannedDate: plan.plannedDate.toISOString(),
      createdAt: paymentMatchCreatedAt(plan),
      status: plan.status,
      currency: plan.currency,
      hasPendingRevision: Boolean(readPaymentRevision(plan.oneCCashEvidence)),
      oneCCashEvidence: plan.oneCCashEvidence,
      manualRubleLinks: manualPaymentLinks(plan.oneCCashEvidence),
      completedPaymentRefs: paymentCompletion(plan.oneCCashEvidence)?.paymentRefs,
    })),
    requests,
    currencySource?.complete ? currencySource.payments : [],
    currencySource?.conversions || [],
    { allowSmallRemainder: plansResult.status === 'fulfilled' && requestSource?.complete === true && currencySource?.complete === true && currencySource.rubPaymentsSupported === true },
  );
  const evidenceComplete = plansResult.status === 'fulfilled' && requestSource?.complete === true &&
    currencySource?.complete === true && currencySource.rubPaymentsSupported === true;
  attachQrFunding(paymentEvidence,await qrFundingPromise);
  const wallet = balancesResult.status==='fulfilled'?balancesResult.value.usdt:null;
  const preparation = calculateDayPreparation(plans.map(plan=>({...plan,plannedDate:plan.plannedDate.toISOString(),plannedAmount:Number(plan.plannedAmount),foreignAmount:plan.foreignAmount==null?null:Number(plan.foreignAmount),exchangeRate:plan.exchangeRate==null?null:Number(plan.exchangeRate),commissionAmount:plan.commissionAmount==null?null:Number(plan.commissionAmount),evidence:{...paymentEvidence.get(plan.id)!,verification:'current'}})),{balance:wallet?.balance??null,current:!!wallet&&!wallet.error&&!!wallet.checkedAt&&expenseRequestMoscowCalendarDate(new Date(wallet.checkedAt))===todayKey},evidenceComplete);
  const displayEvidence = await preservePaymentEvidenceViews(plans, paymentEvidence, evidenceComplete,
    evidenceReadStartedAt, prisma.supplierPaymentPlan, evidenceReadStartedAt, {preparation});
  const serialized = plans.map((plan) => ({
    ...JSON.parse(JSON.stringify(plan)), status:paymentDisplayStatus(plan.status),
    evidence: paymentEvidence.get(plan.id)!,
  }));
  if (!requestSource?.complete || !currencySource?.complete || currencySource.rubPaymentsSupported !== true) {
    for (const row of paymentEvidence.values()) delete row.collection;
  }
  const matchedRefs = new Set(
    serialized
      .flatMap((plan) =>
        plan.evidence.cashOrders.map((order: { ref: string }) => order.ref),
      )
      .filter(Boolean),
  );
  const managerNames = new Set(
    procurementManagers.map((manager) =>
      normalizeManagerName(manager.oneCManagerName || manager.name),
    ),
  );
  const scopedOrders = ordersSource
    ? ordersRequiringPayment(ordersSource.rows).filter((order) => managerNames.has(normalizeManagerName(order.manager)))
    : [];
  const managerOrders = ordersSource
    ? ordersSource.rows.filter((order) => managerNames.has(normalizeManagerName(order.manager)))
    : [];
  const managerOrderByRef = new Map(managerOrders.map((order) => [order.ref, order]));
  const plansWithOrderContext = serialized.map((plan) => ({
    ...plan,
    orderContext: (plan.orderRefs as string[]).flatMap((ref) => {
      const order = managerOrderByRef.get(ref);
      const comment = procurementOrderCommentText(order?.orderComment || "");
      return order && comment
        ? [{ number: order.number || "без номера", text: comment }]
        : [];
    }),
  }));
  const settlementSummary = settlementsResult.status === "fulfilled"
    ? summarizeSupplierSettlements(
        settlementsResult.value.rows,
        managerOrders.map((order) => order.supplierPartner || order.supplierCounterparty).filter(Boolean),
      )
    : null;
  if (settlementsResult.status === "rejected") warnings.push("взаиморасчёты с поставщиками");
  else if (!settlementsResult.value.complete || settlementSummary?.unsupportedCurrencyRows) warnings.push("неполные взаиморасчёты с поставщиками");
  const planEvidenceById = new Map(serialized.map((plan) => [plan.id, plan.evidence]));
  const planningRows = calculateOrderPlanning(scopedOrders, plans.map((plan) => ({
    orderRefs: plan.orderRefs as string[],
    plannedAmount: Number(plan.plannedAmount),
    status: plan.status,
    issuedAmount: planEvidenceById.get(plan.id)?.state === "MISMATCH" ? 0 : Number(planEvidenceById.get(plan.id)?.issuedAmount || 0) + Number(planEvidenceById.get(plan.id)?.paidAmount || 0),
  })));
  const unplannedOrderCount = ordersSource ? planningRows.filter((order) => order.unplannedAmount > 0.009).length : null;
  const orderPaymentGapTotal = ordersSource ? scopedOrders.reduce((sum, order) => sum + Number(order.orderPaymentGap || 0), 0) : null;
  const supplierDebtTotal = settlementSummary?.debtTotal ?? null;
  const unplannedCashCount = requestSource
    ? requests
        .filter((request) =>
          managerNames.has(
            normalizeManagerName(request.requested_by?.name || ""),
          ),
        )
        .flatMap((request) => request.linked_cash_expense_orders?.rows || [])
        .filter(
          (order) =>
            order.posted === true &&
            order.deletion_mark !== true &&
            order.ref &&
            !matchedRefs.has(order.ref),
        ).length
    : null;
  const usdtBalance =
    balancesResult.status === "fulfilled"
      ? balancesResult.value.usdt
      : {
          balance: null,
          checkedAt: "",
          sourceLabel: "1С · Касса USDT",
          error: "USDT_BALANCE_UNAVAILABLE",
        };
  if (usdtBalance.error) warnings.push("остаток кассы USDT");
  const accountableBalance =
    balancesResult.status === "fulfilled"
      ? balancesResult.value.accountable
      : { balance: null, checkedAt: "", sourceLabel: "1С · Касса Подотчетника", error: "ACCOUNTABLE_BALANCE_UNAVAILABLE" };
  if (accountableBalance.error) warnings.push("остаток кассы подотчётника");
  const usdtRateReference = rateResult.status === "fulfilled" ? rateResult.value : undefined;
  if (!usdtRateReference?.rate) warnings.push("курс последней конвертации USDT");
  const forecastInput: AdminForecastInput = {
    todayKey, plansComplete: plansResult.status === 'fulfilled' && plansWithOrderContext.every(p => !p.evidence.paymentReviewReasons?.length), ordersComplete: ordersSource?.complete === true,
    plansWithOrderContext: plansWithOrderContext.filter(p => !p.evidence.paymentReviewReasons?.length).map(({id,status,supplierPartner,paymentMethod,plannedDate,plannedAmount,foreignAmount,oneCCashEvidence,evidence}) => ({id,status,supplierPartner,paymentMethod,plannedDate,plannedAmount,foreignAmount,oneCCashEvidence,evidence:{state:evidence.state,issuedAmount:evidence.issuedAmount,paidAmount:evidence.paidAmount,remainingAmount:evidence.remainingAmount,remainingForeignAmount:evidence.remainingForeignAmount,paymentAmountNeedsConfirmation:evidence.paymentAmountNeedsConfirmation}})),
    scopedOrders: scopedOrders.map(({supplierPartner,supplierCounterparty,orderPaymentGap})=>({supplierPartner,supplierCounterparty,orderPaymentGap})),
    managerOrders: managerOrders.map(({supplierPartner,supplierCounterparty})=>({supplierPartner,supplierCounterparty})),
    usdtBalance:{balance:usdtBalance.balance}, accountableBalance:{balance:accountableBalance.balance}, usdtRateReference,
  };
  const manualLinksForDisplay = plans.filter(plan => plan.status !== COMPLETED_WITHOUT_TOPUP).flatMap((plan) =>
    manualPaymentLinks(plan.oneCCashEvidence).map((link) => {
      const payment = [...(paymentEvidence.get(plan.id)?.cashOrders || []), ...(paymentEvidence.get(plan.id)?.currencyPayments || [])]
        .find(order => order.ref === link.ref);
      return {
        planId: plan.id, ref: link.ref,
        label: `${plan.supplierPartner} · ${plan.planCode}${payment ? ` · РКО ${payment.number}` : ''}`,
        confirmed: Boolean(payment),
      };
    }));
  const reviewLinks = plans.flatMap(plan => {
    const storedLinks = confirmedPayments(plan.oneCCashEvidence);
    return (paymentEvidence.get(plan.id)?.paymentReviewReasons || []).map(issue => ({
      ref: issue.ref, planId: plan.id, label: plan.supplierPartner + ' · ' + plan.planCode,
      reason: issue.message, confirmed: false, canUnlink: storedLinks.some(link => link.ref === issue.ref),
      automaticFingerprint: storedLinks.find(link => link.ref === issue.ref)?.fingerprint,
    }));
  });
  const latestPlans = await prisma.supplierPaymentPlan.findMany({ select: { id: true, updatedAt: true } });
  if (!sameAdminPlanVersions(initialPlans, latestPlans)) return <AdminProcurementUpdate generation={generation} failed />;
  const displayComplete = evidenceComplete && [...displayEvidence.values()].every(view => view.verification === 'current');
  const lastCheckedAt = [...displayEvidence.values()].flatMap(view => view.verifiedAt ? [view.verifiedAt] : []).sort()[0] || '';
  const reviewPayments = uniqueSupplierPayments(attachRequestOrderLinks(currencySource?.complete ? currencySource.payments : [], requestsResult.status === 'fulfilled' ? requestsResult.value.rows : []))
            .filter((payment) => ['РУБ', 'RUB', 'USDT'].includes(payment.documentCurrency) && payment.posted && !payment.deleted && payment.documentAmount > 0 &&
              plans.some((plan) => plan.status === 'APPROVED' && samePaymentSupplier(plan, payment) && plan.createdAt.getTime() <= paymentTimestamp(payment.date) &&
                !isFinishedPaymentState(paymentEvidence.get(plan.id)?.state)) &&
              ![...paymentEvidence.values()].some((item) => [...item.cashOrders, ...item.currencyPayments].some((order) => order.ref === payment.ref)) &&
              !plans.some((plan) => [...manualPaymentLinks(plan.oneCCashEvidence), ...confirmedPayments(plan.oneCCashEvidence)].some(link => link.ref.toLowerCase() === payment.ref.toLowerCase())))
            .slice().reverse();
  const linkPlans = plans.map((plan) => ({ id: plan.id, supplierPartner: plan.supplierPartner, paymentPurpose: plan.paymentPurpose,
            supplierCounterparty: plan.supplierCounterparty, orderRefs: Array.isArray(plan.orderRefs) ? plan.orderRefs.map(String) : [], orderNumbers: Array.isArray(plan.orderNumbers) ? plan.orderNumbers.map(String) : [],
            updatedAt: plan.updatedAt.toISOString(), creditedRubles: (paymentEvidence.get(plan.id)?.issuedAmount ?? 0) + (paymentEvidence.get(plan.id)?.paidAmount ?? 0), remaining: paymentEvidence.get(plan.id)?.remainingAmount || 0, remainingForeign: paymentEvidence.get(plan.id)?.remainingForeignAmount ?? null, status: plan.status, paymentMethod: plan.paymentMethod, hasPendingRevision: Boolean(readPaymentRevision(plan.oneCCashEvidence)) }));
  const inlineOwners = new Map<string, string>();
  for (const payment of reviewPayments) {
    const candidates = linkPlans.filter(plan => plan.status === 'APPROVED' &&
      plan.remaining > 0 && samePaymentSupplier(plan, payment));
    if (['RUB', 'РУБ'].includes(payment.documentCurrency) && candidates.length === 1 &&
        candidates[0].paymentMethod === 'CASH' && !candidates[0].hasPendingRevision &&
        plans.some(plan => plan.id === candidates[0].id && plan.createdAt.getTime() <= paymentTimestamp(payment.date)) &&
        !paymentEvidence.get(candidates[0].id)?.paymentReviewReasons?.length) {
      inlineOwners.set(payment.ref, candidates[0].id);
    }
  }
  const paymentCardActions = displayComplete ? Object.fromEntries(linkPlans.flatMap(plan => {
    const payments = reviewPayments.filter(payment => inlineOwners.get(payment.ref) === plan.id);
    if (!payments.length) return [];
    return [[plan.id, <ProcurementUnlinkedPayments inline payments={payments} plans={[plan]} linked={[]}
      allowSmallExcess={currencySource?.rubPaymentsSupported === true} />]];
  })) : undefined;
  const paymentHistoryActions = displayComplete ? Object.fromEntries(linkPlans.flatMap(plan => {
    const linked = manualLinksForDisplay.filter(link => link.planId === plan.id && link.confirmed);
    return linked.length ? [[plan.id, <ProcurementUnlinkedPayments inline view="history" payments={[]} plans={[]} linked={linked} />]] : [];
  })) : undefined;
  return (
        <AdminProcurementUpdate generation={generation} refreshState={displayComplete ? "ready" : "error"}
          revisionCount={plans.filter(plan=>readPaymentRevision(plan.oneCCashEvidence)).length}
          revisionReview={<ProcurementRevisionReview items={plans.flatMap(plan => {const revision=readPaymentRevision(plan.oneCCashEvidence);return revision ? [{id:plan.id,supplierPartner:plan.supplierPartner,revision}] : [];})} />}
          paymentLinks={displayComplete ? <ProcurementUnlinkedPayments
          allowSmallExcess={currencySource?.rubPaymentsSupported === true}
          payments={reviewPayments.filter(payment => !inlineOwners.has(payment.ref))}
          plans={linkPlans}
          linked={[...manualLinksForDisplay.filter(link => !link.confirmed), ...reviewLinks]}
        /> : null}
          paymentCardActions={paymentCardActions}
          paymentHistoryActions={paymentHistoryActions}
          initialPlans={plansWithOrderContext.map(plan => ({ ...plan, evidence: displayEvidence.get(plan.id)! }))}
          sourceCheckedAt={displayComplete && shared ? shared.checkedAt : lastCheckedAt}
          missingOrderRefs={currencySource?.missingOrderRefs}
          sourceWarnings={warnings}
          paymentCoveragePending={coveragePending}
          unplannedOrderCount={unplannedOrderCount}
          openOrderCount={ordersSource ? scopedOrders.length : null}
          orderPaymentGapTotal={orderPaymentGapTotal}
          unplannedCashCount={unplannedCashCount}
          supplierDebtTotal={supplierDebtTotal}
          usdtBalance={usdtBalance}
          accountableBalance={accountableBalance}
          usdtRateReference={usdtRateReference}
          todayKey={todayKey}
          forecastInput={forecastInput}
          {...buildAdminProcurementForecast(forecastInput, null)}
        />
  );
}
