import { applyVerifiedRetailPromoPayroll, type VerifiedRetailPromoPayroll } from './payroll-retail-promo';
import { purchasePayrollAttendance } from './payroll-purchase-attendance';
import { isBelaBaseEmployee, payrollMoney } from './payroll-compensation';
import {
  agentCreditCommissionEmployee, applyAutomaticAttendanceInputs, applyBelaPercentRule,
  buildFixedPayrollRows, buildFullPayrollRow, buildPurchasePayrollRow,
  buildSalesPayrollSummaries, buildUnconfiguredPayrollRows, getPayrollManualInput,
  type BonusManagerSummary, type FixedPayrollInput, type FullPayrollRow, type PayrollAttendancePreviewResponse,
  type PayrollDirectoryUser, type PayrollEmployee, type PayrollManualInput, type PurchasePayrollInput,
} from './payroll-calculation-engine';

// Shared by the ADMIN working calculation and the private server reader.
// Transport, browser drafts, saved FINAL runs and settlement do not belong here.
export function prepareDailyPayrollInputs(input: {
  directory: Record<string, PayrollEmployee>;
  manual: Record<string, PayrollManualInput>;
  attendance: PayrollAttendancePreviewResponse | null;
  periodKey: string;
  finboxAmount: string | null;
}) {
  const manual = { ...applyAutomaticAttendanceInputs(
    Object.values(input.directory)
      .filter(employee => ['wholesale_percent', 'retail_sales_bonus', 'vl_percent', 'purchase_daily'].includes(employee.salaryType))
      .map(employee => employee.name),
    input.manual, input.attendance, input.periodKey,
  ) };
  const empty = () => ({ workedDays: '', lateCount: '', advance: '', comment: '' });
  const assistant = input.directory['Кумыков Мухаммед'];
  if (input.periodKey >= '2026-11' && (!input.attendance || input.attendance.period.periodKey !== input.periodKey)) manual['Кумыков Мухаммед'] = {
    ...(manual['Кумыков Мухаммед'] ?? empty()), workedDays: '', source: 'attendance',
  };
  if (assistant?.agreedDays !== undefined) manual[assistant.name] = {
    ...(manual[assistant.name] ?? empty()), workedDays: String(assistant.agreedDays),
  };
  manual[agentCreditCommissionEmployee] = {
    ...(manual[agentCreditCommissionEmployee] ?? empty()), agentCreditCommission: input.finboxAmount ?? '',
  };
  return manual;
}

// The open payout view shows earnings already supported by the working calculation.
// Full-month guarantees and the monthly discipline award are settled when the month closes.
export function payrollEarnedToDate(rows: FullPayrollRow[]) {
  const earned = new Map(rows.map(row => [row.manager, Math.max(0, row.grossPay
    - row.fixedSalary - row.purchaseTargetAdjustment - row.disciplineBonus - (row.minimumGuaranteeAdjustment ?? 0))]));
  const percentageBase = rows.filter(row => row.salaryRule !== 'belaPercent' && isBelaBaseEmployee(row.manager))
    .reduce((sum, row) => sum + (earned.get(row.manager) ?? 0) - (row.oneTimeBonus ?? 0), 0);
  for (const row of rows) {
    if (row.salaryRule === 'belaPercent') earned.set(row.manager, payrollMoney(percentageBase * 0.12 + (row.oneTimeBonus ?? 0)));
  }
  return earned;
}

export function buildDailyPayrollBase(input: {
  periodKey: string;
  directory: Record<string, PayrollEmployee>;
  users: PayrollDirectoryUser[];
  summaries: BonusManagerSummary[];
  manual: Record<string, PayrollManualInput>;
  fixed: Record<string, FixedPayrollInput>;
  purchase: PurchasePayrollInput;
  purchaseBase: number;
  attendance?: PayrollAttendancePreviewResponse | null;
  retailPromoEvidence?: VerifiedRetailPromoPayroll;
}) {
  const sales = applyVerifiedRetailPromoPayroll(input.periodKey, buildSalesPayrollSummaries(input.summaries, input.directory), input.retailPromoEvidence)
    .map(summary => buildFullPayrollRow(summary, getPayrollManualInput(summary.manager, input.manual), input.directory, input.periodKey));
  const fixed = buildFixedPayrollRows(input.fixed, input.periodKey, input.directory);
  const purchase = buildPurchasePayrollRow(input.purchase, {
    fileName: 'Автоматические данные 1С', base: input.purchaseBase, sourceRow: null,
  }, input.directory, purchasePayrollAttendance(input.periodKey, input.attendance));
  const unconfigured = buildUnconfiguredPayrollRows(input.users, input.directory, input.periodKey, new Set(sales.map(row => row.manager)));
  return applyBelaPercentRule([...sales, ...fixed, purchase, ...unconfigured], input.periodKey);
}
