import { moscowDateKey, parseOneCDateTime } from './one-c-date';

type DocumentType = 'sale_check' | 'return_check';
export type RetailCheckKey = { documentRef: string; documentType: DocumentType; shiftRef: string; day: string };
export type RetailCheckReport = RetailCheckKey & { reportRef: string; reportDay: string };

const uuid = /^[a-f\d]{8}(?:-[a-f\d]{4}){3}-[a-f\d]{12}$/i;

function record(value: unknown): Record<string, unknown> | null {
  return value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : null;
}

function sourceDay(value: unknown) {
  const date = typeof value === 'string' ? parseOneCDateTime(value) : null;
  return date ? moscowDateKey(date) : null;
}

export function readRetailCheckEvidence(value: unknown, expected: RetailCheckKey) {
  const root = record(value);
  if (root?.ok !== true || root.mode !== 'read-only-diagnostics' || root.partial !== false || root.truncated !== false
    || root.document_type_filter !== expected.documentType || root.document_ref_filter !== expected.documentRef
    || root.date_from !== expected.day || root.date_to !== expected.day
    || !Array.isArray(root.warnings) || root.warnings.length || !Array.isArray(root.documents) || root.documents.length !== 1) return null;

  const check = record(root.documents[0]);
  if (check?.document_ref !== expected.documentRef || check.document_type !== expected.documentType
    || sourceDay(check.document_datetime) !== expected.day || check.cash_shift_ref !== expected.shiftRef
    || check.posted !== true || check.deletion_mark !== false
    || check.cash_register_matches_shift !== true || check.check_status !== 'Чек пробит'
    || !Array.isArray(check.reports) || check.report_count !== check.reports.length) return null;

  const active = check.reports.map(record).filter(report => report?.report_posted === true && report.report_deletion_mark === false);
  const reportRef = active[0]?.report_ref;
  const reportDay = sourceDay(active[0]?.report_datetime);
  const report = check.shift_posted === true && active.length === 1 && typeof reportRef === 'string' && uuid.test(reportRef) && reportDay
    ? { ...expected, reportRef, reportDay } : null;
  return { report, noReport: check.report_count === 0, cashRegisterRef: check.cash_register_ref, organizationRef: check.organization_ref };
}

export function readRetailCheckReport(value: unknown, expected: RetailCheckKey): RetailCheckReport | null {
  return readRetailCheckEvidence(value, expected)?.report ?? null;
}

type ProductBalance = {
  complete: boolean;
  reportRef: string;
  productRef: string;
  /** Cashier identity must agree with the manager in the payroll register. */
  employeeRef: string;
  saleUnits: number;
  returnUnits: number;
  postedUnits: number;
};

export function isRetailReceiptReturnAlreadyNetted(input: {
  sale: RetailCheckReport;
  refund: RetailCheckReport;
  originalCheckRef: string;
  sellerRef: string;
  productRef: string;
  returnedUnits: number;
  balance: ProductBalance;
}) {
  const { sale, refund, originalCheckRef, sellerRef, productRef, returnedUnits, balance } = input;
  return sale.documentType === 'sale_check' && refund.documentType === 'return_check'
    && sale.documentRef === originalCheckRef && sale.documentRef !== refund.documentRef
    && sale.shiftRef === refund.shiftRef && sale.reportRef === refund.reportRef
    && sale.day <= refund.day
    && balance.complete && sale.reportRef === balance.reportRef && productRef === balance.productRef
    && Boolean(sellerRef) && sellerRef === balance.employeeRef
    && [returnedUnits, balance.saleUnits, balance.returnUnits, balance.postedUnits].every(Number.isSafeInteger)
    && returnedUnits > 0 && balance.returnUnits >= returnedUnits
    && balance.saleUnits >= balance.returnUnits && balance.postedUnits === balance.saleUnits - balance.returnUnits;
}

type ReportFact = {
  recorderRef: string;
  lineNumber: number | null;
  managerRef: string;
  productRef: string;
  characteristicRef: string;
  quantity: number;
};

/** A separate shift can reverse an existing register line only when the complete
 * check balance proves there is one sale line and one refund line for the item.
 * Mixed or ambiguous report rows require line-level evidence beyond this path.
 */
export function linkRetailReceiptReturnAcrossReports(input: {
  sale: RetailCheckReport;
  refund: RetailCheckReport;
  originalCheckRef: string;
  sellerRef: string;
  refundEmployeeRef: string;
  productRef: string;
  soldUnits: number;
  returnedUnits: number;
  saleBalance: ProductBalance;
  refundBalance: ProductBalance;
  facts: readonly ReportFact[];
}) {
  const { sale, refund, originalCheckRef, sellerRef, refundEmployeeRef, productRef,
    soldUnits, returnedUnits, saleBalance, refundBalance, facts } = input;
  if (sale.documentType !== 'sale_check' || refund.documentType !== 'return_check'
    || originalCheckRef !== sale.documentRef || sale.documentRef === refund.documentRef
    || sale.reportRef === refund.reportRef || sale.shiftRef === refund.shiftRef
    || sale.day > refund.day || !sellerRef || !refundEmployeeRef || !productRef
    || !Number.isSafeInteger(soldUnits) || !Number.isSafeInteger(returnedUnits)
    || returnedUnits <= 0 || returnedUnits > soldUnits
    || !saleBalance.complete || saleBalance.reportRef !== sale.reportRef
    || saleBalance.employeeRef !== sellerRef || saleBalance.productRef !== productRef
    || saleBalance.saleUnits !== soldUnits || saleBalance.returnUnits !== 0 || saleBalance.postedUnits !== soldUnits
    || !refundBalance.complete || refundBalance.reportRef !== refund.reportRef
    || refundBalance.employeeRef !== refundEmployeeRef || refundBalance.productRef !== productRef
    || refundBalance.saleUnits !== 0 || refundBalance.returnUnits !== returnedUnits || refundBalance.postedUnits !== -returnedUnits) return null;

  const candidates = (reportRef: string, employeeRef: string) => facts.filter(row =>
    row.recorderRef === reportRef && row.managerRef === employeeRef && row.productRef === productRef && row.quantity !== 0);
  const originals = candidates(sale.reportRef, sellerRef);
  const returns = candidates(refund.reportRef, refundEmployeeRef);
  if (originals.length !== 1 || returns.length !== 1) return null;
  const [original] = originals;
  const [returned] = returns;
  if (original.quantity !== soldUnits || returned.quantity !== -returnedUnits
    || original.characteristicRef !== returned.characteristicRef
    || !original.lineNumber || !returned.lineNumber
    || !Number.isSafeInteger(original.lineNumber) || !Number.isSafeInteger(returned.lineNumber)
    || original.lineNumber < 1 || returned.lineNumber < 1) return null;
  return { returnKey: `${returned.recorderRef}:${returned.lineNumber}`, originalSaleKey: `${original.recorderRef}:${original.lineNumber}` };
}

export function verifyRetailReportSaleProof(input: {
  reportLine: ReportFact;
  scopeComplete: boolean;
  receipts: readonly { report: RetailCheckReport; cashierRef: string; productRef: string; itemNumber: number; quantity: number }[];
}) {
  const { reportLine, scopeComplete, receipts } = input;
  if (!scopeComplete || !Number.isSafeInteger(reportLine.quantity) || reportLine.quantity <= 0
    || !reportLine.recorderRef || !reportLine.managerRef || !reportLine.productRef) return null;

  const saleDays = new Set<string>();
  const saleLineKeys: string[] = [];
  const shifts = new Set<string>();
  const keys = new Set<string>();
  let postedUnits = 0;
  for (const row of receipts) {
    if (row.report.reportRef !== reportLine.recorderRef || row.productRef !== reportLine.productRef) continue;
    // Report items do not export the source cheque's characteristic. If a
    // different cashier sold the same product, do not infer ownership.
    if (!row.report.shiftRef || row.cashierRef !== reportLine.managerRef
      || !Number.isSafeInteger(row.itemNumber) || row.itemNumber < 1
      || !Number.isSafeInteger(row.quantity) || row.quantity <= 0) return null;
    const key = `${row.report.documentRef}:${row.itemNumber}`;
    if (keys.has(key)) return null;
    keys.add(key);
    shifts.add(row.report.shiftRef);
    if (row.report.documentType === 'sale_check') {
      saleLineKeys.push(key);
      postedUnits += row.quantity;
      saleDays.add(row.report.day);
    } else {
      postedUnits -= row.quantity;
    }
  }

  return shifts.size === 1 && saleDays.size === 1 && postedUnits === reportLine.quantity
    ? { day: [...saleDays][0], saleLineKeys } : null;
}

export function verifyRetailReportSaleDay(input: Parameters<typeof verifyRetailReportSaleProof>[0]) {
  return verifyRetailReportSaleProof(input)?.day ?? null;
}
