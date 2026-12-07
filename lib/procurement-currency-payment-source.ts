import 'server-only';
import { createHash, randomUUID } from 'node:crypto';
import { createInFlightRead } from './procurement-inflight-read';

import { readOneCRuntimeEnv } from '@/lib/one-c-env';
import { expenseRequestMoscowCalendarDate } from '@/lib/expense-request-source';
import {attachSettlementOrderLinks} from './procurement-settlement-payment-link';
import { parseOneCDateTime } from './one-c-date';
import { attachRegisterPaymentBasis } from './procurement-register-payment-basis';
import { hasConfirmedPaymentBasis } from './procurement-payment-basis';
import { confirmedHeaderOrderRefs, paymentKey } from './procurement-confirmed-payment';
import {manualPaymentLinks} from './procurement-manual-payment-links';

export type SupplierCurrencyPaymentRow = {
  ref: string;
  date: string;
  number: string;
  posted: boolean;
  deleted: boolean;
  documentAmount: number;
  documentCurrency: string;
  baseDocumentRef: string;
  settlementOrderRef?: string;
  settlementOrderRefs?: string[];
  requestOrderRef?: string;
  verifiedHeaderOrderRef?: string;
  settlementAmount?: number;
  settlementCurrency?: string;
  settlementMovementsCount?: number;
  cashbox?: string;
  supplier?: string;
  counterparty?: string;
  contract?: string;
  registerContractBasis?: { versionToken: string; contracts: { ref: string; name: string }[] };
};

export type CurrencyConversionRow = {
  date: string;
  posted: boolean;
  deleted: boolean;
  currency: string;
  conversionCurrency: string;
  conversionRate: number;
  linkedCashbox: string;
};

type RawRow = Record<string, unknown>;
const text = (value: unknown) => typeof value === 'string' ? value.trim() : '';
const amount = (value: unknown) => Number.isFinite(Number(value)) ? Number(value) : 0;

class MissingSupplierOrder extends Error {}

const readInFlight = createInFlightRead<Record<string, unknown>>();
async function fetchOneCJson(endpoint: string, query: URLSearchParams, timeoutMs: number, budget?: {id:string;signal:AbortSignal}) {
  const env = readOneCRuntimeEnv();
  if (!env.baseUrl || !env.user || !env.password) throw new Error('CURRENCY_PAYMENT_SOURCE_UNCONFIGURED');
  const key = createHash('sha256').update(JSON.stringify([env.baseUrl, env.user, env.password, endpoint, query.toString(), timeoutMs, budget?.id])).digest('hex');
  return readInFlight(key, async () => {
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const response = await fetch(`${env.baseUrl}/${endpoint}?${query}`, {
      headers: {
        Accept: 'application/json',
        Authorization: `Basic ${Buffer.from(`${env.user}:${env.password}`, 'utf8').toString('base64')}`,
      },
      cache: 'no-store',
      signal: budget ? AbortSignal.any([controller.signal, budget.signal]) : controller.signal,
    });
    const payload = await response.json() as Record<string, unknown>;
    // Only the native exact-order lookup can confirm that an order is absent.
    if (endpoint === 'supplier-settlements' && query.get('detail') === 'document-evidence' &&
        response.status === 404 && payload.ok === false && payload.error === 'order_not_found' &&
        payload.write_operations === false) throw new MissingSupplierOrder();
    if (!response.ok || payload.ok === false) throw new Error(`CURRENCY_PAYMENT_SOURCE_HTTP_${response.status}`);
    return payload;
  } catch (error) {
    if (error instanceof DOMException && error.name === 'AbortError') throw new Error('CURRENCY_PAYMENT_SOURCE_TIMEOUT');
    throw error;
  } finally {
    clearTimeout(timeout);
  }
  });
}

// Wait for every already-started call before handing the source to another job.
async function finishBatch<T extends readonly unknown[]>(calls: T): Promise<{ -readonly [K in keyof T]: Awaited<T[K]> }> {
  const values = await Promise.allSettled(calls);
  return values.map(value => {
    if (value.status==='rejected') throw value.reason;
    return value.value;
  }) as { -readonly [K in keyof T]: Awaited<T[K]> };
}

export async function fetchSupplierCurrencyPaymentSnapshot(input: { from: Date; to: Date; timeoutMs?: number; signal?: AbortSignal; plans?: {orderRefs:unknown;supplierPartner:string;supplierCounterparty?:string;paymentPurpose?:string;oneCCashEvidence?:unknown}[] }) {
  const cancellation=new AbortController();
  try {
  const budget = { id: randomUUID(), signal: AbortSignal.any([cancellation.signal,AbortSignal.timeout(45_000)]) };
  const read = (endpoint:string, query:URLSearchParams, timeout:number) => {
    input.signal?.throwIfAborted();
    budget.signal.throwIfAborted();
    return fetchOneCJson(endpoint, query, timeout, budget);
  };
  const common = {
    date_from: expenseRequestMoscowCalendarDate(input.from),
    date_to: expenseRequestMoscowCalendarDate(input.to),
    limit: '1000',
  };
  const [paymentPayload, conversionPayload, rubPayload] = await finishBatch([
    read('supplier-currency-payment-diagnostics', new URLSearchParams(common), input.timeoutMs ?? 15_000),
    read('currency-exchange-diagnostics', new URLSearchParams({ ...common, counterparty_search: 'Обменник' }), input.timeoutMs ?? 15_000),
    read('currency-cash-costing-plan', new URLSearchParams({ ...common, currency: 'руб' }), input.timeoutMs ?? 15_000),
  ]);
  if (!Array.isArray(paymentPayload.rows) || !Array.isArray(conversionPayload.cash_expense_orders) || !Array.isArray(rubPayload.events)) {
    throw new Error('CURRENCY_PAYMENT_SOURCE_SHAPE_MISMATCH');
  }
  const rawPayments = Array.isArray(paymentPayload.rows) ? paymentPayload.rows as RawRow[] : [];
  const rawConversions = Array.isArray(conversionPayload.cash_expense_orders)
    ? conversionPayload.cash_expense_orders as RawRow[] : [];
  const payments: SupplierCurrencyPaymentRow[] = rawPayments.flatMap((row) => {
    const ref = text(row.ref);
    const valid = ref && typeof row.posted === 'boolean' && typeof row.deleted === 'boolean' &&
      typeof row.document_amount === 'number' && Number.isFinite(row.document_amount) &&
      text(row.document_currency) && text(row.date);
    return valid ? [{
      ref,
      date: text(row.date),
      number: text(row.number),
      posted: row.posted === true,
      deleted: row.deleted === true,
      documentAmount: amount(row.document_amount),
      documentCurrency: text(row.document_currency).toUpperCase(),
      baseDocumentRef: text(row.base_document_ref).toLowerCase(),
      settlementAmount: typeof row.settlement_amount === 'number' ? row.settlement_amount : undefined,
      settlementCurrency: text(row.settlement_currency),
      settlementMovementsCount: typeof row.settlement_movements_count === 'number' ? row.settlement_movements_count : undefined,
      cashbox: text(row.cashbox),
      supplier: text(row.supplier_partner),
      counterparty: text(row.supplier_counterparty),
      contract: text(row.contract),
    }] : [];
  });
  const conversions: CurrencyConversionRow[] = rawConversions.map((row) => ({
    date: text(row.date),
    posted: row.posted === true,
    deleted: row.deleted === true,
    currency: text(row.currency).toUpperCase(),
    conversionCurrency: text(row.conversion_currency).toUpperCase(),
    conversionRate: amount(row.conversion_rate),
    linkedCashbox: text(row.linked_cashbox),
  }));
  // Existing GET filters to posted supplier RKOs. Ignore costing estimates:
  // for RUB only the original document amount and exact basis are evidence.
  const rawRub = (rubPayload.events as RawRow[]).filter((row) => row.event_type === 'supplier_payment');
  const rubPayments: SupplierCurrencyPaymentRow[] = rawRub.flatMap((row) =>
    text(row.ref) && text(row.date) && typeof row.currency_amount === 'number' && Number.isFinite(row.currency_amount)
      ? [{ ref: text(row.ref), number: text(row.number), date: text(row.date),
        posted: true, deleted: false, documentCurrency: 'РУБ', documentAmount: row.currency_amount,
        baseDocumentRef: text(row.base_document_ref).toLowerCase(), cashbox: text(row.cashbox),
        supplier: text(row.partner), counterparty: text(row.counterparty), contract: text(row.contract) }]
      : []);
  const missingOrderRefs = new Set<string>();
  let combined=[...payments,...rubPayments];
  // Verify order anchors for settlement matching and retained payment identities.
  // This supplements, rather than replaces, the original document fingerprint.
  if(input.plans?.length){
    const now=new Date(),from=input.from;
    const day=(offset:number)=>expenseRequestMoscowCalendarDate(new Date(now.getTime()-offset*86400000));
    const normalize=(s:string)=>s.trim().toLocaleLowerCase('ru').replaceAll('ё','е').replace(/\s+/g,' ');
    const debtNames=new Set(input.plans.filter(p=>Array.isArray(p.orderRefs)&&!p.orderRefs.length).map(p=>normalize(p.supplierPartner)));
    // Read the exact RKO register first. A verified contract can prove a debt
    // payment without searching every historical order of that supplier. Explicit
    // portal order anchors are still read below for global one-to-one allocation.
    // This cache lasts for THIS read only; saving never uses an old snapshot.
    const basisProofs=new Map<string,Record<string,unknown>>();
    const readBasis=async(payment:SupplierCurrencyPaymentRow)=>{
      let proof=basisProofs.get(payment.ref);
      if(!proof){
        proof=await read('supplier-settlements',new URLSearchParams({
          detail:'payment-basis',payment_ref:payment.ref,supplier_search:payment.supplier||'',limit:'1000',
          date_from:expenseRequestMoscowCalendarDate(parseOneCDateTime(payment.date)!),
          date_to:expenseRequestMoscowCalendarDate(parseOneCDateTime(payment.date)!),
        }),input.timeoutMs??15000);
        basisProofs.set(payment.ref,proof);
      }
      return attachRegisterPaymentBasis(payment,proof,new Date());
    };
    const manuallyLinkedRefs = new Set(input.plans.flatMap(plan =>
      manualPaymentLinks(plan.oneCCashEvidence).map(link => link.ref.trim().toLowerCase())));
    const contractCandidates=combined.filter(p=>p.posted&&!p.deleted&&['РУБ','RUB'].includes(p.documentCurrency)&&
      debtNames.has(normalize(p.supplier||''))&&!hasConfirmedPaymentBasis(p)&&
      // Preserve the old proof path for this exact manual link. Other payments
      // from the same supplier still need their own register proof.
      !manuallyLinkedRefs.has(p.ref.trim().toLowerCase())&&
      (parseOneCDateTime(p.date)?.getTime()||0)>=from.getTime());
    if(contractCandidates.length>100)throw Error('PAYMENT_BASIS_SCOPE_LIMIT');
    const checkedContracts=new Map<SupplierCurrencyPaymentRow,SupplierCurrencyPaymentRow>();
    for(let i=0;i<contractCandidates.length;i+=4){
      await finishBatch(contractCandidates.slice(i,i+4).map(async p=>checkedContracts.set(p,await readBasis(p))));
    }
    combined=combined.map(p=>checkedContracts.get(p)||p);
    const withoutBasis=combined.filter(p=>(!p.baseDocumentRef || debtNames.has(normalize(p.supplier||''))) && p.posted && !p.deleted && ['РУБ','RUB','USDT'].includes(p.documentCurrency) && (parseOneCDateTime(p.date)?.getTime() || 0)>=from.getTime());
    const names=new Set(withoutBasis.map(p=>normalize(p.supplier||'')));
    const refs=[...new Set(input.plans.filter(p=>names.has(normalize(p.supplierPartner))).flatMap(p=>Array.isArray(p.orderRefs)?p.orderRefs.filter((r):r is string=>typeof r==='string'&&/^[a-f0-9-]{36}$/i.test(r)):[]))];
    // Orderless debt requests still need a native basis. Discover recent order
    // anchors for their supplier, then verify the whole RKO via register rows.
    // The catalogue is only a search aid: absence never proves no relationship.
    const debtSuppliers=new Set(input.plans.filter(p=>Array.isArray(p.orderRefs)&&!p.orderRefs.length&&
      withoutBasis.some(row=>!hasConfirmedPaymentBasis(row)&&normalize(row.supplier||'')===normalize(p.supplierPartner)))
      .map(p=>normalize(p.supplierPartner)));
    if(debtSuppliers.size){
      const catalogue=await read('supplier-order-finance-control',new URLSearchParams({limit:'1000',catalogue_days:'90'}),input.timeoutMs??15000);
      if(!Array.isArray(catalogue.request_orders))throw Error('SETTLEMENT_LINK_CATALOGUE_SHAPE');
      for(const order of catalogue.request_orders as RawRow[]){
        const ref=text(order.ref);
        if(debtSuppliers.has(normalize(text(order.supplier_partner)))&&/^[a-f0-9-]{36}$/i.test(ref)&&!refs.includes(ref))refs.push(ref);
      }
    }
    // A confirmed header must be rechecked even after its order leaves the
    // catalogue. These extra reads only verify the original RKO/order pair.
    const retainedPairs = new Set(input.plans.flatMap(plan =>
      confirmedHeaderOrderRefs(plan.oneCCashEvidence).map(pair => JSON.stringify(pair)),
    ));
    const retainedOrders = new Map<string, Set<string>>();
    const discoveryRefs = new Set(refs);
    for (const payment of combined) {
      const ref = paymentKey(payment.ref);
      const orderRef = payment.baseDocumentRef;
      if (!payment.posted || payment.deleted || discoveryRefs.has(orderRef) ||
          !retainedPairs.has(JSON.stringify([ref, orderRef]))) continue;
      const payments = retainedOrders.get(orderRef) ?? new Set<string>();
      payments.add(ref);
      retainedOrders.set(orderRef, payments);
    }
    refs.push(...retainedOrders.keys());
    // Keep the existing order and payment limits. Document windows are read
    // four at a time and bounded per order and by the overall deadline.
    if(refs.length>100)throw Error('SETTLEMENT_LINK_SCOPE_LIMIT');
    const details:Record<string,any>[]=[];
    const headerDetails: Record<string,any>[] = [];
    const orderWindows = new Map<string, number>();
    const detailWindow=async(order_ref:string,offset:number)=>{
      const count = (orderWindows.get(order_ref) || 0) + 1;
      if(count > 120)throw Error('SETTLEMENT_LINK_HISTORY_LIMIT');
      orderWindows.set(order_ref, count);
      const detail=await read('supplier-settlements',new URLSearchParams({detail:'document-evidence',order_ref,date_from:day(offset+30),date_to:day(offset),limit:'1000'}),input.timeoutMs??15000);
      if(!Array.isArray(detail.order)||detail.order.length!==1||detail.order[0]?.order_ref!==order_ref)throw Error('SETTLEMENT_LINK_ORDER_MISMATCH');
      // Historical movement windows have a historical as_of. Validate them at
      // that date; current posted RKO data remains the payment authority.
      const asOf=parseOneCDateTime(detail.as_of);
      if(!asOf||expenseRequestMoscowCalendarDate(asOf)!==day(offset))throw Error('SETTLEMENT_LINK_WINDOW_MISMATCH');
      attachSettlementOrderLinks([], [detail], offset===0?now:asOf);
      const first=Date.parse(day(offset+30)+'T00:00:00+03:00'),last=Date.parse(day(offset)+'T00:00:00+03:00')+86400000;
      if((detail.due_date_movements as any[]).some(row=>{const at=parseOneCDateTime(row.movement_date)?.getTime();return at==null||at<first||at>=last;}))throw Error('SETTLEMENT_LINK_MOVEMENT_WINDOW_MISMATCH');
      return detail;
    };
    for(let i=0;i<refs.length;i+=4){
      const batch = await finishBatch(refs.slice(i,i+4).map(async order_ref=>{
        let detail: Record<string,any>;
        try {
          detail = await detailWindow(order_ref, 0);
        } catch (error) {
          if (!(error instanceof MissingSupplierOrder)) throw error;
          missingOrderRefs.add(order_ref);
          return null;
        }
        if (retainedOrders.has(order_ref)) return detail;
        const supplier=normalize((detail.order as any[])[0].supplier_name||'');
        const today=Date.parse(day(0)+'T00:00:00+03:00');
        // Historical movements can enrich only RKOs without a header basis:
        // attachSettlementOrderLinks deliberately ignores header-based payments.
        // Keep the current order read for every explicit anchor (posted/deleted
        // and verifiedHeaderOrderRef), but do not scan unused historical periods.
        const offsets=new Set(withoutBasis.filter(p=>!p.baseDocumentRef&&normalize(p.supplier||'')===supplier).map(p=>{
          const at=parseOneCDateTime(p.date);
          return at?Math.floor((today-Date.parse(expenseRequestMoscowCalendarDate(at)+'T00:00:00+03:00'))/(31*86400000))*31:0;
        }).filter(offset=>offset>0));
        for(const offset of offsets){
          const history=await detailWindow(order_ref,offset);
          if(normalize((history.order as any[])[0].supplier_name||'')!==supplier)throw Error('SETTLEMENT_LINK_SUPPLIER_MISMATCH');
          (detail.due_date_movements as any[]).push(...history.due_date_movements as any[]);
        }
        return detail;
      }));
      for (const detail of batch) if (detail) {
        headerDetails.push(detail);
        if (!retainedOrders.has(detail.order[0].order_ref)) details.push(detail);
      }
    }
    combined=attachSettlementOrderLinks(combined,details,now);
    combined=combined.map(payment=>({...payment,verifiedHeaderOrderRef:headerDetails.some(d=>{
      const order=(d.order as any[])[0];
      const retainedPayments = retainedOrders.get(order.order_ref);
      return (!retainedPayments || retainedPayments.has(paymentKey(payment.ref))) &&
        order.posted===true&&order.deleted===false&&order.order_ref===payment.baseDocumentRef&&
        normalize(order.supplier_name||'')===normalize(payment.supplier||'');
    })?payment.baseDocumentRef:undefined}));
    combined=combined.map(payment=>{
      if(input.plans?.some(p=>p.paymentPurpose==='DELIVERY'&&normalize(p.supplierPartner)===normalize(payment.supplier||'')))return payment;
      const originalProof={...payment,registerContractBasis:undefined};
      return hasConfirmedPaymentBasis(originalProof)?originalProof:payment;
    });
    // RUB or USDT debt may be settled against a native register contract with
    // an empty header. For USDT, keep existing order proofs first and read the
    // exact RKO only if still unresolved; never infer a contract from a balance.
    const unresolved = combined.filter(p => p.posted && !p.deleted && ['РУБ', 'RUB','USDT'].includes(p.documentCurrency) &&
      debtNames.has(normalize(p.supplier || '')) && (!hasConfirmedPaymentBasis(p)||p.documentCurrency!=='USDT'&&input.plans?.some(plan=>plan.paymentPurpose==='DELIVERY'&&normalize(plan.supplierPartner)===normalize(p.supplier||''))) &&
      (parseOneCDateTime(p.date)?.getTime() || 0) >= from.getTime());
    if (unresolved.length > 100) throw new Error('PAYMENT_BASIS_SCOPE_LIMIT');
    const verified = new Map<SupplierCurrencyPaymentRow, SupplierCurrencyPaymentRow>();
    for (let i = 0; i < unresolved.length; i += 4) {
      await finishBatch(unresolved.slice(i, i + 4).map(async payment => {
        verified.set(payment, await readBasis(payment));
      }));
    }
    combined = combined.map(p => verified.get(p) || p);
  }
  return {
    missingOrderRefs: [...missingOrderRefs].sort(),
    payments: combined,
    conversions,
    checkedAt: new Date().toISOString(),
    rubPaymentsSupported: true,
    complete: [paymentPayload, conversionPayload, rubPayload].every(payload => payload.complete !== false && payload.truncated !== true &&
      (!Array.isArray(payload.source_errors) || payload.source_errors.length === 0)) &&
      payments.length === rawPayments.length && rawPayments.length < 1000 && rawConversions.length < 1000 &&
      rubPayments.length === rawRub.length && rubPayload.events.length < 1000,
  };
  } catch(error) {
    cancellation.abort();
    throw error;
  }
}

const displayReadInFlight = createInFlightRead<Awaited<ReturnType<typeof fetchSupplierCurrencyPaymentSnapshot>>>();

/** Display consumers may join an identical reconciliation that is still running.
 * No completed result is cached. Financial commands keep the fresh source above.
 * Include every source-relevant plan field, but not saved display timestamps.
 */
export function fetchSupplierCurrencyPaymentDisplaySnapshot(input: Parameters<typeof fetchSupplierCurrencyPaymentSnapshot>[0]) {
  const env = readOneCRuntimeEnv();
  const key = createHash('sha256').update(JSON.stringify([
    env.baseUrl, env.user, env.password, input.from, input.to, input.timeoutMs ?? 15_000,
    input.plans?.map(plan => [plan.orderRefs, plan.supplierPartner, plan.supplierCounterparty,
      plan.paymentPurpose, manualPaymentLinks(plan.oneCCashEvidence), confirmedHeaderOrderRefs(plan.oneCCashEvidence)]),
  ])).digest('hex');
  return displayReadInFlight(key, () => fetchSupplierCurrencyPaymentSnapshot(input));
}
