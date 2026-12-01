export const PAYROLL_CONTROL_RECHECK_MS = 5 * 60 * 1000;

export function shouldRecheckPayrollControl(input: {
  hasFinalPayroll: boolean;
  stale: boolean;
  period: string;
  currentPeriod: string;
  finalReconciled?: boolean;
}) {
  if (input.hasFinalPayroll || input.period > input.currentPeriod) return false;
  return input.stale || (input.period < input.currentPeriod && !input.finalReconciled);
}
