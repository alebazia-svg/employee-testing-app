import { createHash } from 'node:crypto';
import { readPayrollAccess } from './employee-payroll-access-store';
import 'server-only';
import type { EmployeePayrollDependencies, PayrollViewer } from './employee-payroll-read';
import { prisma } from '@/lib/prisma';
import { readEmployeeLiveRetailPromo } from '@/lib/payroll-retail-promo-live';
import { readEmployeeRetailPromoParticipant } from './employee-retail-promo-access';
import { retailPromoPeriod } from '@/lib/payroll-retail-promo-snapshot';
import { readSavedRetailPromoBreakdown } from '@/lib/payroll-retail-promo-breakdown';
import { employeeRetailPromoLabel, roundEmployeeAccrued } from '@/lib/employee-payroll-estimate';
import { readEmployeePayroll } from '@/lib/employee-payroll-read';
import { personalMonthlySalaryName, readPersonalCurrentResult, readPersonalMonthlySalary } from '@/lib/payroll-current-store';
import { bindPersonalPayrollHistory, projectPersonalPayrollStatement, projectPersonalSettlement } from '@/lib/employee-payroll-history';
import { readPayrollSettlementSource, readPersonalPayrollSettlementSource } from '@/lib/payroll-settlement-source';
import { readPersonalPayrollStatement } from '@/lib/payroll-settlement-archive-store';
import { getPrivatePayrollBinding } from '@/lib/payroll-current-read';
import { payrollFeatureState } from '@/lib/payroll-features';
import { employeePaidPayrollMonths, employeePayrollMonthAt } from '@/lib/employee-payroll-view';
import { hasMuhamedPaidPayroll, muhamedPaidPayrollView } from '@/lib/muhamed-paid-payroll';
import { MUHAMED_NOVEMBER_ACCRUAL } from '@/lib/payroll-muhamed-schedule';
import { createPersonalPayrollSourceCache } from '@/lib/payroll-personal-source-cache';
import { FILM_NOVEMBER_CREDIT_PERIOD, FILM_PERSONAL_FROM, FILM_TRAINEE_NAME, timurNovemberAdvanceSplit } from '@/lib/payroll-trainee';
import { agentCreditCommissionEmployee } from '@/lib/payroll-calculation-engine';
import { FIRST_PLANNED_PERIOD } from '@/lib/payroll-upcoming-plan';
import { payrollSettlementRulesEnabled } from '@/lib/payroll-local-auto-close';


const directorySelect = { id: true, name: true, role: true, department: true, isActive: true, payrollName: true,
  payrollSalaryType: true, payrollReportGroup: true, payrollFixedSalary: true, payrollRuleFrom: true, payrollRuleThrough: true } as const;

const readMuhamedPayoutSource = createPersonalPayrollSourceCache(
  (period, today) => readPayrollSettlementSource(period, today, false, false, true), Date.now, employeePaidPayrollMonths);

async function readMuhamedPayoutHistory(viewer: PayrollViewer, query: URLSearchParams, storedOnly: boolean, headers: Record<string, string>) {
  const now = new Date();
  const periods = employeePaidPayrollMonths(employeePayrollMonthAt(now));
  const period = query.get('month') ?? periods[0];
  if (query.getAll('month').length > 1 || [...query.keys()].some(key => key !== 'month') || !periods.includes(period)) {
    return Response.json({ error: 'Выберите месяц в истории выплат.' }, { status: 400, headers });
  }
  const unavailable = { month: period, state: 'unavailable' };
  try {
    const [users, runs] = await Promise.all([
      prisma.user.findMany({ select: directorySelect }),
      prisma.payrollRun.findMany({ where: { status: 'FINAL', period: { periodKey: period } }, take: 2,
        select: { status: true, period: { select: { periodKey: true } }, employeeResults: {
          where: { employeeName: viewer.payrollName! }, select: { userId: true, employeeName: true, grossPay: true, advance: true },
        } } }),
    ]);
    if (getPrivatePayrollBinding(users, viewer.id) !== viewer.payrollName?.trim()) {
      return Response.json({ error: 'Личный расчёт недоступен.' }, { status: 403, headers });
    }
    const bound = runs.length === 1 ? bindPersonalPayrollHistory(runs[0], users, viewer.id) : null;
    // These two agreements were confirmed before the split schedule began.
    const agreedHistorical = period === '2026-10' ? 24_000 : period === '2026-11' ? MUHAMED_NOVEMBER_ACCRUAL : null;
    const accrued = bound?.run.employeeResults[0].grossPay ?? (runs.length === 0 || runs.length === 1 && !runs[0].employeeResults.length ? agreedHistorical : null);
    if (accrued === null) return Response.json(unavailable, { headers });
    const today = new Intl.DateTimeFormat('sv-SE', { timeZone: 'Europe/Moscow' }).format(now);
    const snapshot = await readMuhamedPayoutSource(period, today, storedOnly);
    if (!snapshot) return Response.json(unavailable, { headers });
    const view = muhamedPaidPayrollView(period, accrued, snapshot.source.cash, snapshot.source.ledger, snapshot.source.previousMonth);
    return Response.json(view.state === 'confirmed' && snapshot.sourceFallback
      ? { ...view, sourceFallback: true, checkedAt: snapshot.checkedAt } : view, { headers });
  } catch {
    return Response.json({ error: 'Не удалось загрузить историю выплат.' }, { status: 503, headers });
  }
}

export async function employeePayrollResponse(viewer: PayrollViewer | null, query: URLSearchParams, { preview = false }: { preview?: boolean } = {}) {
  const headers = { 'Cache-Control': 'private, no-store', Vary: 'Cookie' };
  // Same private projection/auth checks, without waiting for external advances.
  // Invalid/duplicate modes remain in the query and fail normal validation.
  let storedOnly = false;
  if (query.getAll('snapshot').length === 1 && query.get('snapshot') === 'stored') {
    storedOnly = true;
    query = new URLSearchParams(query);
    query.delete('snapshot');
  }
  // Disabled until the server draft migration and ADMIN reconciliation pass.
  if (!payrollFeatureState().employeeEnabled) {
    return Response.json({ error: 'Раздел недоступен.' }, { status: 404, headers });
  }
  if (query.has('promoLive')) {
    if (!viewer) return Response.json({ error: 'Войдите в приложение.' }, { status: 401, headers });
    if (!viewer.isActive || viewer.role !== 'EMPLOYEE' || viewer.portalArea !== 'WORKDAY') {
      return Response.json({ error: 'Личный расчёт недоступен.' }, { status: 403, headers });
    }
    if (query.getAll('promoLive').length !== 1 || query.get('promoLive') !== '1' || query.getAll('month').length !== 1
      || [...query.keys()].some(key => key !== 'promoLive' && key !== 'month')) {
      return Response.json({ error: 'Некорректный запрос.' }, { status: 400, headers });
    }
    if (query.get('month') !== retailPromoPeriod) return Response.json({ postings: [] }, { headers });
    const name = await readEmployeeRetailPromoParticipant(viewer);
    if (!name) return Response.json({ error: 'Акция недоступна.' }, { status: 403, headers });
    const source = await readEmployeeLiveRetailPromo({ persist: !preview });
    if (!source) return Response.json({ error: 'Данные акции не обновились.' }, { status: 503, headers });
    const postings = source.employees[name].map(({ product, quantity, postedDay, originalPostedDay }) =>
      ({ product, quantity, postedDay, originalPostedDay }));
    // Expose only opaque markers scoped to the viewer. Receipt and register identifiers stay server-side.
    const sales = new Map((source.salesByEmployee?.[name] ?? []).map(({ key, postedDay }) => [
      createHash('sha256').update(`retail-promo-sale-v1:${viewer.id}:${key}`).digest('base64url'), postedDay,
    ]));
    return Response.json({ postings, receiptPreview: source.receiptPreview?.[name], sales: Array.from(sales, ([key, postedDay]) => ({ key, postedDay })),
      checkedAt: source.checkedAt, sourceFallback: source.sourceFallback }, { headers });
  }
  if (viewer && hasMuhamedPaidPayroll(viewer)) return readMuhamedPayoutHistory(viewer, query, storedOnly, headers);
  let historicalFinal: { id: number; name: string; names: string[] } | null = null;
  const verifiedNovemberCredit = async (userId: number, today: string) => {
    const final = await dependencies.findFinal(FILM_PERSONAL_FROM, userId);
    const row = final?.employeeResults[0];
    if (!row || row.employeeName !== FILM_TRAINEE_NAME) return null;
    const lastDayOfDecember = `${FILM_NOVEMBER_CREDIT_PERIOD}-31`;
    // In January the ordinary personal cache no longer loads November. The
    // credit is still based on November expenses recorded through December.
    const source = today <= lastDayOfDecember
      ? (await readPersonalPayrollSettlementSource(FILM_PERSONAL_FROM, today, storedOnly))?.source
      : !storedOnly ? await readPayrollSettlementSource(FILM_PERSONAL_FROM, lastDayOfDecember, false, false) : undefined;
    if (!source) return null;
    const settlement = projectPersonalSettlement(FILM_PERSONAL_FROM, FILM_TRAINEE_NAME, source.cash, source.ledger,
      roundEmployeeAccrued(row.grossPay), { grossPay: row.grossPay });
    return settlement?.paid != null ? { amount: settlement.creditedToNextMonth ?? 0, accruedMinor: Math.round(row.grossPay * 100) } : null;
  };
  const dependencies: EmployeePayrollDependencies = {
    currentPeriod: () => new Intl.DateTimeFormat('sv-SE', { timeZone: 'Europe/Moscow', year: 'numeric', month: '2-digit' }).format(new Date()),
    findAccess: readPayrollAccess,
    findCurrent: async (period, userId) => {
      if (viewer?.payrollName?.trim() === personalMonthlySalaryName) {
        const salary = await readPersonalMonthlySalary(period, userId);
        if (salary) return salary;
      }
      return storedOnly ? readPersonalCurrentResult(period, userId, prisma, async () => null)
        : readPersonalCurrentResult(period, userId);
    },
    findSettlement: async (period, userId, accrued, row) => {
      // Payments remain 1C evidence; the approved FINAL supplies monthly accrual.
      const users = await prisma.user.findMany({ select: directorySelect });
      const name = getPrivatePayrollBinding(users, userId);
      if (!name || !historicalFinal || name !== historicalFinal.name) return null;
      const today = new Intl.DateTimeFormat('sv-SE', { timeZone: 'Europe/Moscow' }).format(new Date());
      const approved = row.salaryType && row.dayPay !== undefined && row.fixedDeduction !== undefined ? {
        name, salaryType: row.salaryType, grossPay: row.grossPay, dayPay: row.dayPay, advance: row.advance,
        fixedDeduction: row.fixedDeduction, partnerPaidAmount: name === agentCreditCommissionEmployee ? row.agentCreditCommission : undefined,
      } : undefined;
      const timurNovember = name === FILM_TRAINEE_NAME && period === FILM_PERSONAL_FROM && payrollSettlementRulesEnabled(period);
      if (approved && period >= FIRST_PLANNED_PERIOD && (name !== FILM_TRAINEE_NAME || timurNovember)) {
        const statement = await readPersonalPayrollStatement(period, today, historicalFinal.id, storedOnly);
        const result = statement && projectPersonalPayrollStatement(statement.source, approved, historicalFinal.names, accrued,
          statement.archivedRows, payrollSettlementRulesEnabled(period));
        if (result && statement) {
          return { ...result, ...(statement.sourceFallback ? { sourceFallback: true, checkedAt: statement.checkedAt } : {}) };
        }
        if (!timurNovember) return null;
      }
      const snapshot = await readPersonalPayrollSettlementSource(period, today, storedOnly);
      if (!snapshot) return null;
      // The standalone November window cannot prove the October advance.
      if (timurNovember && snapshot.source.cash.documents.some(timurNovemberAdvanceSplit)) return null;
      const credit = name === FILM_TRAINEE_NAME && period === FILM_NOVEMBER_CREDIT_PERIOD
        ? await verifiedNovemberCredit(userId, today) : undefined;
      if (credit === null) return null;
      const result = projectPersonalSettlement(period, name, snapshot.source.cash, snapshot.source.ledger, accrued,
        { grossPay: row.grossPay, novemberCredit: credit?.amount, novemberAccruedMinor: credit?.accruedMinor, approvedDebtPlan: approved });
      return result ? { ...result, ...(snapshot.sourceFallback ? { sourceFallback: true, checkedAt: snapshot.checkedAt } : {}) } : null;
    },
    findFinal: async (periodKey, userId) => {
      const runs = await prisma.payrollRun.findMany({
      where: { status: 'FINAL', period: { periodKey } },
      take: 2,
      select: {
        id: true,
        status: true,
        sourceSummary: periodKey === '2026-12',
        period: { select: { periodKey: true } },
        employeeResults: {
          select: { userId: true, employeeName: true, salaryType: true, grossPay: true, advance: true, dayPay: true,
            fixedDeduction: true, agentCreditCommission: true,
            ...(periodKey === '2026-12' ? { calculationDetails: {
              where: { component: employeeRetailPromoLabel },
              select: { component: true, amount: true },
              take: 2,
            } } : {}),
          },
        },
      },
      });
      if (runs.length !== 1) return null;
      const users = await prisma.user.findMany({ select: directorySelect });
      const bound = bindPersonalPayrollHistory(runs[0], users, userId);
      if (!bound) return null;
      historicalFinal = { id: runs[0].id, name: bound.name, names: runs[0].employeeResults.map(row => row.employeeName) };
      const [employee] = bound.run.employeeResults;
      const details = employee.calculationDetails ?? [];
      const retailPromoBreakdown = periodKey === '2026-12' && details.length === 1
        ? readSavedRetailPromoBreakdown(runs[0].sourceSummary, bound.name, details[0].amount) : undefined;
      return { status: bound.run.status, period: bound.run.period, employeeResults: [{
        ...employee, ...(retailPromoBreakdown ? { retailPromoBreakdown } : {}),
      }] };
    },
  };
  const result = await readEmployeePayroll(viewer, query, dependencies);
  if (viewer?.payrollName === FILM_TRAINEE_NAME && 'state' in result.body
    && (result.body.state === 'current_estimate' || result.body.state === 'unavailable')
    && result.body.month === FILM_NOVEMBER_CREDIT_PERIOD) {
    const today = new Intl.DateTimeFormat('sv-SE', { timeZone: 'Europe/Moscow' }).format(new Date());
    const credit = await verifiedNovemberCredit(viewer.id, today).catch(() => null);
    if (credit?.amount) return Response.json({ ...result.body, ...(result.body.state === 'current_estimate'
      ? { creditedFromEarlier: credit.amount } : { remainingAdvanceDebt: credit.amount }) }, { status: result.status, headers });
    // On a cold opening, wait for the live calculation before showing a sum
    // whose confirmed prior advance may still need to be deducted.
    if (result.body.state === 'current_estimate' && !('accrualOnly' in result.body && result.body.accrualOnly)
      && storedOnly && credit === null) {
      return Response.json({ month: result.body.month, state: 'unavailable' }, { headers });
    }
  }
  return Response.json(result.body, { status: result.status, headers });
}
