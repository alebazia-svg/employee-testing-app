import type { PayrollCashRead } from './payroll-one-c-payments';
import { payrollPaymentBreakdown } from './payroll-payment-breakdown';

export const ZALINA_AGREEMENT_NAME = 'Ахобекова Залина';
const ZALINA_AGREEMENT_REF = '55161477-dada-11ea-971d-0025901e48ee';
export const ZALINA_FIRST_ISSUE_DATE = '2026-12-01';
export const ZALINA_ADVANCE_MINOR = 2_500_000;
export const ZALINA_ISSUE_LIMIT = 3;

export function zalinaAgreementPart(document: PayrollCashRead['documents'][number]) {
  if (!document.identityConfirmed || document.employeeRef.toLowerCase() !== ZALINA_AGREEMENT_REF
    || document.documentDate < ZALINA_FIRST_ISSUE_DATE) return null;
  const [year, month] = document.documentDate.split('-').map(Number);
  const period = new Date(Date.UTC(year, month - 2, 1)).toISOString().slice(0, 7);
  const part = payrollPaymentBreakdown(document, true);
  const agreementPeriod = part && part.period >= '2026-11'
    && (document.advancePeriod ? part.period <= period : part.period === period);
  return agreementPeriod && Math.round(part.advance * 100) === ZALINA_ADVANCE_MINOR ? part : null;
}

// A month's separate or mixed posted expense proves a single installment.
// Duplicate candidate documents for the same month require review.
export function readZalinaAgreement(cash: PayrollCashRead) {
  const keysByPeriod = new Map<string, Set<string>>();
  const uncertain = new Set<string>();
  for (const document of cash.documents) {
    const isZalina = document.employeeRef.toLowerCase() === ZALINA_AGREEMENT_REF
      || document.employeeName.trim() === ZALINA_AGREEMENT_NAME;
    if (isZalina && document.documentDate >= ZALINA_FIRST_ISSUE_DATE
        && document.documentDate.endsWith('-01') && (!document.identityConfirmed
          || (!document.advancePeriod && Math.round(document.amount * 100) === ZALINA_ADVANCE_MINOR))) {
      const [year, month] = document.documentDate.split('-').map(Number);
      uncertain.add(new Date(Date.UTC(year, month - 2, 1)).toISOString().slice(0, 7));
    }
    const part = zalinaAgreementPart(document);
    if (!part) continue;
    const keys = keysByPeriod.get(part.period) ?? new Set<string>();
    keys.add(document.key);
    keysByPeriod.set(part.period, keys);
  }
  return {
    issuedPeriods: [...keysByPeriod].filter(([, keys]) => keys.size === 1).map(([period]) => period).sort(),
    ambiguousPeriods: [...new Set([...uncertain, ...[...keysByPeriod].filter(([, keys]) => keys.size > 1).map(([period]) => period)])].sort(),
  };
}

export type ZalinaAgreementRead = ReturnType<typeof readZalinaAgreement>;
