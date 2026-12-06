import { readRetailPromoBreakdown, type RetailPromoBreakdown } from './payroll-retail-promo-breakdown';
import type { PayrollRequiredAction } from './employee-payroll-access';
/** Private response boundary. Never serialize a payroll database row directly. */
import type { PersonalCurrentResult, PersonalMonthlySalary } from './payroll-current-store';
import type { PersonalSettlement } from './employee-payroll-history';
import { employeeMonthlySalaryLabel, employeeRetailPromoLabel, roundEmployeeAccrued, roundEmployeeEarnings } from './employee-payroll-estimate';
import { validConfirmedPayrollPayments } from './employee-payroll-view';
export type PayrollViewer = { id: number; role: string; isActive: boolean; portalArea: string; payrollName?: string | null };
export type PersonalPayrollRow = {
  userId: number | null;
  employeeName?: string;
  salaryType?: string;
  grossPay: number;
  advance: number;
  dayPay?: number;
  fixedDeduction?: number;
  agentCreditCommission?: number;
  retailPromoBreakdown?: RetailPromoBreakdown;
  calculationDetails?: { component: string; amount: number }[];
};
export type PersonalPayrollRun = {
  status: string;
  period: { periodKey: string };
  employeeResults: PersonalPayrollRow[];
};
export type EmployeePayrollDependencies = {
  currentPeriod: () => string;
  findFinal: (period: string, userId: number) => Promise<PersonalPayrollRun | null>;
  findAccess?: (userId:number) => Promise<PayrollRequiredAction|null>;
  findCurrent?: (period: string, userId: number) => Promise<PersonalCurrentResult | PersonalMonthlySalary>;
  findSettlement?: (period: string, userId: number, accrued: number, row: PersonalPayrollRow) => Promise<PersonalSettlement | null>;
};

export async function readEmployeePayroll(
  viewer: PayrollViewer | null,
  query: URLSearchParams,
  dependencies: EmployeePayrollDependencies,
) {
  if (!viewer) return { status: 401, body: { error: 'Войдите в приложение.' } };
  if (!viewer.isActive || viewer.role !== 'EMPLOYEE' || viewer.portalArea !== 'WORKDAY') {
    return { status: 403, body: { error: 'Личный расчёт недоступен.' } };
  }
  // Do not accept employee IDs/names, even when they happen to match the viewer.
  if ([...query.keys()].some(key => key !== 'month') || query.getAll('month').length > 1) {
    return { status: 400, body: { error: 'Некорректный запрос.' } };
  }
  const current = dependencies.currentPeriod();
  const period = query.get('month') ?? current;
  if (!/^20\d{2}-(0[1-9]|1[0-2])$/.test(period) || period > current) {
    return { status: 400, body: { error: 'Выберите текущий или прошедший месяц.' } };
  }
  try {
    const run = await dependencies.findFinal(period, viewer.id);
    const unavailable = { status: 200, body: { month: period, state: 'unavailable' as const } };
    if (!run) {
      if (period !== current || !dependencies.findCurrent) return unavailable;
      const action = await dependencies.findAccess?.(viewer.id);
      if(action)return {status:200,body:{month:period,state:'requires_action' as const,action}};
      const daily = await dependencies.findCurrent(period, viewer.id);
      if (daily && 'awaitingFirstEstimate' in daily) return { status: 200, body: { ...unavailable.body, awaitingFirstEstimate: true as const } };
      if (!daily || daily.userId !== viewer.id || daily.periodKey !== period) return unavailable;
      if ('monthlySalary' in daily) {
        const amount = daily.monthlySalary;
        if (amount <= 0 || !Number.isSafeInteger(Math.round(amount * 100))) return unavailable;
        return { status: 200, body: { month: period, state: 'current_estimate' as const, estimatedAccrued: amount,
          earnings: [{ label: employeeMonthlySalaryLabel, amount }], savedAdvance: null } };
      }
      if (!Number.isFinite(daily.grossPay)
        || !/^\d{4}-\d{2}-\d{2}$/.test(daily.verifiedThrough) || !daily.verifiedThrough.startsWith(period + '-')) return unavailable;
      const estimate = roundEmployeeEarnings(daily.earnings);
      if (!estimate) return unavailable;
      const promoAmount = estimate.earnings.find(row => row.label === employeeRetailPromoLabel)?.amount;
      const retailPromoBreakdown = readRetailPromoBreakdown(daily.retailPromoBreakdown, promoAmount);
      return { status: 200, body: { month: period, state: 'current_estimate' as const,
        ...estimate,
        ...(retailPromoBreakdown ? { retailPromoBreakdown } : {}),
        ...(daily.daysUnmarked ? { daysUnmarked: true } : {}),
        verifiedThrough: daily.verifiedThrough,
        ...(daily.sourceFallback ? { sourceFallback: true } : {}),
        ...(daily.accrualOnly ? { accrualOnly: true as const } : {}),
        // No zero or browser-local advance can masquerade as a verified payment.
        savedAdvance: !daily.accrualOnly && daily.advance !== undefined && daily.advance !== null
          && Number.isFinite(daily.advance) && daily.advance >= 0 ? daily.advance : null,
      } };
    }
    if (run.status !== 'FINAL' || run.period.periodKey !== period) return unavailable;
    // Stable user ID only. Reused trainee aliases and similar names grant no access.
    const rows = run.employeeResults.filter(row => row.userId === viewer.id);
    if (rows.length !== 1) return unavailable;
    const row = rows[0];
    if (![row.grossPay, row.advance].every(Number.isFinite) || row.grossPay < 0 || row.advance < 0) return unavailable;
    // A source outage cannot hide an administrator-approved monthly accrual.
    // Preserve the agreed employee rounding when FINAL replaces the 1C source.
    const accrued = roundEmployeeAccrued(row.grossPay);
    const promoDetails = period === '2026-12'
      ? row.calculationDetails?.filter(detail => detail.component === employeeRetailPromoLabel)
      : undefined;
    const retailPromoBonus = promoDetails?.length === 1
      && Number.isSafeInteger(promoDetails[0].amount) && promoDetails[0].amount % 100 === 0
      ? promoDetails[0].amount : undefined;
    const retailPromoBreakdown = readRetailPromoBreakdown(row.retailPromoBreakdown, retailPromoBonus);
    const settlement = await dependencies.findSettlement?.(period, viewer.id, accrued, row).catch(() => null);
    const confirmedAdvanceDebt = settlement?.accrued === accrued && settlement.paid === null && settlement.remaining === null
      && !settlement.creditedFromEarlier && !settlement.creditedToNextMonth
      && Number.isFinite(settlement.confirmedAdvanceDebt) && (settlement.confirmedAdvanceDebt ?? 0) > 0
      ? settlement.confirmedAdvanceDebt : undefined;
    const verifiedPayments = settlement?.accrued === accrued && validConfirmedPayrollPayments(settlement);
    const reconciledAccrued = verifiedPayments && settlement?.paymentBasis === 'statement' ? settlement.reconciledAccrued : undefined;
    return { status: 200, body: {
      month: period,
      state: 'confirmed' as const,
      accrued: typeof reconciledAccrued === 'number' && Number.isFinite(reconciledAccrued) && reconciledAccrued >= 0
        ? reconciledAccrued : accrued,
      ...(retailPromoBonus !== undefined ? { retailPromoBonus } : {}),
      ...(retailPromoBreakdown ? { retailPromoBreakdown } : {}),
      paid: verifiedPayments ? settlement!.paid : null,
      remaining: verifiedPayments ? settlement!.remaining : null,
      ...(verifiedPayments && settlement!.paymentBasis ? { paymentBasis: settlement!.paymentBasis } : {}),
      ...(verifiedPayments && settlement!.creditedFromEarlier ? { creditedFromEarlier: settlement!.creditedFromEarlier } : {}),
      ...(verifiedPayments && settlement!.creditedToNextMonth ? { creditedToNextMonth: settlement!.creditedToNextMonth } : {}),
      ...(verifiedPayments && settlement!.remainingAdvanceDebt ? { remainingAdvanceDebt: settlement!.remainingAdvanceDebt } : {}),
      ...(confirmedAdvanceDebt ? { confirmedAdvanceDebt } : {}),
      ...(settlement?.sourceFallback ? { sourceFallback: true, checkedAt: settlement.checkedAt } : {}),
    } };
  } catch {
    return { status: 503, body: { error: 'Расчёт временно недоступен. Попробуйте позже.' } };
  }
}
