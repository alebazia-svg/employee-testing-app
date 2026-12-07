/** Reception is not approval, a payment or proof of a supplier balance. */
export const PENDING_VERIFICATION_LABEL = 'Проверка 1С не завершена';
export type PendingVerification = { version: 1; receivedAt: string; sourceCheckedAt: string; requestKey: string; fingerprint: string };
export function pendingVerification(value: unknown): PendingVerification | null {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null;
  const pending = (value as { pendingSourceVerification?: PendingVerification }).pendingSourceVerification;
  return pending?.version === 1 && Number.isFinite(Date.parse(pending.receivedAt))
    && typeof pending.requestKey === 'string' && typeof pending.fingerprint === 'string' ? pending : null;
}
export function completeSourceVerification(value: unknown, now = new Date()) {
  const previous = value && typeof value === 'object' && !Array.isArray(value) ? value : {};
  return { ...previous, pendingSourceVerification: null, sourceVerifiedAt: now.toISOString() };
}

// Old portal versions only approve SUBMITTED and only edit SUBMITTED or
// NEEDS_CHANGES. Keep unchecked requests outside those authorization states.
export const INTAKE_WAITING = 'PENDING_SOURCE_VERIFICATION';
export const INTAKE_RETURNED = 'PENDING_SOURCE_CORRECTION';
export const ACTIVE_PAYMENT_STATUSES = ['SUBMITTED', 'APPROVED', 'NEEDS_CHANGES', INTAKE_WAITING, INTAKE_RETURNED];
export const EDITABLE_PAYMENT_STATUSES = ['SUBMITTED', 'NEEDS_CHANGES', INTAKE_WAITING, INTAKE_RETURNED];

export function paymentDisplayStatus(status: string) {
  if (status === INTAKE_WAITING) return 'SUBMITTED';
  if (status === INTAKE_RETURNED) return 'NEEDS_CHANGES';
  return status;
}
