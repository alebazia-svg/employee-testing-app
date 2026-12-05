import type { PayrollRequiredAction } from './employee-payroll-access';
import { employeeRetailPromoLabel, type EmployeeEarning } from './employee-payroll-estimate';
import { readRetailPromoBreakdown, type RetailPromoBreakdown } from './payroll-retail-promo-breakdown';

export type EmployeePayrollReceipt = { date: string; amount: number; advance: boolean };
export type EmployeePayrollView = { month: string; state: 'unavailable' | 'current_estimate' | 'confirmed' | 'requires_action'; action?: PayrollRequiredAction; daysUnmarked?: boolean; estimatedAccrued?: number; earnings?: EmployeeEarning[]; savedAdvance?: number | null; verifiedThrough?: string; accrued?: number; retailPromoBonus?: number; retailPromoBreakdown?: RetailPromoBreakdown; paid?: number | null; remaining?: number | null; paymentBasis?: 'statement'; creditedFromEarlier?: number; creditedToNextMonth?: number; confirmedAdvanceDebt?: number; remainingAdvanceDebt?: number; sourceFallback?: boolean; accrualOnly?: true; awaitingFirstEstimate?: true; checkedAt?: string; receipts?: EmployeePayrollReceipt[] };

export function validConfirmedPayrollPayments(row: Pick<EmployeePayrollView, 'paid' | 'remaining' | 'accrued' | 'paymentBasis'
  | 'creditedFromEarlier' | 'creditedToNextMonth' | 'confirmedAdvanceDebt' | 'remainingAdvanceDebt'>) {
  const { paid, remaining, accrued, paymentBasis, creditedFromEarlier = 0, creditedToNextMonth = 0 } = row;
  const amount = (value: unknown): value is number => typeof value === 'number' && Number.isFinite(value) && value >= 0;
  if (!amount(accrued) || !amount(paid) || !amount(remaining) || !amount(creditedFromEarlier) || !amount(creditedToNextMonth) || row.confirmedAdvanceDebt) return false;
  if (row.remainingAdvanceDebt !== undefined && (!amount(row.remainingAdvanceDebt) || row.remainingAdvanceDebt === 0
    || !!creditedToNextMonth || remaining !== 0)) return false;
  // A verified cash plan can differ from earnings because of 1C postings, cash rounding or outside payers.
  if (paymentBasis === 'statement') return !creditedFromEarlier && !row.remainingAdvanceDebt && (!creditedToNextMonth || remaining === 0);
  return paymentBasis === undefined && (!creditedToNextMonth || remaining === 0 && !creditedFromEarlier)
    && Math.round((paid + remaining + creditedFromEarlier - creditedToNextMonth) * 100) === Math.round(accrued * 100);
}

// A refresh failure belongs in the existing ADMIN operation audit. It must
// not alarm an employee who already has a usable, dated salary projection.
export function employeePayrollErrorNotice(value: EmployeePayrollView | null, error: string) {
  if (!error || value && value.state !== 'unavailable') return null;
  return error === 'Войдите в приложение заново.' ? error : 'Расчёт временно недоступен.';
}

export function validEmployeePayrollView(value: unknown, month: string): value is EmployeePayrollView {
  if (!value || typeof value !== 'object') return false;
  const row = value as EmployeePayrollView;
  const amount = (value: unknown) => typeof value === 'number' && Number.isFinite(value) && value >= 0;
  const finite = (value: unknown) => typeof value === 'number' && Number.isFinite(value);
  if (row.month !== month) return false;
  if (row.remainingAdvanceDebt !== undefined && (!amount(row.remainingAdvanceDebt) || row.remainingAdvanceDebt === 0
    || (row.state === 'unavailable' ? row.paid != null || row.remaining != null : row.state !== 'confirmed' || !validConfirmedPayrollPayments(row)))) return false;
  if (row.paymentBasis !== undefined && (row.state !== 'confirmed' || !validConfirmedPayrollPayments(row))) return false;
  if (row.creditedFromEarlier !== undefined && (!amount(row.creditedFromEarlier)
    || row.state !== 'current_estimate' && row.state !== 'confirmed')) return false;
  if (row.creditedToNextMonth !== undefined && (row.state !== 'confirmed' || !amount(row.creditedToNextMonth)
    || row.creditedToNextMonth <= 0 || !amount(row.paid) || row.remaining !== 0 || row.creditedFromEarlier)) return false;
  if (row.confirmedAdvanceDebt !== undefined && (row.state !== 'confirmed' || !amount(row.confirmedAdvanceDebt)
    || row.confirmedAdvanceDebt <= 0 || row.paid != null || row.remaining != null || row.creditedFromEarlier || row.creditedToNextMonth)) return false;
  if (row.retailPromoBonus !== undefined && (row.state !== 'confirmed' || month !== '2026-12'
    || !Number.isSafeInteger(row.retailPromoBonus) || row.retailPromoBonus % 100 !== 0)) return false;
  if (row.retailPromoBreakdown !== undefined) {
    const promoAmount = row.state === 'current_estimate' && Array.isArray(row.earnings)
      ? row.earnings.find(item => item?.label === employeeRetailPromoLabel)?.amount : row.retailPromoBonus;
    if (month !== '2026-12' || !readRetailPromoBreakdown(row.retailPromoBreakdown, promoAmount)) return false;
  }
  if (row.daysUnmarked !== undefined && (row.daysUnmarked !== true || row.state !== 'current_estimate'
    || !Array.isArray(row.earnings) || row.earnings.some(item => !item || item.label === 'Выходы'))) return false;
  if (row.sourceFallback !== undefined && typeof row.sourceFallback !== 'boolean') return false;
  if (row.accrualOnly !== undefined && (row.accrualOnly !== true || row.state !== 'current_estimate' || !row.sourceFallback || row.savedAdvance != null)) return false;
  if (row.awaitingFirstEstimate !== undefined && (row.awaitingFirstEstimate !== true || row.state !== 'unavailable')) return false;
  if (row.receipts !== undefined && (row.state !== 'confirmed' || !amount(row.paid) || !Array.isArray(row.receipts)
    || !row.receipts.every(receipt => receipt && /^20\d{2}-\d{2}-\d{2}$/.test(receipt.date) && amount(receipt.amount) && typeof receipt.advance === 'boolean')
    || row.receipts.reduce((sum, receipt) => sum + Math.round(receipt.amount * 100), 0) !== Math.round(row.paid! * 100))) return false;
  if (row.sourceFallback && (row.state === 'current_estimate'
    ? !/^20\d{2}-\d{2}-\d{2}$/.test(row.verifiedThrough ?? '') || !row.verifiedThrough?.startsWith(`${month}-`)
    : !row.checkedAt || !Number.isFinite(Date.parse(row.checkedAt)))) return false;
  if (row.state === 'unavailable') return true;
  if(row.state==='requires_action')return !!row.action && ['schedule','start','finish','days_review'].includes(row.action.kind)
    && ['title','message','label','href'].every(key=>typeof row.action![key as keyof PayrollRequiredAction]==='string')
    && /^\/employee(?:[/?#]|$)/.test(row.action.href) && !/[\\\u0000-\u0020]/.test(row.action.href)
    && row.estimatedAccrued===undefined&&row.accrued===undefined&&row.earnings===undefined;
  if (row.state === 'current_estimate') return finite(row.estimatedAccrued) && Array.isArray(row.earnings)
    && row.earnings.every(item => item && typeof item.label === 'string' && finite(item.amount))
    && row.earnings.reduce((sum, item) => sum + item.amount, 0) === row.estimatedAccrued
    && (row.savedAdvance == null || amount(row.savedAdvance));
  return row.state === 'confirmed' && amount(row.accrued)
    && ((row.paid == null && row.remaining == null) || validConfirmedPayrollPayments(row));
}

export function employeePayrollMonthAt(now = new Date()) {
  return new Intl.DateTimeFormat('sv-SE', { timeZone: 'Europe/Moscow', year: 'numeric', month: '2-digit' }).format(now);
}
export function employeePayrollMonths(current: string) {
  const previous = new Date(`${current}-01T12:00:00Z`);
  previous.setUTCMonth(previous.getUTCMonth() - 1);
  return [current, previous.toISOString().slice(0, 7)];
}
export function employeePaidPayrollMonths(current: string) {
  return employeePayrollMonths(employeePayrollMonths(current)[1]);
}
// One sleeping timer, bounded below the browser's maximum timeout. No polling
// requests; rollover is also rechecked on foreground/focus.
export function employeePayrollMonthDelay(now = new Date()) {
  const month = employeePayrollMonthAt(now);
  const next = new Date(`${month}-01T12:00:00Z`);
  next.setUTCMonth(next.getUTCMonth() + 1);
  const boundary = Date.parse(`${next.toISOString().slice(0, 7)}-01T00:00:00+03:00`);
  return Math.max(1, Math.min(86400000, boundary - now.getTime()));
}

/** Two visible months only; unavailable evidence invalidates a former result. */
export function rememberEmployeePayroll(previous: ReadonlyMap<string, EmployeePayrollView>, value: EmployeePayrollView, months: readonly string[]) {
  const visible = months.slice(0, 2);
  const next = new Map([...previous].filter(([month]) => visible.includes(month)));
  if (visible.includes(value.month) && value.state !== 'unavailable') next.set(value.month, value);
  else next.delete(value.month);
  return next;
}
