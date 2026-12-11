import 'server-only';

import type { AdminPlans } from './procurement-admin-plans';
import { matchProcurementPaymentEvidence } from './procurement-currency-payment-evidence';
import { retainDisplayConfirmations } from './procurement-confirmed-payment-server';
import { paymentCompletion } from './procurement-payment-completion';
import { paymentMatchCreatedAt, readPaymentRevision } from './procurement-plan-revision';
import type { PaymentConfirmation } from './procurement-confirmed-payment';
import { createHash } from 'node:crypto';
import { readBuyerDisplay, writeBuyerDisplay } from './procurement-buyer-display-cache';
import { expenseRequestMoscowDayEnd, fetchExpenseRequestSnapshot } from './expense-request-source';
import { fetchSupplierCurrencyPaymentSnapshot } from './procurement-currency-payment-source';
import { paymentEvidenceFrom } from './procurement-ruble-payment-evidence';
import { confirmedHeaderOrderRefs } from './procurement-confirmed-payment';
import { manualPaymentLinks } from './procurement-manual-payment-links';
import { INTAKE_WAITING, INTAKE_RETURNED } from './procurement-pending-verification';

const scope = 'all-procurement-payment-sources-v1';
export const COMPLETE_PAYMENT_REFRESH_MS = 15 * 60_000;
// Allow one timer tick of scheduling overhead. Old records remain visible via
// per-request last-confirmed evidence, with the original verification date.
const DISPLAY_MAX_AGE_MS = 20 * 60_000;
type Plan = NonNullable<Parameters<typeof fetchSupplierCurrencyPaymentSnapshot>[0]['plans']>[number] & {
  id: string;
  status: string;
  createdAt: Date;
  updatedAt: Date;
};
type PaymentSources = {
  identity: string;
  coverageIdentity?: string;
  checkedAt: string;
  requests: Awaited<ReturnType<typeof fetchExpenseRequestSnapshot>>;
  payments: Awaited<ReturnType<typeof fetchSupplierCurrencyPaymentSnapshot>>;
};

function paymentSourceInputs(allPlans: Plan[], now: Date) {
  // Requests waiting for verification cannot claim any outgoing payment.
  // They must not invalidate both calendars each time a draft is submitted.
  const plans = allPlans.filter(plan => ![INTAKE_WAITING, INTAKE_RETURNED].includes(plan.status));
  const to = expenseRequestMoscowDayEnd(now);
  const from = paymentEvidenceFrom(plans, new Date(to.getTime() - 31 * 86400_000));
  const ordered = [...plans].sort((a,b) => a.id.localeCompare(b.id));
  const lookup = (plan: Plan) => [
    plan.orderRefs, plan.supplierPartner, plan.supplierCounterparty, plan.paymentPurpose,
    manualPaymentLinks(plan.oneCCashEvidence), confirmedHeaderOrderRefs(plan.oneCCashEvidence),
  ];
  const range = [from.toISOString(), to.toISOString()];
  const legacyIdentity = createHash('sha256').update(JSON.stringify([
    ...range, ordered.map(plan => [plan.id, plan.updatedAt.toISOString(), ...lookup(plan)]),
  ])).digest('hex');
  // The cache stores source rows. Each caller matches them against the current
  // portal requests. Approval can change a request without changing what 1C was asked for.
  const scopes = [...new Set(ordered.map(plan => JSON.stringify(lookup(plan))))].sort();
  const coverageIdentity = createHash('sha256').update(JSON.stringify([...range, scopes])).digest('hex');
  return { plans, from, to, legacyIdentity, coverageIdentity };
}

/** For calendars and navigation only. Approval always reads 1C independently. */
export async function readSharedPaymentDisplayState(plans: Plan[], now = new Date()) {
  const { legacyIdentity, coverageIdentity } = paymentSourceInputs(plans, now);
  const saved = await readBuyerDisplay<PaymentSources>(scope, 'payment-sources');
  const data = saved?.data;
  const age = data ? now.getTime() - Date.parse(data.checkedAt) : NaN;
  if (!data || !Number.isFinite(age) || age < -60_000 || age > DISPLAY_MAX_AGE_MS
    || data.requests?.complete !== true || data.payments?.complete !== true
    || data.payments.rubPaymentsSupported !== true || !Array.isArray(data.requests.rows)
    || !Array.isArray(data.payments.payments) || !Array.isArray(data.payments.conversions)) {
    return { snapshot: null, coveragePending: false };
  }
  const covered = data.coverageIdentity ? data.coverageIdentity === coverageIdentity : data.identity === legacyIdentity;
  // Never reuse raw rows across coverage changes: the global matcher must see
  // all eligible claims before assigning a payment. Keep per-request views instead.
  return { snapshot: covered ? data : null, coveragePending: !covered };
}

export async function readSharedPaymentDisplay(plans: Plan[], now = new Date()) {
  return (await readSharedPaymentDisplayState(plans, now)).snapshot;
}

/** Only the existing single-instance planning worker runs the full source read. */
export async function refreshSharedPaymentDisplay(allPlans: AdminPlans, startedAt: Date, signal?: AbortSignal) {
  const { plans, from, to } = paymentSourceInputs(allPlans, startedAt);
  const [requestRead, paymentRead] = await Promise.allSettled([
    fetchExpenseRequestSnapshot({ from, to, includeHistory: true, historyConcurrency: 2, signal }),
    fetchSupplierCurrencyPaymentSnapshot({ from, to, plans, signal }),
  ]);
  signal?.throwIfAborted();
  if (requestRead.status==='rejected') throw requestRead.reason;
  if (paymentRead.status==='rejected') throw paymentRead.reason;
  const requests = requestRead.value;
  const payments = paymentRead.value;
  if (!requests.complete || !payments.complete || !payments.rubPaymentsSupported) throw Error('PAYMENT_DISPLAY_INCOMPLETE');
  const confirmations: PaymentConfirmation[] = [];
  const evidencePlans = allPlans.map(p => ({ ...p, hasPendingRevision: Boolean(readPaymentRevision(p.oneCCashEvidence)), completedPaymentRefs: paymentCompletion(p.oneCCashEvidence)?.paymentRefs, orderRefs: Array.isArray(p.orderRefs) ? p.orderRefs.map(String) : [], plannedAmount: Number(p.plannedAmount), foreignAmount: p.foreignAmount == null ? null : Number(p.foreignAmount), plannedDate: p.plannedDate.toISOString(), createdAt: paymentMatchCreatedAt(p), managerName: p.manager.oneCManagerName || p.manager.name, manualRubleLinks: manualPaymentLinks(p.oneCCashEvidence) }));
  matchProcurementPaymentEvidence(evidencePlans, requests.rows, payments.payments, payments.conversions, {
    confirmations, allowSmallRemainder: true,
  });
  const retained = await retainDisplayConfirmations(allPlans, confirmations, startedAt);
  if (retained.deferred?.size) throw Error('PAYMENT_CONFIRMATIONS_SUPERSEDED');
  // Newly retained links were proved by this same complete read.
  const published = paymentSourceInputs(retained.plans, startedAt);
  const checkedAt = new Date().toISOString();
  await writeBuyerDisplay(scope, 'payment-sources', { identity: published.legacyIdentity, coverageIdentity: published.coverageIdentity, requests, payments, checkedAt }, startedAt.getTime());
  const confirmed = await readBuyerDisplay<PaymentSources>(scope, 'payment-sources');
  if (confirmed?.data.checkedAt !== checkedAt) throw Error('PAYMENT_DISPLAY_SAVE_FAILED');
}
