import { FILM_TRAINEE_NAME } from './payroll-trainee';
import { MUHAMED_PAYROLL_NAME } from './payroll-payment-breakdown';
import { payrollEmployees } from './payroll-calculation-engine';
import type { paymentCardSummary } from './payroll-payment-summary';
import { cashPayrollAccrualMinor, nextPayrollDate, type buildEmployeePaymentPlan, type PayrollPlanInput } from './payroll-upcoming-plan';

export const PAYROLL_SETTLEMENT_TOLERANCE_MINOR = 100_000;
export const PAYROLL_PAYOUT_TOLERANCE_MINOR = 10_000;

export type PayrollSettlementDetail = {
  name: string;
  approvedMinor: number;
  savedApprovedMinor?: number;
  postedMinor: number;
  paidMinor: number;
  payoutDifferenceMinor?: number;
  final: boolean;
  needsReview: boolean;
};

export function payrollPayoutWithinTolerance(detail: PayrollSettlementDetail | null) {
  const difference = detail?.payoutDifferenceMinor;
  return Boolean(detail?.final && detail.paidMinor > 0
    && difference !== undefined && Math.abs(difference) <= PAYROLL_PAYOUT_TOLERANCE_MINOR);
}

export function postedPayrollRemainingMinor(detail: PayrollSettlementDetail | null, priorCreditMinor: number) {
  return detail?.final ? Math.max(0, detail.postedMinor - detail.paidMinor - priorCreditMinor) : null;
}

export function verifiedPostedPayrollRemainingMinor(detail: PayrollSettlementDetail | null, priorCreditMinor: number) {
  if (!detail || detail.needsReview || detail.paidMinor + priorCreditMinor > detail.postedMinor) return null;
  return postedPayrollRemainingMinor(detail, priorCreditMinor);
}

export function payrollSettlementDetail(accrual: Omit<PayrollPlanInput, 'documents'>,
  summary: NonNullable<ReturnType<typeof paymentCardSummary>>, plan: ReturnType<typeof buildEmployeePaymentPlan> | null, period: string): PayrollSettlementDetail | null {
  if (!summary.reconciliationComplete || !summary.carriedReceiptsMatched || plan?.reasons.length
    || summary.postedComponents?.conflicting) return null;
  const first = summary.postedFirstPayout.amount ?? summary.postedInstallments?.amounts.first;
  const second = summary.postedInstallments?.amounts.second;
  const monthly = summary.hasMonthlyPosting ? summary.accruedInOneC : null;
  const approvedMinor = cashPayrollAccrualMinor(accrual);
  // Daily-rate and fixed salaries have their own agreed bases. A percent
  // posting on those accounts can reflect a different payment period.
  const components = accrual.salaryType === 'purchase_daily' || accrual.salaryType === 'fixed_salary'
    ? null : summary.postedComponents?.amountMinor ?? null;
  const single = summary.postedComponents?.single;
  const paidMinor = Math.round(summary.periodPaid * 100);
  const septemberPosting = period === '2026-09' && single?.date === nextPayrollDate(period, 1) && (
    single.kind === 'workdays' && accrual.salaryType === 'fixed_salary'
      && (accrual.name === 'Улубиев Марат' || accrual.name === 'Даудова Татьяна' || accrual.name === 'Жамбекова Саида')
      && single.amountMinor === approvedMinor && paidMinor === approvedMinor
    || single.kind === 'commissions' && accrual.name === FILM_TRAINEE_NAME
      && Math.abs(single.amountMinor - approvedMinor) <= PAYROLL_SETTLEMENT_TOLERANCE_MINOR
      && Math.abs(single.amountMinor - paidMinor) <= PAYROLL_PAYOUT_TOLERANCE_MINOR
  ) ? single.amountMinor / 100 : null;
  // October's confirmed documents used the component label for the entire cash salary.
  const fullSinglePosting = period === '2026-10' && single && (
    accrual.name === MUHAMED_PAYROLL_NAME && accrual.salaryType === 'purchase_daily' && single.kind === 'workdays'
      && single.date === '2026-10-16' && single.amountMinor === approvedMinor
    || accrual.name === FILM_TRAINEE_NAME && single.kind === 'commissions' && single.date === nextPayrollDate(period, 1)
    || accrual.name === 'Кумахова Диана' && single.kind === 'commissions' && single.date === nextPayrollDate(period, 16)
    || accrual.salaryType === 'fixed_salary' && single.kind === 'workdays' && single.date === nextPayrollDate(period, 1)
      && (accrual.name === 'Даудова Татьяна' || accrual.name === 'Жамбекова Саида')
  ) ? single.amountMinor / 100 : null;
  const maratPosting = accrual.name === 'Улубиев Марат' && accrual.salaryType === 'fixed_salary' && period >= '2026-10'
    ? single?.kind === 'workdays' ? single.amountMinor / 100
      : summary.accruedInOneC === null && first !== undefined && Math.round(first * 100) === approvedMinor ? first : null
    : null;
  const marianna = payrollEmployees['Атабиева Марианна'];
  const fixedSalaryAgreement = marianna.salaryChange;
  const agreedMinor = Math.round((fixedSalaryAgreement?.amount ?? 0) * 100);
  const mariannaCorrection = accrual.approvedAccrual === true && accrual.name === marianna.name && accrual.salaryType === 'fixed_salary'
    && Boolean(fixedSalaryAgreement && period >= fixedSalaryAgreement.from)
    && accrual.grossPay === marianna.salary && accrual.fixedDeduction === 0 && accrual.advance === 0
    && (monthly === fixedSalaryAgreement?.amount
      || single?.kind === 'workdays' && single.date === nextPayrollDate(period, 1) && single.amountMinor === agreedMinor)
    && Math.round(summary.periodPaid * 100) === agreedMinor;
  const effectiveApprovedMinor = mariannaCorrection ? agreedMinor : approvedMinor;
  const mariannaPosting = accrual.name === marianna.name && accrual.salaryType === 'fixed_salary'
    && Boolean(fixedSalaryAgreement && period >= fixedSalaryAgreement.from)
    && single?.kind === 'workdays' && single.date === nextPayrollDate(period, 1)
    && single.amountMinor === effectiveApprovedMinor ? single.amountMinor / 100 : null;
  const posted = summary.monthly?.accrued ?? septemberPosting ?? fullSinglePosting ?? maratPosting ?? mariannaPosting ?? (components === null ? null : components / 100) ?? monthly ?? (second !== undefined || first !== undefined
    ? (first ?? 0) + (second ?? 0) : summary.accruedInOneC);
  if (posted === null) return null;
  const postedMinor = Math.round(posted * 100);
  // A posting on the 1st represents the full month only where the plan
  // actually schedules full salary on that date.
  const final = summary.monthly != null || septemberPosting !== null || fullSinglePosting !== null || maratPosting !== null || mariannaPosting !== null || components !== null || monthly !== null || Boolean(plan && !plan.display.other && (
    plan.display.second && second !== undefined && (!plan.display.first || first !== undefined)
    || plan.display.first && !plan.display.second && first !== undefined && (plan.firstPaysFullSalary || postedMinor === approvedMinor)
  ));
  return {
    name: accrual.name, approvedMinor: effectiveApprovedMinor, postedMinor, paidMinor, final,
    ...(final ? { payoutDifferenceMinor: postedMinor - paidMinor - summary.priorCreditMinor } : {}),
    ...(mariannaCorrection ? { savedApprovedMinor: approvedMinor } : {}),
    needsReview: final && Math.abs(effectiveApprovedMinor - postedMinor) > PAYROLL_SETTLEMENT_TOLERANCE_MINOR,
  };
}
