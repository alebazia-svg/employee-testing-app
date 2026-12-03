import { payrollDisplayName } from '@/lib/payroll-display-name';
import { isDianaPercentOnly } from '@/lib/payroll-calculation-engine';
import { buildEmployeePaymentPlan, displayedPayrollPayout, monthlyPayrollRemainingMinor, nextPayrollDate, type PayrollPlanInput } from '@/lib/payroll-upcoming-plan';
import type { ZalinaAgreementRead } from '@/lib/payroll-zalina-agreement';
import { PayrollUpcomingPayments, type UpcomingPaymentRow } from './PayrollUpcomingPayments';

type Accrual = Omit<PayrollPlanInput, 'documents'> & { midMonthOnly?: boolean; scheduledSalary?: number };

type PlanEvidence = {
  asOf: string;
  cashCheckedAt: string;
  agreement: ZalinaAgreementRead | null;
  documentsFor: (name: string) => Pick<PayrollPlanInput, 'documents' | 'allocatedAmounts' | 'assignments' | 'allocationIssues' | 'reconciliationIssue' | 'postedFirstPayout' | 'postedInstallments'>;
};

type EmployeePlan = ReturnType<typeof buildEmployeePaymentPlan>;
type MonthlySlot = 'first' | 'second' | 'other';
const paidOnDate = { first: 'firstPaid', second: 'secondPaid', other: 'otherDatePaid' } as const;

export function buildMonthlyPaymentPlans(accruals: Accrual[], period: string, evidence: PlanEvidence) {
  return accruals.map(row => ({ name: row.name, midMonthOnly: row.midMonthOnly, scheduledSalary: row.scheduledSalary, plan: buildEmployeePaymentPlan({
    ...row, ...evidence.documentsFor(row.name),
  }, period, evidence.agreement, evidence.asOf) }));
}

function amountForSlot(plan: EmployeePlan, slot: MonthlySlot) {
  return displayedPayrollPayout(plan.reasons.length ? null : plan.remaining[slot], plan.fromOneC[slot]);
}

export function remainingMonthlyPayment(row: ReturnType<typeof buildMonthlyPaymentPlans>[number] | undefined) {
  if (!row || row.midMonthOnly) return { amount: null, reason: 'Нет расчёта за месяц' };
  const { plan } = row;
  if (plan.reasons.length) return { amount: null, reason: plan.reasons.join(' · ') };
  const amount = monthlyPayrollRemainingMinor(plan);
  return { amount: amount === null ? null : amount / 100, reason: '' };
}

export function PayrollMonthlyPlan({ period, accruals, plans, evidence, sourceError, approved, toDate, accrualsOutdated, through, onEmployee }: {
  period: string;
  accruals: Accrual[];
  sourceError?: string;
  plans: ReturnType<typeof buildMonthlyPaymentPlans>;
  evidence: Pick<PlanEvidence, 'asOf' | 'cashCheckedAt'> | null;
  approved: boolean;
  toDate?: boolean;
  accrualsOutdated: boolean;
  through?: string;
  onEmployee: (name: string) => void;
}) {
  const hasMonthlyAccruals = accruals.some(row => !row.midMonthOnly);
  const status = !hasMonthlyAccruals ? 'Ведомость пока недоступна'
    : approved ? 'Ведомость утверждена' : accrualsOutdated ? 'Показан предыдущий расчёт'
      : toDate ? 'Начислено' : 'Рабочий расчёт';
  const dateLabel = through && Number.isFinite(Date.parse(through))
    ? new Intl.DateTimeFormat('ru-RU', { day: 'numeric', month: 'long', timeZone: 'UTC' }).format(new Date(through))
    : undefined;
  const cashReadLabel = evidence && Number.isFinite(Date.parse(evidence.cashCheckedAt))
    ? new Intl.DateTimeFormat('ru-RU', {
      day: 'numeric', month: 'long', hour: '2-digit', minute: '2-digit', timeZone: 'Europe/Moscow',
    }).format(new Date(evidence.cashCheckedAt)) + ' МСК'
    : undefined;
  const source = {
    status, approved, toDate, accrualThrough: dateLabel, cashReadLabel, sourceUnavailable: Boolean(sourceError), accrualsOutdated,
  };
  if (!accruals.length || !evidence) return <PayrollUpcomingPayments source={source} dates={[]}
    message={sourceError || (!evidence ? 'Сверяем расходники из 1С.' : 'Загружаем начисления за выбранный месяц.')} />;

  const humanDay = (date: string) => new Date(`${date}T00:00:00Z`).toLocaleDateString('ru-RU', {
    day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC',
  });
  const monthlyDates = [
    { key: 'first', date: nextPayrollDate(period, 1) },
    { key: 'second', date: nextPayrollDate(period, 16) },
    { key: 'other', date: `${period}-25` },
  ] as const;
  const displayRow = (name: string, amount: number | null, basis: string, forecast = false, fromOneC = false): UpcomingPaymentRow => ({
    name: payrollDisplayName(name, period), amount,
    basis, forecast, fromOneC, onOpen: () => onEmployee(name),
  });
  const dates = monthlyDates.flatMap(({ key, date }) => {
    const rows = plans.flatMap(({ name, plan, midMonthOnly, scheduledSalary }) => {
      if (midMonthOnly || !plan.display[key]) return [];
      const basis = key === 'first' ? plan.firstBasis : key === 'second' ? plan.secondBasis : plan.otherBasis;
      const row = displayRow(name, amountForSlot(plan, key),
        plan.reasons.join(' · ') || basis, key === 'first' && plan.firstIsForecast, plan.fromOneC[key]);
      if (row.amount === null) return [row];
      const firstDisplayedDate = plan.display.first ? 'first' : plan.display.second ? 'second' : 'other';
      const paidAmount = plan[paidOnDate[key]];
      return [{
        ...row,
        overpaid: key === firstDisplayedDate ? plan.overpaid : undefined,
        paidAmount: paidAmount || undefined,
        scheduledSalary: !plan.fromOneC[key] && scheduledSalary ? Math.round(scheduledSalary * 100) : undefined,
        basis: plan.fromOneC[key] ? paidAmount ? '' : 'Начисление по 1С'
          : row.basis,
      }];
    });
    if (!rows.length && key === 'other') return [];
    const ready = rows.filter(row => row.amount !== null);
    const postedCount = ready.filter(row => row.fromOneC).length;
    const totalLabel = postedCount ? postedCount === ready.length ? 'По начислениям 1С' : accrualsOutdated ? 'По 1С и предыдущему расчёту' : 'По 1С и ведомости'
      : accrualsOutdated ? 'К выдаче по предыдущему расчёту' : undefined;
    const issued = plans.reduce((sum, { plan, midMonthOnly }) => sum + (midMonthOnly ? 0 : plan[paidOnDate[key]]), 0);
    return [{ date, label: humanDay(date), separateSchedule: key === 'other', totalLabel, rows, issued }];
  });
  const midMonth = plans.flatMap(({ name, plan }) => plan.midMonth ? [displayRow(name, displayedPayrollPayout(plan.midMonth.amount, false), plan.midMonth.basis)] : []);
  const midMonthDates = midMonth.length ? [{ label: humanDay(`${period}-16`), caption: 'За выходы текущего месяца', wide: true,
    totalLabel: evidence.asOf < `${period}-16` ? 'По выходам на сегодня' : undefined, rows: midMonth }] : [];
  const nextPayment = dates.find(item => !item.separateSchedule && item.date >= evidence.asOf
    && item.rows.some(row => row.amount === null || row.amount > 0));
  return <PayrollUpcomingPayments source={source} dates={midMonthDates}
    mainDates={dates.map(item => ({ ...item, past: item.date < evidence.asOf, next: item === nextPayment }))}
    employees={plans.filter(row => !row.midMonthOnly).map(row => ({
      name: payrollDisplayName(row.name, period), onOpen: () => onEmployee(row.name),
      note: isDianaPercentOnly(row.name, period) ? 'Только проценты · без оплаты выходов' : undefined,
    }))}
    message={!hasMonthlyAccruals ? 'Пока доступны только подтверждённые выходы к выплате 16-го.'
      : accrualsOutdated ? 'Начисления не обновились. Перед выдачей проверьте актуальную ведомость.' : undefined} />;
}
