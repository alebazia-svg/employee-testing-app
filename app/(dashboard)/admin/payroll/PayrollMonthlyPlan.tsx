import { payrollDisplayName } from '@/lib/payroll-display-name';
import { buildEmployeePaymentPlan, displayedPayrollPayout, nextPayrollDate, type PayrollPlanInput } from '@/lib/payroll-upcoming-plan';
import type { ZalinaAgreementRead } from '@/lib/payroll-zalina-agreement';
import { PayrollUpcomingPayments, type UpcomingPaymentRow } from './PayrollUpcomingPayments';

type Accrual = Omit<PayrollPlanInput, 'documents'> & { midMonthOnly?: boolean };

export function PayrollMonthlyPlan({ period, accruals, evidence, sourceError, approved, accrualsOutdated, through, onEmployee }: {
  period: string;
  accruals: Accrual[];
  sourceError?: string;
  evidence: { asOf: string; cashCheckedAt: string; agreement: ZalinaAgreementRead | null; documentsFor: (name: string) => Pick<PayrollPlanInput, 'documents' | 'allocatedAmounts' | 'assignments' | 'allocationIssues' | 'reconciliationIssue' | 'postedFirstPayout' | 'postedInstallments'> } | null;
  approved: boolean;
  accrualsOutdated: boolean;
  through?: string;
  onEmployee: (name: string) => void;
}) {
  const hasMonthlyAccruals = accruals.some(row => !row.midMonthOnly);
  const status = !hasMonthlyAccruals ? 'Ведомость пока недоступна'
    : approved ? 'Ведомость утверждена' : accrualsOutdated ? 'Показан предыдущий расчёт' : 'Рабочий расчёт';
  const dateLabel = through && Number.isFinite(Date.parse(through))
    ? new Intl.DateTimeFormat('ru-RU', { day: 'numeric', month: 'long', timeZone: 'UTC' }).format(new Date(through))
    : undefined;
  const cashReadLabel = evidence && Number.isFinite(Date.parse(evidence.cashCheckedAt))
    ? new Intl.DateTimeFormat('ru-RU', {
      day: 'numeric', month: 'long', hour: '2-digit', minute: '2-digit', timeZone: 'Europe/Moscow',
    }).format(new Date(evidence.cashCheckedAt)) + ' МСК'
    : undefined;
  const source = {
    status, approved, accrualThrough: dateLabel, cashReadLabel, sourceUnavailable: Boolean(sourceError), accrualsOutdated,
  };
  if (!accruals.length || !evidence) return <PayrollUpcomingPayments source={source} dates={[]}
    message={sourceError || (!evidence ? 'Сверяем расходники из 1С.' : 'Загружаем начисления за выбранный месяц.')} />;

  const plans = accruals.map(row => ({ name: row.name, midMonthOnly: row.midMonthOnly, plan: buildEmployeePaymentPlan({
    ...row, ...evidence.documentsFor(row.name),
  }, period, evidence.agreement, evidence.asOf) }));
  const humanDay = (date: string) => new Date(`${date}T00:00:00Z`).toLocaleDateString('ru-RU', {
    day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC',
  });
  const earningMonth = new Intl.DateTimeFormat('ru-RU', { month: 'long', timeZone: 'UTC' }).format(new Date(`${period}-01`));
  const monthlyDates = [
    { key: 'first', date: nextPayrollDate(period, 1) },
    { key: 'second', date: nextPayrollDate(period, 16) },
    { key: 'other', date: `${period}-25` },
  ] as const;
  const displayRow = (name: string, amount: number | null, basis: string, forecast = false, fromOneC = false): UpcomingPaymentRow => ({
    name: payrollDisplayName(name, period), amount: displayedPayrollPayout(amount, fromOneC),
    basis, forecast, fromOneC, onOpen: () => onEmployee(name),
  });
  const dates = monthlyDates.flatMap(({ key, date }) => {
    const rows = plans.flatMap(({ name, plan, midMonthOnly }) => {
      if (midMonthOnly || !plan.display[key]) return [];
      const basis = key === 'first' ? plan.firstBasis : key === 'second' ? plan.secondBasis : plan.otherBasis;
      const row = displayRow(name, plan.reasons.length ? null : plan.remaining[key],
        plan.reasons.join(' · ') || basis, key === 'first' && plan.firstIsForecast, plan.fromOneC[key]);
      if (row.amount === null) return [row];
      const firstDisplayedDate = plan.display.first ? 'first' : plan.display.second ? 'second' : 'other';
      const paidAmount = key === 'first' ? plan.firstPaid : key === 'second' ? plan.secondPaid : plan.otherPaid;
      return [{
        ...row,
        overpaid: key === firstDisplayedDate ? plan.overpaid : undefined,
        paidAmount: paidAmount || undefined,
        basis: plan.fromOneC[key] ? paidAmount ? '' : 'Начисление по 1С'
          : key === 'other' && paidAmount ? `Оплата за ${earningMonth}` : row.basis,
      }];
    });
    if (!rows.length && key === 'other') return [];
    const separateSchedule = key === 'other';
    const ready = rows.filter(row => row.amount !== null);
    const postedCount = ready.filter(row => row.fromOneC).length;
    const totalLabel = rows.some(row => row.forecast) ? 'Прогноз к выдаче'
      : postedCount ? postedCount === ready.length ? 'По начислениям 1С' : accrualsOutdated ? 'По 1С и предыдущему расчёту' : 'По 1С и ведомости'
      : accrualsOutdated ? separateSchedule ? 'По предыдущему расчёту' : 'К выдаче по предыдущему расчёту' : undefined;
    return [{ key, date, label: humanDay(date), caption: separateSchedule ? `Зарплата за ${earningMonth} · отдельный график` : undefined,
      wide: separateSchedule, amountLabel: separateSchedule ? 'Осталось выдать' : undefined, totalLabel, rows }];
  });
  const midMonth = plans.flatMap(({ name, plan }) => plan.midMonth ? [displayRow(name, plan.midMonth.amount, plan.midMonth.basis)] : []);
  if (midMonth.length) dates.push({ key: 'other', date: `${period}-16`, label: humanDay(`${period}-16`), caption: 'За выходы текущего месяца', wide: true,
    amountLabel: undefined,
    totalLabel: evidence.asOf < `${period}-16` ? 'По выходам на сегодня' : undefined, rows: midMonth });

  const orderedDates = [...dates].sort((a, b) => Number(a.date < evidence.asOf) - Number(b.date < evidence.asOf)
    || a.date.localeCompare(b.date));
  return <PayrollUpcomingPayments source={source} dates={orderedDates.filter(item => item.key === 'other')}
    mainDates={dates.filter(item => item.key !== 'other')}
    employees={plans.filter(row => !row.midMonthOnly).map(row => ({
      name: payrollDisplayName(row.name, period), onOpen: () => onEmployee(row.name),
    }))}
    message={!hasMonthlyAccruals ? 'Пока доступны только подтверждённые выходы к выплате 16-го.'
      : accrualsOutdated ? 'Начисления не обновились. Перед выдачей проверьте актуальную ведомость.' : undefined} />;
}
