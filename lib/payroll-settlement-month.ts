import { zalinaAgreementPart, ZALINA_AGREEMENT_NAME } from './payroll-zalina-agreement';
import { FILM_TRAINEE_NAME, timurNovemberAdvanceSplit } from './payroll-trainee';
import type { PayrollCashRead } from './payroll-one-c-payments';
import { confirmedPayrollPaymentBreakdown, payrollPaymentBreakdown, confirmedProcurementAdvance, muhamedCurrentMonthIssue, MUHAMED_ONE_C_REF, MUHAMED_PAYROLL_NAME } from './payroll-payment-breakdown';

type Payment = PayrollCashRead['documents'][number];
export function payrollPaymentDateColumn(period: string, issuedOn: string): 'first' | 'second' | 'other' {
  const [year, month] = period.split('-').map(Number);
  const next = new Date(Date.UTC(year, month, 1)).toISOString().slice(0, 7);
  return issuedOn === `${next}-01` ? 'first' : issuedOn === `${next}-16` ? 'second' : 'other';
}
export type PaymentMonth = { period: string; advance: number; days: number; allocatedAmount?: number; basis: 'document' | 'owner' | 'schedule' | 'reconciled' | 'inferred' | 'confirmed-month' };
// Owner-reviewed document allocations. Exact source facts identify each
// issuance; other blank comments never inherit a month from these cases.
// Bela's Sep 2 issuance deliberately remains unallocated across older debt.
const reconciledPayments = [
  // Bela confirmed both November 2 issuances as October salary on 2026-11-03.
  { employee: 'Ахобекова Залина', key: '93599b3e-d69f-11f1-95c1-002590803daf:1',
    employeeRef: '55161477-dada-11ea-971d-0025901e48ee', documentNumber: '00OF-002016',
    documentDate: '2026-11-02', amount: 7500, period: '2026-10' },
  { employee: 'Чеченова Милана', key: 'b5df83c8-d694-11f1-95c1-002590803daf:1',
    employeeRef: '420e990c-201d-11ef-ac00-002590803daf', documentNumber: '00OF-002013',
    documentDate: '2026-11-02', amount: 2500, period: '2026-10' },
  // Owner-confirmed October salary settlement; keep strict document/recipient facts.
  { employee: MUHAMED_PAYROLL_NAME, key: '1a0d2b56-d604-11f1-95c1-002590803daf:2',
    employeeRef: MUHAMED_ONE_C_REF, documentNumber: '00OF-002011',
    documentDate: '2026-11-01', amount: 16500, period: '2026-10' },
  { employee: 'Тохов Астемир', key: 'f2401c90-a79a-11f1-8f0e-002590803daf:1',
    employeeRef: '0fae75a8-b8d2-11ed-a2b7-0025901e48ee', documentNumber: '00OF-001619',
    documentDate: '2026-09-03', amount: 30000, period: '2026-08' },
  { employee: 'Ахобекова Залина', key: 'dedd8243-af70-11f1-8f0f-002590803daf:1',
    employeeRef: '55161477-dada-11ea-971d-0025901e48ee', documentNumber: '00OF-001681',
    documentDate: '2026-09-13', amount: 3000, period: '2026-08' },
  { employee: 'Улубиев Марат', key: '17ec3a31-c622-11f1-8f13-002590803daf:1',
    employeeRef: '830a355a-aeab-11df-8fe6-00241d5a8bc3', documentNumber: '00OF-001879',
    documentDate: '2026-10-07', amount: 10000, period: '2026-09' },
];
// The owner's existing salary calendar: 1st and 16th pay the previous month.
// Restrict it to the established employees; new people require their own rule.
const scheduledEmployees = new Set([
  'Тохов Астемир', 'Ахобекова Залина', 'Хурзокова Лиана', 'Кумахова Диана',
  'Чеченова Милана', 'Костеренко Магомед', 'Абшаева Зухра', 'Кештова Бэла',
  'Атабиева Марианна', 'Жамбекова Саида', 'Даудова Татьяна', 'Улубиев Марат',
  'СтажерРозница · поклейка (09.2026)', 'Стажёр розницы · поклейка',
]);
export const scheduledPayrollNames = [...scheduledEmployees, MUHAMED_PAYROLL_NAME];

export function confirmedPayrollReceiptPeriod(employee: string, payment: Payment) {
  return reconciledPayments.find(row => row.employee === employee && row.key === payment.key && row.employeeRef === payment.employeeRef
    && row.documentNumber === payment.documentNumber && row.documentDate === payment.documentDate
    && row.amount === payment.amount && !payment.comment.trim())?.period;
}

export function payrollPaymentMonth(employee: string, payment: Payment, inLookback = false): PaymentMonth | null {
  if (!payment.identityConfirmed) return null;
  const split = employee === FILM_TRAINEE_NAME ? timurNovemberAdvanceSplit(payment) : null;
  if (split) return { period: '2026-11', advance: split.november, days: 0, allocatedAmount: split.november, basis: 'owner' };
  const agreement = employee === ZALINA_AGREEMENT_NAME ? zalinaAgreementPart(payment) : null;
  if (agreement) return { ...agreement, basis: 'document' };
  const explicit = confirmedPayrollPaymentBreakdown(employee, payment);
  if (explicit) return {...explicit, basis: payment.advancePeriod ? 'document' : 'owner'};
  // A mixed expense can include different amounts each month. Its explicit
  // month must still agree with the scheduled period of the ordinary payment.
  if (payment.documentDate >= '2026-12-01' && scheduledEmployees.has(employee)) {
    const mixed = payrollPaymentBreakdown(payment, true);
    if (mixed) return { ...mixed, basis: 'document' };
  }

  const reconciled = confirmedPayrollReceiptPeriod(employee, payment);
  if (reconciled) return { period: reconciled, advance: 0, days: 0, basis: 'reconciled' };
  const procurementAdvance = employee === 'Кумыков Мухаммед' ? confirmedProcurementAdvance(payment) : null;
  if (procurementAdvance) return {...procurementAdvance, basis:'owner'};
  if (employee === MUHAMED_PAYROLL_NAME) {
    const currentPeriod = muhamedCurrentMonthIssue(payment);
    if (currentPeriod) return { period: currentPeriod, advance: payment.amount, days: 0, basis: 'schedule' };
  }

  // A complete explicit salary-month comment takes priority over dates.
  const labelledMonth = /^\s*(?:зарплата|заработная плата)\s+за\s+(20\d{2})[-.](0[1-9]|1[0-2])\s*[.]?\s*$/iu.exec(payment.comment);
  if (labelledMonth && (inLookback || payment.documentDate >= '2026-11-01')) {
    const period = `${labelledMonth[1]}-${labelledMonth[2]}`;
    if (period <= payment.documentDate.slice(0, 7)) return { period, advance: 0, days: 0, basis: 'document' };
  }

  // From the confirmed October issue, Marat receives salary for the month of
  // the cash issue. Reviewed historical documents and explicit months above win.
  if (employee === 'Улубиев Марат' && payment.documentDate >= '2026-10-26') {
    return payment.employeeRef.toLowerCase() === '830a355a-aeab-11df-8fe6-00241d5a8bc3' && !payment.comment.trim()
      ? { period: payment.documentDate.slice(0, 7), advance: 0, days: 0, basis: 'schedule' } : null;
  }
  // Extra wording (especially an unparsed advance) must never be overridden by date.
  const scheduled = scheduledEmployees.has(employee)
    || (employee === MUHAMED_PAYROLL_NAME && payment.documentDate >= '2026-12-01' && payment.documentDate.endsWith('-01') && payment.employeeRef.toLowerCase() === MUHAMED_ONE_C_REF);
  if (!scheduled || payment.comment.trim()
      || !/^20\d{2}-\d{2}-(01|16)$/.test(payment.documentDate)) return null;
  const [year, month] = payment.documentDate.split('-').map(Number);
  return {period:new Date(Date.UTC(year,month-2,1)).toISOString().slice(0,7),advance:0,days:0,basis:'schedule'};
}
