import { payrollPayoutForSlot, type buildEmployeePaymentPlan } from './payroll-upcoming-plan';

export const payrollRolloverDate = '2026-12-17';
export type PayrollRolloverScenario = 'debt' | 'paid' | 'closed' | 'changed';

export function parsePayrollRolloverScenario(value: unknown): PayrollRolloverScenario | undefined {
  return value === 'debt' || value === 'paid' || value === 'closed' || value === 'changed' ? value : undefined;
}

/** Presentation only: project an issue of the still payable installments. */
export function projectFullyPaidPlan(plan: ReturnType<typeof buildEmployeePaymentPlan>) {
  const first = plan.display.first ? payrollPayoutForSlot(plan, 'first') : 0;
  const second = plan.display.second ? payrollPayoutForSlot(plan, 'second') : 0;
  const other = plan.display.other ? payrollPayoutForSlot(plan, 'other') : 0;
  if (plan.reasons.length || first === null || second === null || other === null) return { plan, addedMinor: 0 };
  return {
    plan: {
      ...plan, remaining: { first: 0, second: 0, other: 0 },
      firstPaid: plan.firstPaid + first, secondPaid: plan.secondPaid + second,
      otherDatePaid: plan.otherDatePaid + other, otherPaid: plan.otherPaid + other,
    },
    addedMinor: first + second + other,
  };
}
