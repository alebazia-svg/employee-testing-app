import { payrollDisplayName } from '@/lib/payroll-display-name';
import { buildEmployeePaymentPlan, nextPayrollDate, type PayrollPlanInput } from '@/lib/payroll-upcoming-plan';
import type { ZalinaAgreementRead } from '@/lib/payroll-zalina-agreement';
import { PayrollUpcomingPayments, type UpcomingPaymentRow } from './PayrollUpcomingPayments';

type Accrual = Omit<PayrollPlanInput, 'documents'> & { midMonthOnly?: boolean };

export function PayrollMonthlyPlan({ period, accruals, evidence, sourceUnavailable, approved, accrualsOutdated, through, onEmployee }: {
  period: string;
  accruals: Accrual[];
  sourceUnavailable: boolean;
  evidence: { asOf: string; cashCheckedAt: string; agreement: ZalinaAgreementRead | null; documentsFor: (name: string) => Pick<PayrollPlanInput, 'documents' | 'allocatedAmounts'> } | null;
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
    status, approved, accrualThrough: dateLabel, cashReadLabel, sourceUnavailable, accrualsOutdated,
  };
  if (!accruals.length || !evidence) return <PayrollUpcomingPayments source={source} dates={[]}
    message={sourceUnavailable ? 'Расходники недоступны. Обновите выплаты, чтобы сверить суммы.'
      : !evidence ? 'Сверяем расходники из 1С.' : 'Загружаем начисления за выбранный месяц.'} />;

  const plans = accruals.map(row => ({ name: row.name, midMonthOnly: row.midMonthOnly, plan: buildEmployeePaymentPlan({
    ...row, ...evidence.documentsFor(row.name),
  }, period, evidence.agreement, evidence.asOf) }));
  const humanDay = (date: string) => new Date(`${date}T00:00:00Z`).toLocaleDateString('ru-RU', {
    day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC',
  });
  const monthlyDates = [
    { key: 'first', date: nextPayrollDate(period, 1) },
    { key: 'second', date: nextPayrollDate(period, 16) },
    { key: 'other', date: `${period}-25` },
  ] as const;
  const displayRow = (name: string, amount: number | null, basis: string, forecast = false): UpcomingPaymentRow => ({
    name: payrollDisplayName(name, period), amount, basis, forecast, onOpen: () => onEmployee(name),
  });
  const dates = monthlyDates.flatMap(({ key, date }) => {
    const rows = plans.flatMap(({ name, plan, midMonthOnly }) => !midMonthOnly && plan.display[key] ? [displayRow(
      name, plan.reasons.length ? null : plan.remaining[key],
      plan.reasons.join(' · ') || (key === 'first' ? plan.firstBasis : key === 'second' ? plan.secondBasis : plan.otherBasis),
      key === 'first' && plan.firstIsForecast,
    )] : []);
    if (!rows.length) return [];
    return [{ date, label: humanDay(date), caption: key === 'other' ? 'Выдачи по отдельному графику за текущий месяц' : undefined,
      wide: key === 'other', totalLabel: rows.some(row => row.forecast) ? 'Прогноз к выдаче' : accrualsOutdated ? 'По предыдущему расчёту' : undefined, rows }];
  });
  const midMonth = plans.flatMap(({ name, plan }) => plan.midMonth ? [displayRow(name, plan.midMonth.amount, plan.midMonth.basis)] : []);
  if (midMonth.length) dates.push({ date: `${period}-16`, label: humanDay(`${period}-16`), caption: 'За выходы текущего месяца', wide: true,
    totalLabel: evidence.asOf < `${period}-16` ? 'По выходам на сегодня' : undefined, rows: midMonth });

  const orderedDates = dates.sort((a, b) => Number(a.date < evidence.asOf) - Number(b.date < evidence.asOf)
    || a.date.localeCompare(b.date));
  return <PayrollUpcomingPayments source={source} dates={orderedDates}
    message={!hasMonthlyAccruals ? 'Пока доступны только подтверждённые выходы к выплате 16-го.'
      : accrualsOutdated ? 'Начисления не обновились. Перед выдачей проверьте актуальную ведомость.' : undefined} />;
}
