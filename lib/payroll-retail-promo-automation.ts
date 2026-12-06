import 'server-only';
import { getPayrollSalesFacts, getSalesRealizationLinks, type OneCPayrollSalesFact } from './one-c';
import { moscowDateKey, parseOneCDateTime } from './one-c-date';
import { getRetailCheckEvidence } from './payroll-retail-promo-receipt-source';
import { retailPromoReceiptPreview } from './payroll-retail-promo-receipt-preview';
import { readCompletePromoReceipts } from './payroll-retail-promo-kkm-source';
import { isRetailReceiptReturnAlreadyNetted, linkRetailReceiptReturnAcrossReports, verifyRetailReportSaleProof, type RetailCheckReport } from './payroll-retail-promo-receipts';
import { calculateRetailPromo, linkRetailPromoRealizationReturns, retailPromo, retailPromoProduct } from './payroll-retail-promo';
import { prepareRetailPromoSnapshot } from './payroll-retail-promo-prepare';
import { buildPayrollOneCPreview, type PayrollOneCPreviewRow } from './payroll-one-c';
import { aggregatePayrollOneCPreviewRows, listDates } from './payroll-one-c-control-snapshots';
import type { PayrollSalesClassificationRule } from './payroll-sales-classification';
import type { PayrollOneCAggregateSourceKind } from './payroll-one-c-control-aggregate';
import type { RetailPromoSnapshotScope } from './payroll-retail-promo-snapshot';

const reportTypes = new Set(['Отчет о розничных продажах', 'Отчёт о розничных продажах']);
const dayOf = (text: string) => {
  const parsed = parseOneCDateTime(text);
  return parsed ? moscowDateKey(parsed) : '';
};
const nextDay = (day: string) => new Date(Date.parse(day + 'T12:00:00Z') + 86400000).toISOString().slice(0, 10);
const keyOf = ({ recorderRef, lineNumber }: OneCPayrollSalesFact) => `${recorderRef}:${lineNumber}`;

function sameSalesRows(actual: PayrollOneCPreviewRow[], expected: readonly PayrollOneCPreviewRow[]) {
  const canonical = (rows: readonly PayrollOneCPreviewRow[]) => rows.map(row => JSON.stringify([
    row.manager, row.managerRef, row.client, row.clientRef, row.category, row.categoryRef,
    row.item, row.productRef, row.article, row.quantity, row.revenue, row.cost, row.grossProfit,
    row.sourceRows, row.costReviewRows, row.costCalculationPendingRows,
  ])).sort().join('\n');
  return canonical(actual) === canonical(expected);
}

async function forEachBounded<T>(input: readonly T[], apply: (item: T) => Promise<void>) {
  let next = 0;
  await Promise.all(Array.from({ length: Math.min(input.length, 3) }, async () => {
    while (next < input.length) await apply(input[next++]);
  }));
}

/** Re-read the published 1C data and reconcile against exactly the baseline
 * consumed by both payroll readers. No partial source can publish a proof. */
export async function refreshRetailPromoProof(
  scope: RetailPromoSnapshotScope,
  monthlyRows: readonly PayrollOneCPreviewRow[],
  rules: PayrollSalesClassificationRule[],
  sourceKind: PayrollOneCAggregateSourceKind = 'DAILY',
) {
  const start = `${scope.periodKey}-01`;
  const source = await getPayrollSalesFacts({ dateFrom: start, dateTo: scope.verifiedThrough, pageSize: 1000, maxPages: 100 });
  if (!source.ok || !source.periodComplete) return null;
  const mapped = source.rows.map(row => ({ ...row, cost: row.reportCost, grossProfit: row.reportGrossProfit }));
  const byDay = new Map<string, typeof mapped>();
  for (const row of mapped) {
    const day = dayOf(row.period);
    if (!day || day < start || day > scope.verifiedThrough) return null;
    const group = byDay.get(day) ?? [];
    group.push(row);
    byDay.set(day, group);
  }
  const slices = sourceKind === 'FINAL'
    ? buildPayrollOneCPreview(mapped).rows
    : listDates(start, scope.verifiedThrough).flatMap(day => buildPayrollOneCPreview(byDay.get(day) ?? []).rows);
  const reconstructed = aggregatePayrollOneCPreviewRows(slices);
  if (!sameSalesRows(reconstructed, monthlyRows)) return null;

  const proven = await readRetailPromoPostingResult(source.rows, start, scope.verifiedThrough);
  return proven ? prepareRetailPromoSnapshot(scope, proven.result, source.rows, monthlyRows, rules) : null;
}

/** Resolve posted sales and explicitly linked returns. A live read may see
 * checks whose shift has no report yet. Those checks do not establish a sale. */
export async function readRetailPromoPostingResult(
  facts: OneCPayrollSalesFact[], start: string, through: string, live = false,
) {
  const promoFacts = facts.filter(fact => fact.warehouseRef === retailPromo.warehouseRef
    && retailPromoProduct(fact) && (fact.quantity !== 0 || fact.revenue !== 0));
  const directEvidence: NonNullable<Awaited<ReturnType<typeof getSalesRealizationLinks>>['links']>[] = [];
  const goodsReturns = promoFacts.filter(fact => fact.recorderType === 'Возврат товаров от клиента' && fact.quantity < 0);
  if (goodsReturns.length) {
    const productRefs = new Set(goodsReturns.map(fact => fact.productRef));
    const relevant = promoFacts.filter(fact => fact.recorderType === 'Реализация товаров и услуг'
      && fact.quantity > 0 && productRefs.has(fact.productRef));
    const refs = [...new Set(relevant.map(fact => fact.recorderRef))];
    if (refs.length > 200) return null;
    let failed = false;
    await forEachBounded(refs, async ref => {
      const value = await getSalesRealizationLinks(ref);
      if (value.ok && value.links?.realization?.ref === ref) directEvidence.push(value.links);
      else failed = true;
    });
    if (failed) return null;
  }
  const links = new Map(linkRetailPromoRealizationReturns(facts, directEvidence));
  const receipts = await readCompletePromoReceipts(start, nextDay(through));
  if (!receipts) return null;
  const reports = new Map<string, RetailCheckReport>();
  const receiptEvidence = new Map<string, NonNullable<Awaited<ReturnType<typeof getRetailCheckEvidence>>>>();
  let metadataFailed = false;
  if (receipts.length > 200) return null;
  await forEachBounded(receipts, async receipt => {
    const evidence = await getRetailCheckEvidence({
      documentRef: receipt.ref, documentType: receipt.type, shiftRef: receipt.shiftRef, day: receipt.day,
    });
    if (evidence) receiptEvidence.set(receipt.ref, evidence);
    if (evidence?.report) reports.set(receipt.ref, evidence.report);
    else metadataFailed = true;
  });
  if (metadataFailed && !live) return null;

  const reportFacts = promoFacts.filter(fact => reportTypes.has(fact.recorderType));
  const scopedReports = new Set(facts.filter(fact => fact.warehouseRef === retailPromo.warehouseRef
    && reportTypes.has(fact.recorderType)).map(fact => fact.recorderRef));
  const items = receipts.flatMap(receipt => {
    const report = reports.get(receipt.ref);
    return report ? receipt.items.map(item => ({
      ...item, itemNumber: item.lineNumber, report, cashierRef: receipt.cashierRef,
    })) : [];
  });
  const dateByReportLine = new Map<string, string>();
  const saleLinesByReportLine = new Map<string, string[]>();
  for (const fact of reportFacts) {
    if (!(fact.quantity > 0) || !retailPromo.employees[fact.managerRef] || dayOf(fact.period) < retailPromo.from) continue;
    const proof = verifyRetailReportSaleProof({ reportLine: fact, scopeComplete: true, receipts: items });
    if (!proof) return null;
    const key = keyOf(fact);
    dateByReportLine.set(key, proof.day);
    if (live) saleLinesByReportLine.set(key, proof.saleLineKeys);
  }

  const receiptsByRef = new Map(receipts.map(receipt => [receipt.ref, receipt]));
  const balance = (reportRef: string, productRef: string, employeeRef: string) => {
    const scopedItems = items.filter(item => item.report.reportRef === reportRef && item.productRef === productRef && item.cashierRef === employeeRef);
    return {
      complete: true, reportRef, productRef, employeeRef,
      saleUnits: scopedItems.filter(item => item.report.documentType === 'sale_check').reduce((n, item) => n + item.quantity, 0),
      returnUnits: scopedItems.filter(item => item.report.documentType === 'return_check').reduce((n, item) => n + item.quantity, 0),
      postedUnits: reportFacts.filter(fact => fact.recorderRef === reportRef && fact.productRef === productRef
        && fact.managerRef === employeeRef).reduce((n, fact) => n + fact.quantity, 0),
    };
  };

  for (const refund of receipts) {
    if (refund.type !== 'return_check' || refund.day < retailPromo.from) continue;
    const original = receiptsByRef.get(refund.originalRef ?? '');
    const refundReport = reports.get(refund.ref);
    if (!refundReport) continue;
    if (!original) {
      if (scopedReports.has(refundReport.reportRef)) return null;
      continue;
    }
    const saleReport = reports.get(original.ref);
    if (!saleReport || !scopedReports.has(saleReport.reportRef) || !retailPromo.employees[original.cashierRef]
      || original.day < retailPromo.from || original.day > retailPromo.through) continue;

    for (const item of refund.items) {
      const origin = original.items.filter(row => row.productRef === item.productRef);
      if (origin.length !== 1 || refund.items.filter(row => row.productRef === item.productRef).length !== 1) return null;
      const common = {
        sale: saleReport, refund: refundReport, originalCheckRef: original.ref,
        sellerRef: original.cashierRef, productRef: item.productRef, returnedUnits: item.quantity,
      };
      const saleBalance = balance(saleReport.reportRef, item.productRef, original.cashierRef);
      if (saleReport.reportRef === refundReport.reportRef && original.cashierRef === refund.cashierRef
        && isRetailReceiptReturnAlreadyNetted({ ...common, balance: saleBalance })) continue;
      const link = linkRetailReceiptReturnAcrossReports({
        ...common, refundEmployeeRef: refund.cashierRef, soldUnits: origin[0].quantity, facts: reportFacts,
        saleBalance, refundBalance: balance(refundReport.reportRef, item.productRef, refund.cashierRef),
      });
      if (!link || (links.has(link.returnKey) && links.get(link.returnKey) !== link.originalSaleKey)) return null;
      links.set(link.returnKey, link.originalSaleKey);
    }
  }

  const result = calculateRetailPromo(facts, through, links, dateByReportLine);
  return result.issues.length ? null : { result, saleLinesByReportLine, receiptPreview: live ? retailPromoReceiptPreview(receipts, receiptEvidence, new Set(facts.filter(fact => reportTypes.has(fact.recorderType)).map(fact => fact.recorderRef))) : [] };
}
