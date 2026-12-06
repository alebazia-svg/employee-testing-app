import { FILM_TRAINEE_NAME } from './payroll-trainee';
import { MUHAMED_PAYROLL_NAME } from './payroll-payment-breakdown';
import type { paymentCardSummary } from './payroll-payment-summary';
import { cashPayrollAccrualMinor, nextPayrollDate, type buildEmployeePaymentPlan, type PayrollPlanInput } from './payroll-upcoming-plan';

export const PAYROLL_SETTLEMENT_TOLERANCE_MINOR = 30_000;

export type PayrollSettlementDetail = {
  name: string;
  approvedMinor: number;
  postedMinor: number;
  paidMinor: number;
  final: boolean;
  needsReview: boolean;
};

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
  const mariannaPosting = accrual.name === 'Атабиева Марианна' && accrual.salaryType === 'fixed_salary'
    && period >= '2026-09' && single?.kind === 'workdays' && single.date === nextPayrollDate(period, 1)
    && single.amountMinor === approvedMinor ? single.amountMinor / 100 : null;
  const posted = summary.monthly?.accrued ?? fullSinglePosting ?? maratPosting ?? mariannaPosting ?? (components === null ? null : components / 100) ?? monthly ?? (second !== undefined || first !== undefined
    ? (first ?? 0) + (second ?? 0) : summary.accruedInOneC);
  if (posted === null) return null;
  const postedMinor = Math.round(posted * 100);
  // A posting on the 1st represents the full month only where the plan
  // actually schedules full salary on that date.
  const final = summary.monthly != null || fullSinglePosting !== null || maratPosting !== null || mariannaPosting !== null || components !== null || monthly !== null || Boolean(plan && !plan.display.other && (
    plan.display.second && second !== undefined && (!plan.display.first || first !== undefined)
    || plan.display.first && !plan.display.second && first !== undefined && (plan.firstPaysFullSalary || postedMinor === approvedMinor)
  ));
  return {
    name: accrual.name, approvedMinor, postedMinor, paidMinor: Math.round(summary.periodPaid * 100), final,
    needsReview: final && Math.abs(approvedMinor - postedMinor) > PAYROLL_SETTLEMENT_TOLERANCE_MINOR,
  };
}
