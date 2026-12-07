import type {DayPreparation} from './procurement-day-preparation';
import { createHash } from 'node:crypto';
import { isDeepStrictEqual } from 'node:util';
import { Prisma } from '@prisma/client';
import type { ProcurementPaymentEvidence } from './procurement-currency-payment-evidence';

export type EvidenceContinuityPlan = {
  id: string; updatedAt: Date; oneCCashEvidence: unknown;
  [key: string]: unknown;
};
export type PaymentEvidenceView = ProcurementPaymentEvidence & {
  verification: 'current' | 'last-confirmed' | 'unavailable';
  verifiedAt?: string;
  lastPreparation?: DayPreparation;
  preparationVerifiedAt?: string;
};
const object = (value: unknown): Record<string, any> => value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, any> : {};

/** Financial display continuity only. Never authorize matching, reserves,
 * notifications, manual expense linking or financial writes from this cache.
 * Document storage may reference already observed exact payment IDs; it cannot
 * change reconciliation, payment amounts or completion. */
export function paymentEvidenceIdentity(plan: EvidenceContinuityPlan) {
  const meta = object(plan.oneCCashEvidence);
  return createHash('sha256').update(JSON.stringify([
    plan.id, plan.planCode, plan.managerUserId, plan.supplierPartner, plan.supplierCounterparty,
    plan.orderRefs, String(plan.plannedAmount), plan.paymentMethod, plan.currency,
    String(plan.foreignAmount ?? ''), plan.plannedDate, plan.createdAt, plan.status,
    meta.paymentMatchFrom, meta.pendingRevision, meta.manualRubleLinks, meta.completion,
    ...(meta.confirmedSupplierPayments?.length ? [meta.confirmedSupplierPayments.map((p: {ref:string;fingerprint:string}) => [p.ref,p.fingerprint])] : []),
  ])).digest('hex');
}

type Saved = { version: 1; identity: string; readStartedAt: string; verifiedAt: string; evidence: ProcurementPaymentEvidence; preparation?:DayPreparation; preparationVerifiedAt?:string };
export function savedPaymentEvidence(plan: EvidenceContinuityPlan): Saved | null {
  const s = object(plan.oneCCashEvidence).lastCompletePaymentView;
  if (!s || s.version !== 1 || s.identity !== paymentEvidenceIdentity(plan) ||
      !Number.isFinite(Date.parse(s.readStartedAt)) || !Number.isFinite(Date.parse(s.verifiedAt)) ||
      !s.evidence || typeof s.evidence.state !== 'string' ||
      !Number.isFinite(s.evidence.issuedAmount) || !Array.isArray(s.evidence.cashOrders) ||
      !Array.isArray(s.evidence.currencyPayments)) return null;
  const prep=s.preparation;
  const validPreparation=prep?.id===plan.id && typeof prep.amount==='number' && Number.isFinite(prep.amount) && prep.amount>=0
    && ['cash','bank','wallet','unknown'].includes(prep.route) && Number.isFinite(Date.parse(s.preparationVerifiedAt||''));
  return {...s,preparation:validPreparation?prep:undefined,preparationVerifiedAt:validPreparation?s.preparationVerifiedAt:undefined};
}

export function paymentEvidenceView(plan: EvidenceContinuityPlan, current: ProcurementPaymentEvidence,
  complete: boolean, verifiedAt: string): PaymentEvidenceView {
  if (complete) return { ...current, verification: 'current', verifiedAt };
  const saved = savedPaymentEvidence(plan);
  if (saved) {
    // An old permission to collect cash must never remain actionable.
    const { collection, ...evidence } = saved.evidence;
    return { ...evidence, verification: 'last-confirmed', verifiedAt: saved.verifiedAt, ...(saved.preparation&&saved.preparationVerifiedAt?{lastPreparation:saved.preparation,preparationVerifiedAt:saved.preparationVerifiedAt}:{}) };
  }
  return { ...current, paymentReviewReasons: undefined, state: 'SOURCE_UNAVAILABLE', issuedAmount: 0, paidAmount: 0,
    paidForeignAmount: 0, cashOrders: [], currencyPayments: [], collection: undefined,
    verification: 'unavailable' };
}

/** Compare-and-swap prevents clobbering revisions/manual links/concurrent reads.
 * Successful complete empty reads are saved too: cancelled payments must not revive.
 * Incomplete reads NEVER persist or replace a confirmed snapshot. */
export async function preservePaymentEvidenceViews(plans: EvidenceContinuityPlan[],
  evidence: Map<string, ProcurementPaymentEvidence>, complete: boolean, readStartedAt: Date,
  store: { updateMany(args: any): Promise<unknown> }, now = new Date(), options: { persist?: boolean; deferred?: ReadonlySet<string>; preparation?:ReadonlyMap<string,DayPreparation> } = {}) {
  const verifiedAt = now.toISOString();
  const views = new Map<string, PaymentEvidenceView>();
  for (const plan of plans) {
    const current = evidence.get(plan.id);
    if (!current) continue;
    const saved = savedPaymentEvidence(plan);
    const superseded = options.deferred?.has(plan.id) || !!saved && Date.parse(saved.readStartedAt) > readStartedAt.getTime();
    // Transfer verification is independent of supplier-payment verification.
    // Retain labelled previous evidence during its outage; a complete negative
    // transfer read removes it, so reversals do not revive from the cache.
    if(current.qrFunding?.state==='unavailable'&&saved?.evidence.qrFunding?.state==='confirmed')current.qrFunding={...saved.evidence.qrFunding,lastConfirmed:true};
    views.set(plan.id, paymentEvidenceView(plan, current, complete && !superseded, verifiedAt));
    if (options.persist === false || !complete || superseded) continue;
    const { collection, ...withoutCollection } = current;
    const snapshot = JSON.parse(JSON.stringify(withoutCollection)) as ProcurementPaymentEvidence;
    const currentPreparation=options.preparation?.get(plan.id);
    const preparation=currentPreparation?.amount!=null?currentPreparation:saved?.preparation;
    const preparationVerifiedAt=currentPreparation?.amount!=null?verifiedAt:saved?.preparationVerifiedAt;
    // PostgreSQL jsonb normalizes object-key order; compare JSON values, not text.
    if (saved && isDeepStrictEqual(saved.evidence, snapshot) && isDeepStrictEqual(saved.preparation,preparation) &&
        now.getTime() - Date.parse(saved.verifiedAt) < 5 * 60_000) continue;
    try {
      await store.updateMany({ where: { id: plan.id, updatedAt: plan.updatedAt,
          oneCCashEvidence: { equals: plan.oneCCashEvidence ?? Prisma.AnyNull } },
        // A presentation refresh is not a business edit: preserve version quotes
        // used by revision/completion dialogs. JSON CAS also guards cache races.
        data: { updatedAt: plan.updatedAt, oneCCashEvidence: { ...object(plan.oneCCashEvidence), lastCompletePaymentView: {
          version: 1, identity: paymentEvidenceIdentity(plan), readStartedAt: readStartedAt.toISOString(),
          verifiedAt, evidence: snapshot, ...(preparation&&preparationVerifiedAt?{preparation,preparationVerifiedAt}:{}),
        } } } });
    } catch {
      // A cache-write failure must not change fresh business evidence. A later
      // outage will be shown as unavailable, never manufactured as unpaid.
    }
  }
  return views;
}
