import { payrollDisplayName } from '@/lib/payroll-display-name';
import { isDianaPercentOnly } from '@/lib/payroll-calculation-engine';
import { buildEmployeePaymentPlan, monthlyPayrollRemainingMinor, nextPayrollDate, payrollPayoutForSlot, type PayrollPlanInput } from '@/lib/payroll-upcoming-plan';
import { verifiedPostedPayrollRemainingMinor, type PayrollSettlementDetail } from '@/lib/payroll-settlement-tolerance';
import type { ZalinaAgreementRead } from '@/lib/payroll-zalina-agreement';
import { PayrollUpcomingPayments, type PayrollReconciliationPanel, type UpcomingPaymentRow } from './PayrollUpcomingPayments';

type Accrual = Omit<PayrollPlanInput, 'documents'> & { midMonthOnly?: boolean; scheduledSalary?: number };
export type MidMonthPayment = Pick<UpcomingPaymentRow, 'name' | 'amount' | 'basis' | 'paidAmount' | 'onOpen'> & { date: string };

type PlanEvidence = {
  asOf: string;
  cashCheckedAt: string;
  agreement: ZalinaAgreementRead | null;
  documentsFor: (name: string) => Pick<PayrollPlanInput, 'documents' | 'allocatedAmounts' | 'assignments' | 'allocationIssues' | 'reconciliationIssue' | 'postedFirstPayout' | 'postedInstallments' | 'priorCreditMinor'>;
};

const paidOnDate = { first: 'firstPaid', second: 'secondPaid', other: 'otherDatePaid' } as const;

const monthlySlots = ['first', 'second', 'other'] as const;

export function buildMonthlyPaymentPlans(accruals: Accrual[], period: string, evidence: PlanEvidence,
  settlementDetails?: ReadonlyMap<string, PayrollSettlementDetail>) {
  return accruals.map(row => {
    const source = evidence.documentsFor(row.name);
    const detail = row.midMonthOnly ? null : settlementDetails?.get(row.name) ?? null;
    const grossPay = detail?.savedApprovedMinor === Math.round(row.grossPay * 100) && !detail.needsReview
      ? detail.approvedMinor / 100 : row.grossPay;
    const plan = buildEmployeePaymentPlan({ ...row, grossPay, ...source }, period, evidence.agreement, evidence.asOf);
    const settled = !plan.reasons.length && verifiedPostedPayrollRemainingMinor(detail, source.priorCreditMinor ?? 0) === 0;
    const clearedSlots = settled
      ? monthlySlots.filter(slot => plan.display[slot] && (payrollPayoutForSlot(plan, slot) ?? 0) > 0) : [];
    return { name: row.name, midMonthOnly: row.midMonthOnly, scheduledSalary: row.scheduledSalary, clearedSlots,
      plan: clearedSlots.length ? { ...plan, remaining: { first: 0, second: 0, other: 0 }, firstIsForecast: false } : plan };
  });
}

export function remainingMonthlyPayment(row: ReturnType<typeof buildMonthlyPaymentPlans>[number] | undefined) {
  if (!row || row.midMonthOnly) return { amount: null, reason: 'Нет расчёта за месяц' };
  const { plan } = row;
  if (plan.reasons.length) return { amount: null, reason: plan.reasons.join(' · ') };
  const amount = monthlyPayrollRemainingMinor(plan);
  return { amount: amount === null ? null : amount / 100, reason: '' };
}

export function PayrollMonthlyPlan({ period, accruals, plans, evidence, sourceError, approved, awaitingAccruals, loading, refreshing, toDate, accrualsOutdated, through, onEmployee, layoutReview, reconciliation, settlementClosed, alongsidePayment }: {
  period: string;
  reconciliation?: PayrollReconciliationPanel;
  layoutReview?: boolean;
  settlementClosed?: boolean;
  alongsidePayment?: MidMonthPayment;
  accruals: Accrual[];
  sourceError?: string;
  awaitingAccruals?: boolean;
  loading?: boolean;
  refreshing?: boolean;
  plans: ReturnType<typeof buildMonthlyPaymentPlans>;
  evidence: Pick<PlanEvidence, 'asOf' | 'cashCheckedAt'> | null;
  approved: boolean;
  toDate?: boolean;
  accrualsOutdated: boolean;
  through?: string;
  onEmployee: (name: string) => void;
}) {
  const hasMonthlyAccruals = accruals.some(row => !row.midMonthOnly);
  const waiting = Boolean(layoutReview && (loading || awaitingAccruals && !hasMonthlyAccruals));
  const status = waiting && !hasMonthlyAccruals ? 'Загружаем данные…' : !hasMonthlyAccruals ? 'Ведомость пока недоступна'
    : approved ? 'Ведомость утверждена' : accrualsOutdated ? 'Показан предыдущий расчёт'
      : toDate ? 'Начислено' : 'Рабочий расчёт';
  const dateLabel = through && Number.isFinite(Date.parse(through))
    ? new Intl.DateTimeFormat('ru-RU', { day: 'numeric', month: 'long', timeZone: 'UTC' }).format(new Date(through))
    : undefined;
  const cashReadLabel = evidence && Number.isFinite(Date.parse(evidence.cashCheckedAt))
    ? new Intl.DateTimeFormat('ru-RU', {
      day: 'numeric', month: layoutReview ? 'short' : 'long', year: 'numeric', hour: '2-digit', minute: '2-digit', timeZone: 'Europe/Moscow',
    }).format(new Date(evidence.cashCheckedAt)) + ' МСК'
    : undefined;
  const source = {
    status, approved, toDate, accrualThrough: dateLabel, cashReadLabel, sourceUnavailable: Boolean(sourceError), refreshing, accrualsOutdated,
  };
  if (!accruals.length || !evidence) return <PayrollUpcomingPayments layoutReview={layoutReview} settlementClosed={settlementClosed} source={source} dates={[]} reconciliation={reconciliation}
    loading={waiting} message={sourceError || (waiting ? undefined : !evidence ? 'Сверяем расходники из 1С.'
      : layoutReview ? 'За выбранный месяц пока нет данных для плана выплат.' : 'Загружаем начисления за выбранный месяц.')} />;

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
    const rows = plans.flatMap(({ name, plan, midMonthOnly, scheduledSalary, clearedSlots }) => {
      if (midMonthOnly || !plan.display[key]) return [];
      const settled = clearedSlots.includes(key);
      const basis = settled ? 'Остаток сверён с 1С' : key === 'first' ? plan.firstBasis : key === 'second' ? plan.secondBasis : plan.otherBasis;
      const row = displayRow(name, payrollPayoutForSlot(plan, key),
        plan.reasons.join(' · ') || basis, key === 'first' && plan.firstIsForecast, settled || plan.fromOneC[key]);
      if (row.amount === null) return [row];
      const firstDisplayedDate = plan.display.first ? 'first' : plan.display.second ? 'second' : 'other';
      const paidAmount = plan[paidOnDate[key]];
      return [{
        ...row,
        settled,
        overpaid: key === firstDisplayedDate ? plan.overpaid : undefined,
        paidAmount: paidAmount || undefined,
        byAgreement: key === 'first' && plan.firstByAgreement,
        scheduledSalary: !plan.fromOneC[key] && scheduledSalary ? Math.round(scheduledSalary * 100) : undefined,
        basis: !settled && plan.fromOneC[key] ? paidAmount ? '' : 'Начисление по 1С'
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
  const midMonth = plans.flatMap(({ name, plan }) => plan.midMonth ? [{
    ...displayRow(name, payrollPayoutForSlot(plan, 'midMonth'), plan.midMonth.basis),
    paidAmount: plan.midMonth.paid || undefined,
  }] : []);
  const midMonthDates = midMonth.length ? [{ label: humanDay(`${period}-16`), caption: 'За выходы текущего месяца', wide: true,
    totalLabel: evidence.asOf < `${period}-16` ? 'По выходам на сегодня' : undefined, rows: midMonth }] : [];
  function attendanceRow(row: UpcomingPaymentRow, date: string): UpcomingPaymentRow {
    const month = new Intl.DateTimeFormat('ru-RU', { day: 'numeric', month: 'long', timeZone: 'UTC' })
      .formatToParts(new Date(`${date}T00:00:00Z`)).find(part => part.type === 'month')?.value;
    return { ...row, caption: `За выходы ${month}`, settled: row.amount === 0 };
  }
  if (layoutReview && alongsidePayment) {
    const column = dates.find(item => item.date === alongsidePayment.date);
    if (column) {
      const { date, ...payment } = alongsidePayment;
      const row = attendanceRow({ ...payment, name: payrollDisplayName(payment.name, date.slice(0, 7)) }, date);
      column.rows = [...column.rows.filter(item => item.name !== row.name), row];
      column.issued += row.paidAmount ?? 0;
      column.totalLabel = 'Включая выходы текущего месяца';
    }
  }
  if (layoutReview && midMonth.length) {
    const date = `${period}-16`;
    const rows = midMonth.map(row => attendanceRow(row, date));
    dates.unshift({ date, label: humanDay(date), separateSchedule: false, rows,
      totalLabel: midMonthDates[0]?.totalLabel, issued: rows.reduce((sum, row) => sum + (row.paidAmount ?? 0), 0) });
  }
  const nextPayment = dates.find(item => !item.separateSchedule && item.date >= evidence.asOf
    && item.rows.some(row => row.amount === null || row.amount > 0));
  const employees: Array<Pick<UpcomingPaymentRow, 'name' | 'onOpen'> & { note?: string }> = plans.filter(row => !row.midMonthOnly).map(row => ({
    name: payrollDisplayName(row.name, period), onOpen: () => onEmployee(row.name),
    note: isDianaPercentOnly(row.name, period) ? 'Только проценты · без оплаты выходов' : undefined,
  }));
  for (const row of dates.flatMap(item => item.rows)) {
    if (!employees.some(employee => employee.name === row.name)) {
      employees.push({ name: row.name, onOpen: row.onOpen });
    }
  }
  return <PayrollUpcomingPayments layoutReview={layoutReview} settlementClosed={settlementClosed} source={source} dates={layoutReview ? [] : midMonthDates} reconciliation={reconciliation}
    mainDates={dates.map(item => ({ ...item, past: item.date < evidence.asOf, next: item === nextPayment }))}
    employees={employees}
    message={!hasMonthlyAccruals ? 'Пока доступны только подтверждённые выходы к выплате 16-го.'
      : accrualsOutdated ? 'Начисления не обновились. Перед выдачей проверьте актуальную ведомость.' : undefined} />;
}
