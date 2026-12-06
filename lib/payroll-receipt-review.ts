import { matchedPayrollReceiptKeys, type PayrollReceiptClarification } from './payroll-payment-allocation';
import type { Evidence, paymentCardSummary } from './payroll-payment-summary';
import { confirmedPayrollReceiptPeriod } from './payroll-settlement-month';
import { nextPayrollDate } from './payroll-upcoming-plan';

type Receipt = Evidence['cash']['documents'][number];
type ReviewRow = { employee: string; receipt: Receipt; amount: number; basis: string; clarification?: PayrollReceiptClarification };

export function payrollReceiptReview(evidence: Evidence, summaries: { name: string; value: ReturnType<typeof paymentCardSummary> }[]) {
  const { periodKey, cash, ledger, previousMonth } = evidence;
  const matched = matchedPayrollReceiptKeys(cash, ledger);
  if (previousMonth) for (const key of matchedPayrollReceiptKeys(previousMonth.cash, previousMonth.ledger)) matched.add(key);

  const through = nextPayrollDate(periodKey, 16);
  const inPeriod = (receipt: Receipt) => receipt.advancePeriod === periodKey
    || (!receipt.advancePeriod && receipt.documentDate >= `${periodKey}-01` && receipt.documentDate <= through);
  const automatic: ReviewRow[] = [], recorded: ReviewRow[] = [], clarify: ReviewRow[] = [], source: ReviewRow[] = [];
  const handled = new Set<string>();
  for (const { name, value } of summaries) {
    if (!value) continue;
    const monthly = new Map(value.monthly?.currentDocuments.map(part => [part.key, part.amount]));
    for (const receipt of value.documents) {
      handled.add(receipt.key);
      const assignment = value.assignments.get(receipt.key);
      const monthlyAmount = monthly.get(receipt.key);
      const amount = value.monthly ? monthlyAmount : assignment?.period === periodKey ? assignment.allocatedAmount ?? receipt.amount : undefined;
      if (amount !== undefined) {
        const row = { employee: name, receipt, amount };
        if (!matched.has(receipt.key)) source.push({ ...row, basis: 'Нет однозначной строки расхода в движениях 1С' });
        else if (assignment?.basis === 'confirmed-month') recorded.push({ ...row, basis: 'Месяц подтверждён в портале' });
        else if (assignment?.basis === 'owner' || confirmedPayrollReceiptPeriod(name, receipt)) recorded.push({ ...row, basis: 'Ранее подтверждено' });
        else if (assignment?.basis === 'document') recorded.push({ ...row, basis: 'Месяц указан в 1С' });
        else automatic.push({ ...row, basis: value.monthly ? 'По остатку начислений'
          : assignment?.basis === 'schedule' ? 'По графику' : 'По начислениям и выдачам' });
        continue;
      }
      if (value.monthly || assignment) continue;
      const clarification = value.clarifications.get(receipt.key);
      if (!(clarification?.periods.length ? clarification.periods.includes(periodKey) : inPeriod(receipt))) continue;
      if (clarification) clarify.push({ employee: name, receipt, amount: receipt.amount, basis: value.allocationIssues.get(receipt.key) ?? '', clarification });
      else if (value.allocationIssues.has(receipt.key)) source.push({ employee: name, receipt, amount: receipt.amount, basis: value.allocationIssues.get(receipt.key)! });
    }
  }
  for (const receipt of cash.documents) {
    if (!handled.has(receipt.key) && inPeriod(receipt)) source.push({ employee: receipt.employeeName, receipt, amount: receipt.amount,
      basis: 'Проверьте получателя расходника в 1С' });
  }
  for (const group of [automatic, recorded, clarify, source]) group.sort((a, b) => a.receipt.documentDate.localeCompare(b.receipt.documentDate)
    || a.employee.localeCompare(b.employee, 'ru') || a.receipt.key.localeCompare(b.receipt.key));
  return { automatic, recorded, clarify, source };
}
