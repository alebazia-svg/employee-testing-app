import { readFileSync } from 'node:fs';
import { payrollFeatureState } from './payroll-features';

export function payrollSettlementPreviewEnabled() {
  return process.env.NODE_ENV === 'development' && process.env.PAYROLL_SETTLEMENT_PREVIEW === '1';
}

/** Only the local rehearsal has a replaceable calendar. */
export function payrollLocalAutoCloseEnabled() {
  return payrollSettlementPreviewEnabled() && process.env.PAYROLL_AUTO_CLOSE_LOCAL === '1';
}

export function payrollSettlementToday() {
  if (payrollLocalAutoCloseEnabled()) {
    const clock = process.env.PAYROLL_AUTO_CLOSE_PREVIEW_CLOCK;
    const date = clock ? readFileSync(clock, 'utf8').trim() : process.env.PAYROLL_AUTO_CLOSE_PREVIEW_DATE;
    if (date && /^20\d{2}-\d{2}-\d{2}$/.test(date)) return date;
  }
  return new Intl.DateTimeFormat('sv-SE', { timeZone: 'Europe/Moscow' }).format(new Date());
}

export function payrollSettlementReviewEnabled() {
  const configured = process.env.PAYROLL_SETTLEMENT_REVIEW_ENABLED;
  return payrollSettlementPreviewEnabled() || (configured === undefined
    ? process.env.NODE_ENV === 'production' : configured === '1');
}

export function payrollSettlementRulesEnabled(period: string) {
  return period >= '2026-09' && payrollSettlementReviewEnabled();
}

export function payrollAutomaticClosureEnabled() {
  const configured = process.env.PAYROLL_SETTLEMENT_AUTOCLOSE_ENABLED;
  return payrollLocalAutoCloseEnabled()
    || payrollSettlementReviewEnabled() && (configured === undefined
      ? process.env.NODE_ENV === 'production' && payrollFeatureState().draftsEnabled
      : configured === '1');
}
