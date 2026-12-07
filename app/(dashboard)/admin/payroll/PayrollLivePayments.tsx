'use client';
import { payrollDisplayName } from '@/lib/payroll-display-name';
import { useEffect, useState, type ReactNode } from 'react';
import { ChevronRight, RefreshCw, Tag } from 'lucide-react';
import { PayrollSettlementTolerance } from './PayrollSettlementTolerance';
import { PayrollSettlementChanges } from './PayrollSettlementChanges';
import PayrollReceiptReview from './PayrollReceiptReview';
import { paymentCardSummary, usePayrollPaymentEvidence, type PayrollPaymentRead } from './PayrollPaymentEvidence';
import { payrollPaymentDateColumn } from '@/lib/payroll-settlement-month';
import { buildEmployeePaymentPlan, FIRST_PLANNED_PERIOD, nextPayrollDate, payrollPayoutForSlot, type PayrollPlanInput } from '@/lib/payroll-upcoming-plan';
import { buildMonthlyPaymentPlans, PayrollMonthlyPlan, remainingMonthlyPayment, type MidMonthPayment } from './PayrollMonthlyPlan';
import { payrollPlanSource, verifiedHistoricalPayrollRemainingMinor } from '@/lib/payroll-payment-summary';
import { payrollPayoutWithinTolerance, postedPayrollRemainingMinor } from '@/lib/payroll-settlement-tolerance';
import { payrollReceiptReview } from '@/lib/payroll-receipt-review';
import { payrollRolloverDate, projectFullyPaidPlan, type PayrollRolloverScenario } from '@/lib/payroll-rollover-preview';
import { retailPromoPeriodDates } from '@/lib/payroll-retail-promo-period';
import { currentPayrollSettlement, completeSettlementTotal } from '@/lib/payroll-current-export';
import { MUHAMED_DAY_NAME } from '@/lib/payroll-muhamed-day-source';
import { MUHAMED_SPLIT_FROM, muhamedConfirmedAttendance } from '@/lib/payroll-muhamed-schedule';
import type { PayrollAttendancePreviewResponse } from '@/lib/payroll-calculation-engine';
import { useRetailPromoLive } from '@/components/useRetailPromoLive';
const money=(v:number)=>v.toLocaleString('ru-RU',{style:'currency',currency:'RUB',minimumFractionDigits:0,maximumFractionDigits:2});
const shortPaymentDate = new Intl.DateTimeFormat('ru-RU', { day: 'numeric', month: 'long', timeZone: 'UTC' });
const formatPaymentDate = (date: string) => shortPaymentDate.format(new Date(`${date}T00:00:00Z`));
const monthLabel = (key: string) => new Intl.DateTimeFormat('ru-RU', { month: 'long', timeZone: 'UTC' })
  .format(new Date(`${key}-01T00:00:00Z`));

function paymentBalance(name: string, value: ReturnType<typeof paymentCardSummary>) {
  if (!value) return { amount: null, kind: 'identity', reason: 'Получатель не сопоставлен в 1С' };
  const amount = currentPayrollSettlement(name, value).remaining;
  if (value.unassigned) return { amount: null, kind: 'month', reason: value.unassigned === 1 ? [...value.allocationIssues.values()][0] : 'Есть несверенные расходники' };
  if (value.reconciliationIssue) return { amount: null, kind: 'source', reason: value.reconciliationIssue };
  if (value.accruedInOneC == null) return { amount: null, kind: 'accrual', reason: 'Нет подтверждённого начисления' };
  return { amount, kind: 'balance', reason: amount === null ? 'Общий остаток 1С не разбит по месяцам' : '' };
}

export default function PayrollLivePayments({enabled,read,names,periodPicker,onEmployee,children,plan,isSnapshot=false,compactReconciliation=true,onTabChange,entryPeriods,currentAccrualThrough,hasPromoDetails,layoutReview=false,automaticCloseEnabled=false,rolloverScenario,closedPaymentPeriod,closedPaymentAutomatically,paymentReview,initialTab="accruals"}:{initialTab?:"accruals"|"payments";onTabChange?:(from:"accruals"|"payments",to:"accruals"|"payments",period?:string)=>void;entryPeriods?:Record<"accruals"|"payments",string>;currentAccrualThrough?:string;hasPromoDetails?:boolean;layoutReview?:boolean;automaticCloseEnabled?:boolean;rolloverScenario?:PayrollRolloverScenario;closedPaymentPeriod?:string;closedPaymentAutomatically?:boolean;paymentReview?:{period:string;status:'changed'|'audit-unavailable'};enabled:boolean;read:Pick<PayrollPaymentRead, 'data' | 'error' | 'retry'> & Partial<Pick<PayrollPaymentRead, 'archivePayments' | 'archiveAction' | 'loading'>>;names:string[];periodPicker:ReactNode;onEmployee:(name:string)=>void;children:ReactNode;isSnapshot?:boolean;compactReconciliation?:boolean;plan?:{
  period: string;
  approved: boolean;
  awaitingAccruals?: boolean;
  toDate?: boolean;
  accrualsOutdated: boolean;
  through?: string;
  accruals: (Omit<PayrollPlanInput, 'documents'> & { midMonthOnly?: boolean; scheduledSalary?: number })[];
}}) {
  const [tab,setTab]=useState(initialTab);
  const [lastOverview, setLastOverview] = useState<{
    period: string; date: string; amount: number | null; missing: number; late: boolean; through?: string; preliminary: boolean;
  } | null>(null);
  function openTab(next: typeof tab, period?: string) {
    onTabChange?.(tab, next, period);
    setTab(next);
  }
  const activeAccruals = plan?.period === read.data?.periodKey && !plan?.accrualsOutdated ? plan?.accruals : undefined;
  const summaries=names.map(name=>({name,value:paymentCardSummary(read.data,name,names,
    activeAccruals?.find(row => row.name === name && !row.midMonthOnly))}));
  const allMatched = summaries.length > 0 && summaries.every(row => row.value !== null);
  const confirmedArchive = read.data?.archive?.status === 'archived' || read.data?.archiveSourceUnavailable;
  const archivedRows = confirmedArchive ? read.data?.archivedRows : undefined;
  const sourceSummaryTotal = (key: 'paid' | 'advances') => archivedRows
    ? archivedRows.reduce((sum, row) => sum + (key === 'paid' ? row.paidMinor : row.advanceMinor), 0) / 100
    : summaries.reduce((sum, { value }) => sum + Math.round((value ? key === 'paid' ? value.periodPaid : value.advances : 0) * 100), 0) / 100;
  const period=read.data?.periodKey;
  const paymentMonth=period ? new Date(Date.UTC(Number(period.slice(0,4)),Number(period.slice(5,7)),1)).toLocaleDateString('ru-RU',{month:'2-digit',year:'numeric',timeZone:'UTC'}) : '';
  const earningLabel=period ? new Date(`${period}-01T00:00:00Z`).toLocaleDateString('ru-RU',{month:'long',year:'numeric',timeZone:'UTC'}).replace(' г.','') : 'выбранный месяц';
  const payoutLabel=period ? new Date(Date.UTC(Number(period.slice(0,4)),Number(period.slice(5,7)),1)).toLocaleDateString('ru-RU',{month:'long',year:'numeric',timeZone:'UTC'}).replace(' г.','') : 'следующий месяц';
  // Display-only owner-confirmed terms for the reviewed periods; never allocate money from these labels.
  const firstPaymentNote = (name: string) => period === '2026-09' || period === '2026-10'
    ? name === 'Тохов Астемир' ? 'По договорённости'
      : ['Абшаева Зухра', 'Хурзокова Лиана'].includes(name) ? 'По графику — полностью' : null
    : null;
  const paymentRows = summaries.map(({name,value}) => {
    const totals={first:0,second:0,advance:0,other:0};
    const advanceDates = new Set<string>();
    const otherPaymentDates = new Set<string>();
    for(const doc of value?.documents??[]){
      const part=value?.assignments.get(doc.key);
      if(!part || part.period!==period)continue;
      const advance = Math.round(part.advance * 100);
      const column = payrollPaymentDateColumn(period!, doc.documentDate);
      const payment = Math.round((part.allocatedAmount ?? doc.amount) * 100) - advance;
      totals.advance += advance;
      if (advance > 0) advanceDates.add(doc.documentDate);
      totals[column] += payment;
      if (column === 'other' && payment > 0) otherPaymentDates.add(doc.documentDate);
    }
    if(value?.monthly){
      totals.first=0;totals.second=0;totals.other=0;totals.advance=Math.round(value.monthly.advances*100);
      advanceDates.clear();
      for(const part of value.monthly.currentDocuments){
        const doc=value.documents.find(d=>d.key===part.key)!;
        if (doc.advancePeriod === period) advanceDates.add(doc.documentDate);
        else if (!doc.advancePeriod) totals[payrollPaymentDateColumn(period!, doc.documentDate)] += Math.round(part.amount * 100);
      }
    }
    const otherPaymentDate = name === 'Улубиев Марат' && otherPaymentDates.size === 1
      ? formatPaymentDate([...otherPaymentDates][0]) : null;
    return {name,value,totals,advanceDates:[...advanceDates].sort(),otherPaymentDate};
  });
  const showPlan = plan && plan.period >= FIRST_PLANNED_PERIOD;
  const currentPeriod = entryPeriods?.accruals;
  const alongsidePeriod = tab === 'payments' && enabled && layoutReview && !isSnapshot && !rolloverScenario
    && showPlan && currentPeriod && currentPeriod >= MUHAMED_SPLIT_FROM
    && currentPeriod === nextPayrollDate(plan.period, 16).slice(0, 7) ? currentPeriod : null;
  const alongsideRead = usePayrollPaymentEvidence(alongsidePeriod);
  const { value: alongsideAttendance } = useRetailPromoLive<PayrollAttendancePreviewResponse>(alongsidePeriod
    ? `/api/admin/payroll/attendance-preview?month=${Number(alongsidePeriod.slice(5)) - 1}&year=${alongsidePeriod.slice(0, 4)}`
    : null, { keepLastOnFailure: true });
  let alongsidePayment: MidMonthPayment | undefined;
  if (alongsidePeriod) {
    const currentCash = alongsideRead.data?.cash;
    const confirmedAttendance = muhamedConfirmedAttendance(alongsidePeriod, alongsideAttendance);
    const currentPayout = currentCash && buildEmployeePaymentPlan({
      name: MUHAMED_DAY_NAME, grossPay: 0, dayPay: 0, fixedDeduction: 0, advance: 0,
      ...payrollPlanSource(paymentCardSummary(alongsideRead.data, MUHAMED_DAY_NAME, names)),
      midMonthAttendance: confirmedAttendance,
    }, alongsidePeriod, null, currentCash.dateTo).midMonth;
    alongsidePayment = {
      date: `${alongsidePeriod}-16`, name: MUHAMED_DAY_NAME,
      amount: alongsideRead.error ? null : currentPayout?.amount ?? null,
      paidAmount: currentPayout?.paid || undefined,
      basis: alongsideRead.error ? 'Выдачи за текущий месяц не сверены'
        : currentPayout?.basis ?? (alongsideRead.loading ? 'Сверяем выдачи за текущий месяц' : 'Выдачи за текущий месяц не сверены'),
      onOpen: () => openTab('payments', alongsidePeriod),
    };
  }
  const hasUnassignedPayments = summaries.some(row => row.value?.unassigned);
  const paymentsComplete = allMatched && !hasUnassignedPayments && summaries.every(row => !row.value?.reconciliationIssue);
  const cashThrough = compactReconciliation && read.data
    ? new Intl.DateTimeFormat('ru-RU', { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC' })
      .format(new Date(read.data.cash.dateTo))
    : null;
  const paidColumns = [['first', `01.${paymentMonth}`], ['second', `16.${paymentMonth}`],
    ['advance', 'Авансы'], ['other', 'В другие дни']] as const;
  const columnTotal = (key: typeof paidColumns[number][0]) => statementRows.reduce((sum, row) => sum + row.totals[key], 0);
  const paidCell = (amount: number, complete: boolean) => amount !== 0 ? money(amount / 100)
    : complete ? null : <span aria-label='Нет подтверждённой суммы'>—</span>;
  const knownPaid = allMatched || summaries.some(row => row.value);
  const planEvidence = showPlan && read.data?.periodKey === plan.period ? {
    asOf: rolloverScenario ? payrollRolloverDate : read.data.cash.dateTo,
    cashCheckedAt: read.data.cash.checkedAt,
    agreement: read.data.agreement ?? null,
    documentsFor: (name: string) => payrollPlanSource(summaries.find(row => row.name === name)?.value),
  } : null;
  const settlementDetails = read.data?.settlementDetails;
  const detailsByEmployee = new Map(settlementDetails?.map(row => [row.name, row]));
  const basePlans = (tab === 'payments' || plan?.period === entryPeriods?.payments) && planEvidence && plan
    ? buildMonthlyPaymentPlans(plan.accruals, plan.period, planEvidence,
      plan.approved && !plan.toDate && !plan.accrualsOutdated ? detailsByEmployee : undefined) : [];
  const showHypotheticalIssues = rolloverScenario === 'paid' && plan?.period === '2026-11';
  const projection = new Map(showHypotheticalIssues
    ? basePlans.filter(row => !row.midMonthOnly).map(row => [row.name, projectFullyPaidPlan(row.plan)])
    : []);
  const projectedIssuedMinor = [...projection.values()].reduce((sum, row) => sum + row.addedMinor, 0);
  const summaryTotal = (key: 'paid' | 'advances') =>
    sourceSummaryTotal(key) + (key === 'paid' ? projectedIssuedMinor / 100 : 0);
  const plans = basePlans.map(row => projection.has(row.name) ? { ...row, plan: projection.get(row.name)!.plan } : row);
  const overviewPeriod = entryPeriods?.payments;
  const overviewMatches = Boolean(overviewPeriod && plan?.period === overviewPeriod);
  const overviewDates = overviewPeriod && overviewMatches && planEvidence && !plan?.accrualsOutdated
    ? ([1, 16] as const).map(day => {
      const slot = day === 1 ? 'first' : 'second';
      const rows = plans.filter(row => !row.midMonthOnly && row.plan.display[slot])
        .map(row => payrollPayoutForSlot(row.plan, slot));
      const known = rows.filter(amount => amount !== null);
      const date = nextPayrollDate(overviewPeriod, day);
      return { period: overviewPeriod, date, amount: known.length ? known.reduce((sum, amount) => sum + amount, 0) : null,
        missing: rows.length - known.length, late: date < planEvidence.asOf, through: plan?.through, preliminary: !plan?.approved };
    }).filter(row => row.missing || (row.amount ?? 0) > 0)
    : [];
  const latestOverview = overviewDates.find(row => !row.late) ?? overviewDates[0];
  const overviewDate = latestOverview?.date;
  const overviewAmount = latestOverview?.amount;
  const overviewMissing = latestOverview?.missing;
  const overviewLate = latestOverview?.late;
  const overviewThrough = latestOverview?.through;
  const overviewPreliminary = latestOverview?.preliminary;
  useEffect(() => {
    if (!overviewMatches || !overviewPeriod) return;
    setLastOverview(overviewDate && overviewMissing !== undefined && overviewLate !== undefined
      ? { period: overviewPeriod, date: overviewDate, amount: overviewAmount ?? null, missing: overviewMissing, late: overviewLate, through: overviewThrough, preliminary: Boolean(overviewPreliminary) }
      : null);
  }, [overviewMatches, overviewPeriod, overviewDate, overviewAmount, overviewMissing, overviewLate, overviewThrough, overviewPreliminary]);
  const overview = overviewMatches ? latestOverview
    : lastOverview?.period === overviewPeriod ? lastOverview : undefined;
  const plansByEmployee = new Map(plans.map(row => [row.name, row]));
  const archivedByEmployee = new Map(archivedRows?.map(row => [row.name, row]));
  const balanceFor = (name: string, value: ReturnType<typeof paymentCardSummary>) => {
    if (showPlan) return { ...remainingMonthlyPayment(plansByEmployee.get(name)), kind: 'plan' };
    const approved = activeAccruals?.find(row => row.name === name && row.approvedAccrual);
    const remaining = approved && plan ? verifiedHistoricalPayrollRemainingMinor(value, approved, plan.period) : null;
    return remaining === null ? paymentBalance(name, value) : { amount: remaining / 100, kind: 'balance', reason: '' };
  };
  const historicalReview = Boolean(settlementDetails && period && period < FIRST_PLANNED_PERIOD);
  const statementRows = paymentRows.map(row => {
    const archived = archivedByEmployee.get(row.name);
    const detail = detailsByEmployee.get(row.name) ?? null;
    const postedRemaining = payrollPayoutWithinTolerance(detail) ? 0
      : postedPayrollRemainingMinor(detail, row.value?.priorCreditMinor ?? 0);
    const remaining = archived
      ? { amount: archived.remainingMinor === null ? null : archived.remainingMinor / 100, kind: 'plan', reason: '' }
      : postedRemaining !== null ? { amount: postedRemaining / 100, kind: 'balance', reason: '' }
        : historicalReview ? { amount: null, kind: 'accrual', reason: 'Сумма за месяц не подтверждена' }
          : balanceFor(row.name, row.value);
    const projected = projection.get(row.name);
    const basePlan = projected && basePlans.find(item => item.name === row.name)?.plan;
    const totals = projected && basePlan ? {
      ...row.totals,
      first: row.totals.first + projected.plan.firstPaid - basePlan.firstPaid,
      second: row.totals.second + projected.plan.secondPaid - basePlan.secondPaid,
      other: row.totals.other + projected.plan.otherDatePaid - basePlan.otherDatePaid,
    } : row.totals;
    const projectedPaid = projected && row.value ? Math.round(row.value.periodPaid * 100) + projected.addedMinor : undefined;
    return { ...row, totals, remaining, archivedPaid: archived?.paidMinor ?? projectedPaid, priorCreditMinor: archived ? archived.priorCreditMinor : row.value?.priorCreditMinor };
  });
  const knownBalances = statementRows.flatMap(({ remaining }) =>
    remaining.amount === null ? [] : [Math.round(remaining.amount * 100)]);
  const blockedCount = statementRows.length - knownBalances.length;
  const monthlyRemaining = showPlan
    ? knownBalances.length ? knownBalances.reduce((sum, amount) => sum + amount, 0) / 100 : null
    : statementRows.length ? completeSettlementTotal(statementRows.map(row => ({
      ...currentPayrollSettlement(row.name, row.value), remaining: row.remaining.amount,
    })), 'remaining') : null;
  const balanceLabel = showPlan && plan.toDate
    ? plans.some(row => row.plan.firstByAgreement) ? 'К выдаче по текущим данным' : 'К выдаче по начисленному'
    : showPlan || read.data?.canArchive ? 'Осталось выдать' : 'Остаток по 1С';
  const balanceShown = monthlyRemaining !== null ? money(monthlyRemaining) : 'Сумма недоступна';
  const archive = read.data?.archive;
  const archiveSaved = archive?.status === 'archived';
  const receiptReview = layoutReview && read.data && !showHypotheticalIssues
    ? payrollReceiptReview(read.data, summaries) : null;
  const inlineReconciliation = Boolean(showPlan && receiptReview && period);
  const receiptReviewPanel = receiptReview && period ? <PayrollReceiptReview key={period} period={period} review={receiptReview}
    embedded={inlineReconciliation} onConfirmed={!isSnapshot && !archive && !rolloverScenario && !read.loading && !read.error ? read.retry : undefined} /> : null;
  const reconciliationNotice = receiptReview?.clarify.length
    ? receiptReview.clarify.every(row => row.clarification?.reason === 'period')
      ? receiptReview.clarify.length === 1 ? 'Уточнить месяц по 1 расходнику' : `Уточнить месяц · расходников: ${receiptReview.clarify.length}`
      : `Уточнить расходники · ${receiptReview.clarify.length}`
    : receiptReview?.source.length ? `Проверить расходники в 1С · ${receiptReview.source.length}` : undefined;
  const showPaymentPlan = showPlan ? <PayrollMonthlyPlan key={plan.period} {...plan}
    alongsidePayment={alongsidePayment}
    layoutReview={layoutReview} settlementClosed={archiveSaved && period === plan.period} plans={plans} onEmployee={onEmployee} sourceError={read.error} refreshing={Boolean(read.loading && planEvidence)} evidence={planEvidence} loading={Boolean(read.loading && !planEvidence)}
    reconciliation={inlineReconciliation ? { notice: reconciliationNotice, content: <>
      {receiptReviewPanel}
      {settlementDetails && <PayrollSettlementTolerance rows={settlementDetails} period={period} section='details' />}
    </> } : undefined} /> : null;
  const showHistoricalStatement = Boolean(layoutReview && period && !rolloverScenario && (
    archiveSaved || period < FIRST_PLANNED_PERIOD
    || entryPeriods && period < entryPeriods.accruals && period !== entryPeriods.payments
  ));
  const canSeal = Boolean(read.archivePayments && read.data?.canArchive && !archiveSaved
    && monthlyRemaining === 0 && !blockedCount && paymentsComplete && !read.error
    && (!settlementDetails || !read.data?.automaticCloseHold || read.data.automaticCloseHold.reason === 'payout-date'));
  const canShowSeal = canSeal && (!rolloverScenario || showHypotheticalIssues);
  const showPaidUnsealed = (canSeal || (showHypotheticalIssues && projectedIssuedMinor > 0
    && monthlyRemaining === 0 && !blockedCount && !read.error)) && !archiveSaved;
  const activePaymentReview = (archive?.status === 'changed' || archive?.auditFailedAt) && period
    ? { period, status: archive.status === 'changed' ? 'changed' : 'audit-unavailable' }
    : paymentReview;
  const comparisonExample = rolloverScenario === 'changed' && plan?.period === '2026-11' && !read.data?.settlementComparison;
  const exampleRow = comparisonExample ? statementRows.find(({ value, remaining }) =>
    value && !value.unassigned && !value.reconciliationIssue && remaining.amount !== null && remaining.amount > 0) : undefined;
  const exampleCurrent = exampleRow?.value && typeof exampleRow.remaining.amount === 'number' ? {
    paidMinor: Math.round(exampleRow.value.periodPaid * 100), advanceMinor: Math.round(exampleRow.value.advances * 100),
    remainingMinor: Math.round(exampleRow.remaining.amount * 100),
  } : undefined;
  const comparison = read.data?.settlementComparison
    ?? (exampleCurrent && exampleRow && read.data ? { checkedAt: read.data.cash.checkedAt, rows: [{
      name: exampleRow.name,
      before: { ...exampleCurrent, paidMinor: exampleCurrent.paidMinor + exampleCurrent.remainingMinor, remainingMinor: 0 },
      current: exampleCurrent, receipts: [],
    }] } : undefined);
  const hold = read.data?.automaticCloseHold;
  const showAutomaticCloseHold = (automaticCloseEnabled || historicalReview) && !archive && !activePaymentReview && Boolean(hold || (read.error && !read.data));
  const hasSettlementWarnings = settlementDetails?.some(row => row.needsReview);
  const additionalBlockedRows = read.data?.settlementBlocked?.filter(name => !detailsByEmployee.get(name)?.needsReview);
  const showPeriodLoading = layoutReview && Boolean(read.loading && !read.data && (automaticCloseEnabled || historicalReview))
    && !activePaymentReview;
  const holdText = read.error && !read.data ? '1С недоступна. Портал повторит проверку.'
    : hold?.reason === 'remaining' ? `К выдаче${alongsidePayment && period ? ` за ${monthLabel(period)}` : ''} ${money(hold.amountMinor / 100)}${settlementDetails ? ' по плану и проведённым данным 1С' : ' по данным 1С'}.`
      : hold?.reason === 'no-final' ? 'Сначала нужно утвердить ведомость за этот месяц.'
        : hold?.reason === 'source-incomplete' ? 'Из 1С ещё нет полного списка движений за месяц.'
          : hold?.reason === 'unreconciled' ? 'Есть расходники или суммы, которые нужно сверить по сотрудникам.'
            : hold?.reason === 'payout-date' ? 'Автоматическая проверка закрытия начнётся после 16-го числа.'
            : hold?.reason === 'awaiting-posting' ? 'В 1С ещё не подтверждены начисления за весь месяц.'
            : hold?.reason === 'amount-mismatch' ? 'Суммы выдач и ведомости расходятся. Проверьте расходники.'
              : hold?.reason === 'no-payments' ? 'В 1С ещё нет подтверждённых выдач.'
                : 'Остаток сошёлся. Портал завершит сверку при следующей фоновой проверке.';
  const overdueOverview = overview?.late && overview.period === plan?.period ? overview : undefined;
  const showNewCycle = Boolean(closedPaymentPeriod && plan?.period === entryPeriods?.accruals
    && closedPaymentPeriod !== plan?.period);
  const reviewDate = archive && new Intl.DateTimeFormat('ru-RU', {
    day: 'numeric', month: 'long', year: 'numeric', timeZone: 'Europe/Moscow',
  }).format(new Date(archive.sealedAt));
  if (!enabled) return <>{children}</>;
  const showPromoLink = entryPeriods?.accruals === retailPromoPeriodDates.from.slice(0, 7)
    && (tab === 'payments' || plan?.period !== entryPeriods.accruals || !hasPromoDetails);
  const ActualPayments = showHistoricalStatement ? 'section' : layoutReview ? 'details' : 'div';
  const overviewCoverage = overview?.through?.startsWith(overview.period + '-')
    ? ` · расчёт по ${formatPaymentDate(overview.through)} включительно` : '';
  const paymentCaption = activePaymentReview && activePaymentReview.period === entryPeriods?.payments
    ? `За ${monthLabel(activePaymentReview.period)} · нужна пересверка`
    : overview
    ? `${formatPaymentDate(overview.date)} за ${monthLabel(overview.period)}${overview.amount !== null ? ` · ${money(overview.amount / 100)} ${overview.missing ? 'частичный итог' : overview.late ? 'осталось выдать' : overview.preliminary ? 'предварительно' : 'по плану'}${overviewCoverage}` : ' · сумма уточняется'}`
    : entryPeriods && `За ${monthLabel(entryPeriods.payments)}${showPaidUnsealed ? ' · выдано полностью' : ''}`;
  const visiblePaymentCaption = tab === 'payments' && plan && plan.period !== entryPeriods?.payments
    ? `За ${monthLabel(plan.period)}` : paymentCaption;
  const accrualPeriod = (tab === 'accruals' ? plan?.period : undefined) ?? entryPeriods?.accruals;
  const accrualCaption = accrualPeriod && `${monthLabel(accrualPeriod)}${tab !== 'accruals' && currentAccrualThrough?.startsWith(accrualPeriod + '-')
    ? ` · данные по ${formatPaymentDate(currentAccrualThrough)}` : ''}`;
  return <>
    {layoutReview && entryPeriods && <section className='mb-3' aria-label='Выбор раздела зарплаты'>
      <div className='grid grid-cols-2 gap-1 rounded-xl border border-slate-200 bg-white p-1 md:gap-2' role='tablist' aria-label='Разделы зарплаты'>
        {(['payments', 'accruals'] as const).map(item =>
          <button key={item} data-payroll-read-action type='button' role='tab' aria-selected={tab === item} onClick={() => openTab(item)}
            className={`min-h-11 rounded-lg border px-3 py-2 text-left focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#8b5d3c] md:px-4 md:py-3 ${tab === item
              ? 'border-[#c8a58a] bg-[#faf3ed] text-[#754725] shadow-sm' : 'border-transparent text-slate-600 hover:bg-slate-50'}`}>
            <strong className='block text-sm md:text-base'>{item === 'payments' ? 'Выплаты' : 'Начисления'}</strong>
            <span className={`mt-1 text-slate-700 md:block md:min-h-5 md:truncate md:text-sm ${item === 'accruals' && tab === item ? 'block text-xs' : 'hidden'}`}>{item === 'payments' ? visiblePaymentCaption : accrualCaption}</span>
          </button>)}
      </div>
      {tab === 'payments' && <p className='mt-2 rounded-lg min-h-10 border border-[#eadbcf] bg-[#faf3ed] px-3 py-2 text-sm font-semibold text-[#754725] md:hidden'>{visiblePaymentCaption}</p>}
    </section>}
    {layoutReview && activePaymentReview && <div role='status'
      className='mb-3 flex flex-wrap items-center justify-between gap-2 rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-sm text-amber-950'>
      <div>
        <strong>Выплаты за {monthLabel(activePaymentReview.period)} требуют пересверки.</strong>{' '}
        {activePaymentReview.status === 'changed'
          ? 'После фиксации изменились данные 1С или утверждённая ведомость.'
          : 'Последняя проверка в 1С не удалась.'}
      </div>
      {(tab !== 'payments' || plan?.period !== activePaymentReview.period) &&
        <button type='button' data-payroll-read-action onClick={() => openTab('payments', activePaymentReview.period)}
          className='min-h-11 rounded-lg border border-amber-300 bg-white px-3 text-sm font-semibold hover:bg-amber-100'>
          Открыть период
        </button>}
    </div>}
    {entryPeriods && <section aria-label='Сводка зарплаты' className={layoutReview ? 'mb-3 grid gap-2' : 'mb-4 grid gap-3 sm:grid-cols-2'}>
      {!layoutReview && <>
      <button data-payroll-read-action type='button' onClick={() => openTab('payments', entryPeriods.payments)}
        className='rounded-xl border border-[#e3c9b6] bg-[#faf3ed] p-4 text-left hover:border-[#ac7755]'>
        <span className='block text-xs font-semibold text-[#754725]'>{overview?.late ? 'Остаток по графику' : 'Ближайшая выплата'}</span>
        <strong className='mt-1 block text-lg text-slate-950'>
          {overview && `${formatPaymentDate(overview.date)} · `}за {monthLabel(entryPeriods.payments)}
        </strong>
        <span className='mt-1 block text-sm text-slate-700'>
          {overview ? <>
            {overview.amount === null ? 'Сумма уточняется' : `${overview.missing ? 'Частичный итог' : 'К выдаче по плану'} · ${money(overview.amount / 100)}`}
            {overview.missing > 0 && ` · без суммы: ${overview.missing}`}
          </> : read.error && overviewMatches ? 'Сверка выплат недоступна' : 'Открыть план и фактические выплаты'}
        </span>
      </button>
      <button data-payroll-read-action type='button' onClick={() => openTab('accruals', entryPeriods.accruals)}
        className='rounded-xl border border-slate-200 bg-white p-4 text-left hover:border-[#ac7755]'>
        <span className='block text-xs font-semibold text-slate-600'>Текущий расчёт</span>
        <strong className='mt-1 block text-lg text-slate-950'>Начисления за {monthLabel(entryPeriods.accruals)}</strong>
        <span className='mt-1 block text-sm text-slate-700'>
          {currentAccrualThrough?.startsWith(entryPeriods.accruals + '-')
            ? `Данные по ${formatPaymentDate(currentAccrualThrough)} включительно` : 'Открыть начисления'}
        </span>
      </button>
      </>}
      {showPromoLink && <button data-payroll-read-action type='button' onClick={() => openTab('accruals', entryPeriods.accruals)}
        className={layoutReview ? 'flex min-h-12 items-center justify-between gap-2 rounded-lg border border-[#dfc9b3] bg-[#fffaf4] px-3 py-2 text-left text-sm hover:border-[#ac7755]' : 'flex flex-wrap items-center justify-between gap-3 rounded-xl border border-[#dfc9b3] bg-[#fffaf4] px-4 py-3 text-left text-sm hover:border-[#ac7755] sm:col-span-2'}>
        <span className='flex min-w-0 items-center gap-3'>
          <span className='grid size-9 shrink-0 place-items-center rounded-lg bg-[#f4e9df] text-[#754725]'>
            <Tag aria-hidden='true' className='size-5' />
          </span>
          <span className='grid gap-0.5'>
            <strong className='text-slate-950'>Бонус за продажи в рознице</strong>
            <span className='text-xs text-slate-600'>Акция с 3 по 10 декабря</span>
          </span>
        </span>
        <span className='flex items-center gap-1 font-semibold text-[#754725]'>
          <span className={layoutReview ? 'sr-only md:not-sr-only' : undefined}>К начислениям по акции</span> <ChevronRight aria-hidden='true' className='size-4 shrink-0' />
        </span>
      </button>}
    </section>}
    {!layoutReview && <div className='admin-section-tabs mb-4' role='tablist' aria-label='Разделы зарплаты'>
      <button data-payroll-read-action type='button' role='tab' aria-selected={tab==='accruals'} className={`admin-section-tab ${tab==='accruals'?'is-active':''}`} onClick={()=>openTab('accruals')}>Начисления</button>
      <button data-payroll-read-action type='button' role='tab' aria-selected={tab==='payments'} className={`admin-section-tab ${tab==='payments'?'is-active':''}`} onClick={()=>openTab('payments')}>Выплаты</button>
    </div>}
    <div hidden={tab!=='accruals'}>{children}</div>
    {tab==='payments'&&<section className={`payroll-settlement-statement rounded-xl border border-slate-200 bg-white p-4 ${compactReconciliation ? 'payroll-payment-review' : ''}`} aria-label='Выплаты сотрудникам'>
      {!layoutReview && entryPeriods && plan && <div className='mb-4 rounded-lg border border-[#eadbd0] bg-[#faf3ed] px-4 py-3'>
        <h2 className='text-lg font-bold text-slate-950'>
          Выплаты за {new Date(`${plan.period}-01T00:00:00Z`).toLocaleDateString('ru-RU', { month: 'long', year: 'numeric', timeZone: 'UTC' })}
        </h2>
      </div>}
      <div className={layoutReview ? 'flex flex-wrap items-center gap-2' : 'flex flex-wrap items-center justify-between gap-3'}>
        {layoutReview && <h2 className='sr-only'>Период выплат</h2>}
        {periodPicker}
        <div className='flex flex-wrap items-center gap-2'>
          {!isSnapshot && <button data-payroll-read-action type='button' onClick={read.retry} disabled={Boolean(rolloverScenario)} aria-label={layoutReview ? archive || activePaymentReview?.period === plan?.period ? 'Пересверить с 1С' : 'Обновить выплаты' : undefined} className={layoutReview ? 'inline-flex min-h-11 min-w-11 items-center justify-center gap-2 rounded-lg border border-slate-300 px-2 text-sm font-semibold text-slate-700 hover:bg-slate-50 md:px-3' : 'min-h-11 rounded-lg border px-4 text-sm font-semibold'}>
            {layoutReview && <RefreshCw aria-hidden='true' className='size-4' />}
            <span className={layoutReview ? 'hidden md:inline' : undefined}>{archive || activePaymentReview?.period === plan?.period ? 'Пересверить с 1С' : 'Обновить выплаты'}</span>
          </button>}
          {(canShowSeal || (showHypotheticalIssues && showPaidUnsealed)) && <button data-payroll-read-action type='button' onClick={read.archivePayments} disabled={Boolean(rolloverScenario) || read.loading || read.archiveAction?.busy}
            className={layoutReview ? 'min-h-11 rounded-lg bg-slate-800 px-3 text-sm font-semibold text-white hover:bg-slate-700 disabled:opacity-50' : 'min-h-11 rounded-lg border border-[#dcc6b6] bg-[#faf3ed] px-4 text-sm font-semibold text-[#70472e] disabled:opacity-60'}>
            {read.archiveAction?.busy ? 'Сверяем и сохраняем…' : 'Зафиксировать выплаты'}
          </button>}
        </div>
      </div>
      {!showPlan && read.data && <div className='mt-3 flex flex-wrap gap-x-3 gap-y-1 text-xs text-slate-600'>
        <span>Сверено с 1С · {new Intl.DateTimeFormat('ru-RU', {
          day: 'numeric', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit', timeZone: 'Europe/Moscow',
        }).format(new Date(read.data.cash.checkedAt))} МСК</span>
        {read.error ? <span role='status' className='text-amber-900'>Не удалось обновить выплаты. Показаны последние данные.</span>
          : read.loading && <span role='status'>Обновляем выплаты в 1С…</span>}
      </div>}
      {settlementDetails && !showHypotheticalIssues && <PayrollSettlementTolerance rows={settlementDetails} period={period}
        section={inlineReconciliation || showHistoricalStatement ? 'warnings' : 'all'} />}
      {!inlineReconciliation && !showHistoricalStatement && receiptReviewPanel}
      {showPeriodLoading && <div aria-hidden='true' className='mt-3 h-[38px] rounded-lg border border-slate-100 bg-slate-50' />}
      {layoutReview && showAutomaticCloseHold && (!hasSettlementWarnings || showHistoricalStatement && Boolean(additionalBlockedRows?.length)) && <div role='status' className='mt-3 rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 text-sm text-slate-800'>
        {hasSettlementWarnings ? <p className='font-semibold'>Другие строки к сверке</p> : <p><strong>Почему месяц открыт.</strong> {holdText}</p>}
        {Boolean(additionalBlockedRows?.length) && <ul aria-label='Строки к сверке' className='mt-2 flex flex-wrap gap-x-4 gap-y-1'>
          {additionalBlockedRows?.map(name => <li key={name}>{payrollDisplayName(name, period)}</li>)}
        </ul>}
      </div>}
      {layoutReview && showPaidUnsealed && !showAutomaticCloseHold && <p role='status' className='mt-3 rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 text-sm text-slate-800'>
        <strong>Всё выдано · остаток 0 ₽.</strong> Зафиксируйте сверку, чтобы перейти к следующему месяцу.
      </p>}
      {layoutReview && !showPaidUnsealed && !activePaymentReview && overdueOverview && <p role='status' className='mt-3 rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-sm text-amber-950'>
        <strong>Остаток с {new Intl.DateTimeFormat('ru-RU', { day: 'numeric', month: 'long', timeZone: 'UTC' }).format(new Date(`${overdueOverview.date}T00:00:00Z`))}.</strong>{' '}
        {overdueOverview.amount !== null ? `${money(overdueOverview.amount / 100)} осталось выдать` : 'Сумма уточняется'}
        {overdueOverview.missing > 0 && ` · к сверке: ${overdueOverview.missing}`}.
      </p>}
      {layoutReview && showNewCycle && closedPaymentPeriod && <p role='status' className='mt-3 rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 text-sm text-slate-800'>
        <strong>Выплаты за {monthLabel(closedPaymentPeriod)} закрыты{closedPaymentAutomatically ? ' автоматически' : ''}.</strong> Открыт следующий период. Суммы за {plan?.period && monthLabel(plan.period)} обновятся по мере расчёта.
      </p>}
      {read.archiveAction?.message && <p role='alert' className='my-2 rounded-lg bg-amber-50 p-3 text-sm text-amber-900'>{read.archiveAction.message}</p>}
      {layoutReview && activePaymentReview && activePaymentReview.period === plan?.period && <PayrollSettlementChanges
        period={activePaymentReview.period} comparison={comparison} example={Boolean(comparisonExample && comparison)}
        unavailable={Boolean((read.error && !comparison) || read.data?.archiveSourceUnavailable || activePaymentReview.status === 'audit-unavailable')} />}
      {archive && <div className={`mt-3 rounded-lg border px-3 py-2 text-sm ${archiveSaved ? 'border-slate-200 bg-slate-50 text-slate-700'
        : 'border-amber-200 bg-amber-50 text-amber-950'}`}>
        <p><strong>{layoutReview && activePaymentReview ? 'Прошлая фиксация' : archiveSaved ? archive.automatically ? 'Выплаты закрыты автоматически' : 'Выплаты зафиксированы' : 'Нужно пересверить выплаты'}</strong> · {reviewDate}</p>
        {!layoutReview && !archiveSaved && <p>Данные 1С или утверждённая ведомость изменились после фиксации.</p>}
        {(archive.auditFailedAt || read.data?.archiveSourceUnavailable || read.error)
          && <p>Последняя пересверка с 1С не удалась. Показан сохранённый итог.</p>}
        {!archiveSaved && Boolean(read.data?.archivedRows?.length) && <details className='mt-2'>
          <summary className='cursor-pointer font-semibold'>Последняя зафиксированная сверка</summary>
          <table className='mt-2 w-full text-left'><thead><tr><th scope='col'>Сотрудник</th><th scope='col'>Выдано</th><th scope='col'>К выдаче</th></tr></thead>
          <tbody>{read.data?.archivedRows?.map(row => <tr key={row.name}>
            <th scope='row' className='py-1 font-normal'>{payrollDisplayName(row.name, period)}</th>
            <td>{money(row.paidMinor / 100)}</td><td>{row.remainingMinor === null ? '—' : money(row.remainingMinor / 100)}</td>
          </tr>)}</tbody></table>
        </details>}
      </div>}
      {!layoutReview && showPaymentPlan && <div className='mt-4'>{showPaymentPlan}</div>}
      {layoutReview && showPaymentPlan && <div className='mt-3'>{showPaymentPlan}</div>}
      <ActualPayments id={layoutReview ? 'payroll-paid-details' : undefined} className={layoutReview ? 'mt-3 min-w-0 rounded-xl border border-slate-200' : 'contents'}>
      {layoutReview && !showHistoricalStatement && <summary className='min-h-12 cursor-pointer px-4 py-3 font-semibold text-slate-900'>
        {showHypotheticalIssues ? 'Выдано в сценарии' : 'Выдано по 1С'}{knownPaid && <span className='ml-2 tabular-nums text-slate-600'>{money(summaryTotal('paid'))}</span>}
      </summary>}
      {showHistoricalStatement && <h2 className='px-3 pt-3 font-semibold text-slate-900'>Фактические выплаты</h2>}
      <div className={layoutReview ? `min-w-0 p-3 ${showHistoricalStatement ? '' : 'border-t border-slate-100'}` : 'contents'}>
      {showPlan && !showHistoricalStatement && <div className='mt-3 flex flex-wrap items-center justify-between gap-x-4 gap-y-1 border-t border-slate-200 pt-4'>
        <div className='flex flex-wrap items-center gap-x-3 gap-y-1'>
          <h2 id='payroll-actual-payments' tabIndex={-1} className='scroll-mt-24 text-lg font-bold'>{showHypotheticalIssues ? 'Фактические и условные выдачи' : 'Фактические выплаты из 1С'}</h2>
          {cashThrough && !showHypotheticalIssues && <p className='rounded-md bg-slate-100 px-2 py-1 text-xs font-medium text-slate-700'>Данные по {cashThrough}</p>}
        </div>
        {!layoutReview && <a data-payroll-read-action href='#upcoming-payments' className='payroll-payment-jump inline-flex min-h-8 items-center gap-1 text-sm font-semibold text-slate-700 underline decoration-slate-400 underline-offset-4 hover:text-slate-950'>
          К плану выплат <span aria-hidden='true'>↑</span>
        </a>}
      </div>}
      {showHypotheticalIssues && <p className='my-2 text-xs text-slate-600'>Условно выдан оставшийся остаток на 16 декабря. Карточки сотрудников показывают исходные документы 1С.</p>}
      {(!entryPeriods || !compactReconciliation) && <p className='my-2 text-sm text-slate-600'>
        Зарплата за {earningLabel} · основные выплаты: {payoutLabel}.
        {!compactReconciliation && ' Авансы уже входят в выданную сумму. Остаток в таблице сверяется по начислениям 1С.'}
      </p>}
      {period && period >= '2026-12' && <p className='mb-3 text-xs text-slate-600'>Выдача Мухаммеду 16-го за выходы текущего месяца входит в авансы этого месяца.</p>}
      {read.error && !read.data ? (!showPlan && <p role='alert'>{read.error}</p>)
      : !read.data ? <p role='status'>Проверяем выплаты в 1С…</p> : <>
        <div className='payroll-payment-totals mb-3 grid gap-3 sm:grid-cols-3'>
          {([['Выдано за месяц', 'paid'], ['В том числе авансы', 'advances'], [balanceLabel, 'remaining']] as const).map(([label, key]) => {
            const positiveAdvances = key === 'advances' && allMatched && summaryTotal('advances') > 0;
            const positiveBalance = key === 'remaining' && allMatched && (monthlyRemaining ?? 0) > 0;
            const paidHighlight = compactReconciliation && key === 'paid';
            const accent = paidHighlight ? 'border-[#eadbcf] bg-[#faf3ed]' : positiveAdvances ? 'border-blue-100 bg-blue-50'
              : positiveBalance ? 'border-amber-100 bg-amber-50' : 'border-slate-200 bg-slate-50';
            return <div key={key} className={`rounded-lg ${compactReconciliation ? 'border px-4 py-3' : 'px-3 py-2'} ${accent}`}>
              <p className='text-xs font-medium text-slate-600'>{label}</p>
              <strong className={`tabular-nums ${compactReconciliation ? 'text-xl' : 'text-lg'} ${positiveAdvances ? 'text-blue-800' : positiveBalance ? 'text-amber-900' : 'text-slate-950'}`}>
                {key === 'remaining'
                  ? balanceShown
                  : knownPaid ? money(summaryTotal(key)) : 'Нет данных'}
              </strong>
              <p className='text-xs text-slate-600'>
                {key === 'remaining' && (showPlan
                  ? blockedCount && monthlyRemaining !== null ? 'Частичный итог' : 'По ведомости и расходникам 1С'
                  : 'За выбранный месяц')}
                {key === 'advances' && 'Уже включены в выданное'}
                {key === 'paid' && (!compactReconciliation && !paymentsComplete
                  ? 'Сумма по сопоставленным документам'
                  : <>{hasUnassignedPayments ? 'Несверенные расходники пока вне итога. ' : null}
                    {!allMatched ? 'Итог по сотрудникам, сверенным с 1С.' : hasUnassignedPayments ? null : 'По сотрудникам в списке'}</>)}
              </p>
            </div>;
          })}
        </div>
        {showPlan && blockedCount > 0 && <p role='status' className='mb-3 rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-sm text-amber-950'>
          Не удалось посчитать остаток для {blockedCount} из {statementRows.length} сотрудников. Причина указана в строке сотрудника.
        </p>}
        <div className={`overflow-x-auto ${compactReconciliation ? 'payroll-fact-table-wrap' : ''}`}><table className='payroll-settlement-table payroll-live-payments-table text-sm'><thead><tr className='border-b bg-slate-50 text-left'>
          {['Сотрудник', ...paidColumns.map(([, label]) => label), 'Выдано за месяц', balanceLabel].map(label =>
            <th key={label} scope='col' className='p-3 font-semibold'>{label}</th>)}
        </tr></thead><tbody>{statementRows.map(({name,value,totals,advanceDates,otherPaymentDate,remaining: balance,archivedPaid,priorCreditMinor})=>{
          const { amount: remaining, kind, reason } = balance;
          const actionLabel = compactReconciliation && (kind === 'month' || kind === 'source') ? 'Проверить расходники'
            : compactReconciliation && kind === 'identity' ? 'Проверить получателя' : reason;
          return <tr key={name} className='border-b border-slate-100 hover:bg-slate-50'><td className='px-3 py-2'><button data-payroll-read-action type='button' className='payroll-employee-open min-h-11 text-left font-semibold' onClick={()=>onEmployee(name)}><span>{payrollDisplayName(name, period)}</span><svg aria-hidden='true' width='16' height='16' viewBox='0 0 24 24' fill='none' stroke='currentColor' strokeWidth='1.6'><path d='m9 5 7 7-7 7'/></svg></button>{!compactReconciliation && Boolean(value?.unassigned)&&<p className='text-xs text-amber-800'>Месяц не указан · документов: {value!.unassigned}</p>}</td>
            {paidColumns.map(([key, label]) => {
              const amount = totals[key];
              const hasAdvance = key === 'advance' && value && amount > 0;
              const paymentNote = key === 'first' ? firstPaymentNote(name) : null;
              const cellAmount = paidCell(amount, Boolean(value && !value.unassigned && !value.reconciliationIssue));
              return <td key={key} data-label={label} data-empty={cellAmount === null && !paymentNote ? '' : undefined}
                className={`p-3 tabular-nums ${paymentNote ? 'bg-[#faf3ed]' : hasAdvance ? 'bg-blue-50/70' : ''}`}>
                {cellAmount !== null && <span className={`whitespace-nowrap ${hasAdvance ? 'font-semibold text-blue-800' : ''}`}>{cellAmount}</span>}
                {paymentNote && <p className='mt-1 max-w-32 text-xs leading-4 text-[#805b43]'>{paymentNote}</p>}
                {hasAdvance && advanceDates.length > 0 && <div className='mt-1 flex flex-wrap gap-x-1.5 text-xs text-slate-600 min-[651px]:justify-end'>
                  {advanceDates.map((date, index) => <time key={date} dateTime={date} className='whitespace-nowrap'>
                    {formatPaymentDate(date)}{index < advanceDates.length - 1 ? ' ·' : ''}
                  </time>)}
                </div>}
                {compactReconciliation && key === 'other' && otherPaymentDate && <p className='text-xs text-slate-600'>{otherPaymentDate}</p>}
              </td>;
            })}
            <td data-label='Выдано за месяц' className='payroll-fact-total whitespace-nowrap p-3 font-semibold tabular-nums'>{archivedPaid !== undefined ? money(archivedPaid / 100) : value?value.periodPaid===0&&value.unassigned?(compactReconciliation ? '—' : 'Месяц не указан'):money(value.periodPaid):(compactReconciliation ? '—' : 'Нет связи с получателем')}</td>
            <td data-label={balanceLabel} className={`payroll-fact-total whitespace-nowrap p-3 tabular-nums ${remaining !== null && remaining>0 ? 'bg-amber-50 font-semibold text-amber-900' : remaining===0 ? 'text-slate-500' : 'text-slate-700'}`}>
              {remaining !== null ? money(remaining) : <button data-payroll-read-action type='button' onClick={() => onEmployee(name)}
                  aria-label={`${payrollDisplayName(name, period)}. ${reason}. Открыть выплаты`}
                  className={`max-w-44 whitespace-normal text-left text-xs text-amber-900 ${compactReconciliation
                    ? 'payroll-payment-review-action inline-flex min-h-9 items-center gap-1.5 rounded-md bg-[#f7ede3] px-2 py-1 font-semibold hover:bg-[#f1e2d4]'
                    : 'font-medium underline-offset-2 hover:underline'}`}>
                  {actionLabel}{compactReconciliation && <span aria-hidden='true'>›</span>}
                </button>}
              {priorCreditMinor ? <p className='text-xs font-normal text-slate-600'>Аванс из прошлого месяца {money(priorCreditMinor / 100)}</p> : null}
            </td>
          </tr>;
        })}</tbody><tfoot className='border-t-2 border-slate-200 bg-slate-50 font-semibold tabular-nums'><tr>
          <th scope='row' className='p-3 text-left'>{paymentsComplete ? 'Итого по списку'
            : compactReconciliation ? 'Итого по учтённым выдачам' : 'Итого по сопоставленным документам'}</th>
          {paidColumns.map(([key, label]) => <td key={key} data-label={label} className='whitespace-nowrap p-3'>
            {paidCell(columnTotal(key), paymentsComplete)}
          </td>)}
          <td data-label='Выдано за месяц' className='whitespace-nowrap p-3'>{knownPaid ? money(summaryTotal('paid')) : '—'}</td>
          <td data-label={balanceLabel} className='whitespace-nowrap p-3'>{balanceShown}
            {showPlan && blockedCount > 0 && monthlyRemaining !== null && <span className='block text-xs font-normal text-amber-900'>Частичный итог</span>}</td>
        </tr></tfoot></table></div>
        {!compactReconciliation && hasUnassignedPayments && <p className='mt-3 rounded-lg bg-amber-50 p-3 text-sm text-amber-900'>Выдачи без указанного месяца входят в общий остаток 1С. Чтобы увидеть номера и даты расходников, откройте карточку сотрудника.</p>}
        <p className='mt-3 text-xs text-slate-500'>Остатки на {read.data.balance.asOf.split('-').reverse().join('.')} · обновлено {new Date(read.data.balance.checkedAt).toLocaleString('ru-RU',{timeZone:'Europe/Moscow'})}</p>
      </>}
      </div>
      </ActualPayments>
      {showHistoricalStatement && <>
        {settlementDetails && !inlineReconciliation && <PayrollSettlementTolerance rows={settlementDetails} period={period} section='collapsed-details' />}
        {!inlineReconciliation && receiptReviewPanel}
      </>}
    </section>}
  </>;
}
