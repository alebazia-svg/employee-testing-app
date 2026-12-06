import 'server-only';
import { Prisma } from '@prisma/client';
import { prisma } from '@/lib/prisma';
import { agentCreditCommissionEmployee, isPayrollEmployeeActiveForPeriod, payrollEmployees } from './payroll-calculation-engine';
import { calendarPayrollEvidence, compareArchivedPayrollSettlement, inspectPayrollSettlement, payrollCalendarMonth, type ArchivedPayrollRow,
  type PayrollAutomaticCloseHold, type PayrollSettlementArchiveStatus, type PayrollSettlementEvidence,
  type AdminPayrollSettlement, type SavedAdminPayrollPayments } from './payroll-settlement-archive';
import { payrollPaymentMonth } from './payroll-settlement-month';
import { matchPayrollAdvanceEmployee } from './payroll-one-c-advances';
import { readPayrollSettlementSource } from './payroll-settlement-source';
import { readZalinaAgreement } from './payroll-zalina-agreement';
import { payrollSettlementRulesEnabled } from './payroll-local-auto-close';
import { FIRST_PLANNED_PERIOD, type PayrollPlanInput } from './payroll-upcoming-plan';
import { paymentCardSummary } from './payroll-payment-summary';
import type { PayrollReceiptMonthChoice } from './payroll-payment-allocation';
import { FILM_NOVEMBER_CREDIT_PERIOD, FILM_TRAINEE_NAME } from './payroll-trainee';
import { createPersonalPayrollSourceCache } from './payroll-personal-source-cache';
import { employeePayrollMonths } from './employee-payroll-view';

const ARCHIVE_KIND = 'PAYOUT_RECONCILIATION';
const AUDIT_KIND = 'PAYOUT_RECONCILIATION_AUDIT';
const RECEIPT_MONTH_KIND = 'PAYOUT_RECEIPT_MONTH';
const ARCHIVE_VERSION = 1;
const DISPLAY_KIND = 'PAYOUT_ADMIN_DISPLAY';
const DISPLAY_VERSION = 1;

type Archive = {
  runId: number;
  sealedAt: string;
  sealedBy: number | null;
  automatically?: boolean;
  tolerance?: true;
  recurring?: true;
  reviewedAt: string;
  changedAt?: string;
  auditFailedAt?: string;
  evidence: PayrollSettlementEvidence;
  totals: ArchivedPayrollRow[];
};
type ArchiveRow = Awaited<ReturnType<typeof prisma.payrollOneCControlSnapshot.findUnique>>;
const snapshotKey = (periodKey: string) => {
  const { from, to } = payrollCalendarMonth(periodKey);
  return { periodKey, kind: ARCHIVE_KIND, dateFrom: from, dateTo: to };
};
const archiveWhere = (periodKey: string) => ({ periodKey_kind_dateFrom_dateTo: snapshotKey(periodKey) });
const json = (value: Archive) => JSON.parse(JSON.stringify(value)) as Prisma.InputJsonValue;

function archivedPayload(row: ArchiveRow) {
  if (!row) return null;
  const data = row.payload as unknown as Archive;
  if (row.payloadVersion !== ARCHIVE_VERSION || !data || !Number.isInteger(data.runId)
    || data.evidence?.periodKey !== row.periodKey || !Array.isArray(data.totals)
    || !data.evidence.cash || !data.evidence.balance || !data.evidence.ledger
    || typeof data.sealedAt !== 'string' || typeof data.reviewedAt !== 'string') throw Error('PAYROLL_ARCHIVE_INVALID');
  return { row, data };
}

const uniqueError = (error: unknown) => error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002';
const readArchive = async (period: string) =>
  archivedPayload(await prisma.payrollOneCControlSnapshot.findUnique({ where: archiveWhere(period) }));
type StoredArchive = NonNullable<Awaited<ReturnType<typeof readArchive>>>;

function statusOf(archive: StoredArchive): PayrollSettlementArchiveStatus {
  const { row, data } = archive;
  return { status: data.changedAt ? 'changed' : 'archived', revision: row.revision, sealedAt: data.sealedAt, reviewedAt: data.reviewedAt, auditFailedAt: data.auditFailedAt, automatically: data.automatically };
}

async function currentFinal(periodKey: string) {
  return prisma.payrollRun.findFirst({ where: { status: 'FINAL', period: { periodKey } }, orderBy: { id: 'desc' },
    select: { id: true, periodId: true, sourceSummary: true, employeeResults: { select: {
      employeeName: true, salaryType: true, grossPay: true, netPay: true, dayPay: true, fixedDeduction: true,
      advance: true, agentCreditCommission: true,
    } } } });
}

function settlementEntryStatus(archive: StoredArchive | null, finalId: number | undefined) {
  if (!archive) return 'open';
  if (archive.data.changedAt) return 'changed';
  if (archive.data.auditFailedAt) return 'audit-unavailable';
  if (finalId !== archive.data.runId) return 'changed';
  return archive.data.totals.length && archive.data.totals.every(row => row.remainingMinor === 0)
    ? archive.data.automatically ? 'closed-automatically' : 'closed' : 'open';
}

/** Only a valid settlement of the current final run can move the landing page on. */
export async function payrollSettlementEntryStatus(period: string) {
  const [archive, final] = await Promise.all([readArchive(period), prisma.payrollRun.findFirst({
    where: { status: 'FINAL', period: { periodKey: period } },
    orderBy: { id: 'desc' }, select: { id: true },
  })]);
  return settlementEntryStatus(archive, final?.id);
}

export async function localPayrollSettlementPeriods(previous: string) {
  const range = { gte: FIRST_PLANNED_PERIOD < previous ? FIRST_PLANNED_PERIOD : previous, lte: previous };
  const [periods, archives] = await Promise.all([
    prisma.payrollPeriod.findMany({ where: { periodKey: range, runs: { some: { status: 'FINAL' } } },
      orderBy: { periodKey: 'asc' }, select: { periodKey: true, runs: {
        where: { status: 'FINAL' }, orderBy: { id: 'desc' }, take: 1, select: { id: true },
      } } }),
    prisma.payrollOneCControlSnapshot.findMany({ where: { periodKey: range, kind: ARCHIVE_KIND } }),
  ]);
  const snapshots = new Map(archives.map(row => [row.periodKey, archivedPayload(row)]));
  const statuses = periods.map(({ periodKey, runs }) => ({
    periodKey, status: settlementEntryStatus(snapshots.get(periodKey) ?? null, runs[0]?.id),
  }));
  return {
    pending: statuses.find(row => row.status === 'open')?.periodKey,
    review: statuses.find(row => row.status === 'changed' || row.status === 'audit-unavailable'),
  };
}

export async function verifyArchivedPayrollPeriod(period: string) {
  const archive = await readArchive(period);
  if (!archive || archive.data.changedAt) return;
  try {
    const run = await currentFinal(period);
    if (!run || run.id !== archive.data.runId) {
      await flagChange(archive, true);
      return;
    }
    // Verify the captured interval. New cash outside the interval is handled
    // separately so ordinary next-month activity does not invalidate an archive.
    const evidence = await loadFresh(period, archive.data.evidence.cash.dateTo, true, false);
    const inspection = inspectPayrollSettlement(evidence, archiveAccruals(run, period), archive.data.tolerance === true, archive.data.recurring === true);
    await flagChange(archive, !inspection.complete || inspection.hash !== archive.row.contentHash);
  } catch {
    await flagChange(archive, false, true);
  }
}

type Final = NonNullable<Awaited<ReturnType<typeof currentFinal>>>;
function archiveAccruals(run: Final, period: string): Omit<PayrollPlanInput, 'documents'>[] {
  return run.employeeResults.filter(row => {
    const employee = payrollEmployees[row.employeeName];
    return !employee || isPayrollEmployeeActiveForPeriod(employee, period) || row.grossPay !== 0 || row.netPay !== 0 || row.advance !== 0;
  }).map(row => ({
    name: row.employeeName, salaryType: row.salaryType, grossPay: row.grossPay, dayPay: row.dayPay, advance: row.advance,
    fixedDeduction: row.fixedDeduction, approvedAccrual: true,
    partnerPaidAmount: row.employeeName === agentCreditCommissionEmployee ? row.agentCreditCommission : undefined,
  }));
}

function displaySnapshotKey(period: string) {
  return { ...snapshotKey(period), kind: DISPLAY_KIND };
}

async function storeAdminPayrollDisplay(evidence: AdminPayrollSettlement, finalRunId: number | null) {
  const key = displaySnapshotKey(evidence.periodKey);
  const sourceCheckedAt = new Date(evidence.cash.checkedAt);
  if (!Number.isFinite(sourceCheckedAt.getTime())) return;
  const previous = await prisma.payrollOneCControlSnapshot.findUnique({
    where: { periodKey_kind_dateFrom_dateTo: key },
    select: { sourceCheckedAt: true },
  });
  if (previous && previous.sourceCheckedAt >= sourceCheckedAt) return;
  const data = {
    payload: JSON.parse(JSON.stringify({ evidence, finalRunId })) as Prisma.InputJsonValue,
    payloadVersion: DISPLAY_VERSION,
    sourceCheckedAt,
    contentHash: sourceCheckedAt.toISOString(),
  };
  if (!previous) {
    const created = await prisma.payrollOneCControlSnapshot.createMany({ data: { ...key, ...data }, skipDuplicates: true });
    if (created.count) return;
  }
  await prisma.payrollOneCControlSnapshot.updateMany({
    where: { ...key, sourceCheckedAt: { lt: sourceCheckedAt } },
    data: { ...data, revision: { increment: 1 } },
  });
}

export async function readSavedAdminPayrollPayments(period: string): Promise<SavedAdminPayrollPayments> {
  const [snapshot, archive, final] = await Promise.all([
    prisma.payrollOneCControlSnapshot.findUnique({
      where: { periodKey_kind_dateFrom_dateTo: displaySnapshotKey(period) },
      select: { payloadVersion: true, payload: true, sourceCheckedAt: true },
    }),
    readArchive(period),
    currentFinal(period),
  ]);
  const summary = final?.sourceSummary;
  const verifiedThrough = summary && typeof summary === 'object' && 'verifiedThrough' in summary
    && typeof summary.verifiedThrough === 'string' && summary.verifiedThrough.startsWith(period + '-') ? summary.verifiedThrough : undefined;
  const approvedPlan = final ? {
    periodKey: period, runId: final.id, verifiedThrough, accruals: archiveAccruals(final, period),
  } : undefined;
  if (archive && final?.id === archive.data.runId && !archive.data.changedAt) return {
    approvedPlan,
    evidence: { ...archive.data.evidence, archive: statusOf(archive), archivedRows: archive.data.totals,
      settlementDetails: archive.data.tolerance === true
        ? inspectPayrollSettlement(archive.data.evidence, approvedPlan!.accruals, true, archive.data.recurring === true).settlementDetails : undefined },
  };

  const payload = snapshot?.payload as { evidence?: AdminPayrollSettlement; finalRunId?: number | null } | null;
  const evidence = payload?.evidence;
  const archiveMatches = archive ? evidence?.archive?.status === 'changed' && Boolean(archive.data.changedAt)
    && evidence.archive.revision === archive.row.revision && evidence.archive.reviewedAt === archive.data.reviewedAt
    : !evidence?.archive;
  const saved = snapshot?.payloadVersion === DISPLAY_VERSION && payload?.finalRunId === (final?.id ?? null)
    && evidence?.periodKey === period && archiveMatches && Array.isArray(evidence.cash?.documents) && evidence.balance
    && snapshot.sourceCheckedAt.getTime() === Date.parse(evidence.cash.checkedAt) ? evidence : null;
  return { approvedPlan, evidence: saved ? { ...saved, canArchive: false } : null };
}

async function loadFresh(period: string, today: string, refresh: boolean, useArchivedHistory: boolean): Promise<PayrollSettlementEvidence> {
  const previousPeriod = payrollCalendarMonth(period).previous;
  const [previous, priorFinal] = await Promise.all([
    useArchivedHistory ? readArchive(previousPeriod) : null,
    period === FILM_NOVEMBER_CREDIT_PERIOD ? currentFinal(previousPeriod) : null,
  ]);
  const previousCalendar = previous && !previous.data.changedAt ? calendarPayrollEvidence(previous.data.evidence) : undefined;
  const settlement = await readPayrollSettlementSource(period, today, refresh, true, true,
    previousCalendar && previous ? { value: previousCalendar, revision: previous.row.revision } : undefined);
  if (!settlement.balance) throw Error('PAYROLL_BALANCE_MISSING');
  const agreement = period === '2026-11' ? readZalinaAgreement(settlement.cash) : null;
  const savedChoices = payrollSettlementRulesEnabled(period) ? await prisma.payrollOneCControlSnapshot.findMany({
    where: { kind: RECEIPT_MONTH_KIND, dateFrom: { gte: settlement.previousMonth?.cash.dateFrom ?? settlement.cash.dateFrom, lte: settlement.cash.dateTo } },
    select: { payload: true },
  }) : [];
  const receiptMonthChoices = savedChoices.map(({ payload }) => payload as unknown as PayrollReceiptMonthChoice)
    .map(({ receiptKey, sourceVersion, month, advance }) => ({ receiptKey, sourceVersion, month, advance }));
  return { ...settlement, balance: settlement.balance, agreement, receiptMonthChoices,
    timurNovemberAccrual: priorFinal ? archiveAccruals(priorFinal, previousPeriod).find(row => row.name === FILM_TRAINEE_NAME) : undefined };
}

const processCache = globalThis as typeof globalThis & {
  __moboPersonalPayrollStatementV1?: ReturnType<typeof createPersonalPayrollSourceCache<PayrollSettlementEvidence & {
    ledger: NonNullable<PayrollSettlementEvidence['ledger']>;
  }>>;
};
const readLivePersonalPayrollStatement = processCache.__moboPersonalPayrollStatementV1 ??=
  createPersonalPayrollSourceCache(async (period, today) => {
    const source = await loadFresh(period, today, false, true);
    if (!source.ledger) throw Error('PAYROLL_SETTLEMENT_MISSING');
    return { ...source, ledger: source.ledger };
  });

/** The employee reader uses the same evidence without closing or auditing a month. */
export async function readPersonalPayrollStatement(period: string, today: string, finalRunId: number, storedOnly: boolean) {
  if (!employeePayrollMonths(today.slice(0, 7)).includes(period)) return null;
  const archived = await readArchive(period);
  if (archived && archived.data.runId === finalRunId && !archived.data.changedAt) {
    return { source: archived.data.evidence, archivedRows: archived.data.totals,
      sourceFallback: Boolean(archived.data.auditFailedAt), checkedAt: archived.data.evidence.cash.checkedAt };
  }
  const snapshot = await readLivePersonalPayrollStatement(period, today, storedOnly);
  return snapshot ? { ...snapshot, archivedRows: undefined } : null;
}

export async function confirmAdminPayrollReceiptMonth(period: string, today: string, userId: number,
  { receiptKey, month, sourceVersion }: Pick<PayrollReceiptMonthChoice, 'receiptKey' | 'month' | 'sourceVersion'>) {
  if (!payrollSettlementRulesEnabled(period)) return { error: 'Подтверждение месяца недоступно для этой ведомости.' };
  const [run, evidence] = await Promise.all([currentFinal(period), loadFresh(period, today, true, true)]);
  if (!run) return { error: 'Сначала утвердите ведомость за выбранный месяц.' };
  const receipt = evidence.cash.documents.find(document => document.key === receiptKey);
  if (!receipt) return { error: 'Расходник изменился или недоступен. Обновите выплаты.' };
  const accruals = archiveAccruals(run, period);
  const names = accruals.map(row => row.name);
  const matches = accruals.map(row => paymentCardSummary(evidence, row.name, names, row))
    .filter(summary => summary?.documents.some(document => document.key === receiptKey));
  const summary = matches.length === 1 ? matches[0] : null;
  const saved = evidence.receiptMonthChoices?.find(choice => choice.receiptKey === receiptKey);
  if (saved && saved.sourceVersion === sourceVersion && saved.month === month && summary?.assignments.get(receiptKey)?.basis === 'confirmed-month') {
    return { month };
  }
  const review = summary?.monthly ? undefined : summary?.clarifications.get(receiptKey);
  if (!review || review.reason !== 'period' || !review.periods.includes(period) || !review.periods.includes(month)
    || review.selection?.sourceVersion !== sourceVersion) return { error: 'Варианты сверки изменились. Обновите выплаты.' };

  const calendarMonth = receipt.documentDate.slice(0, 7);
  const choice = { receiptKey, sourceVersion, month, advance: review.selection.advance };
  const key = { periodKey: calendarMonth, kind: RECEIPT_MONTH_KIND, dateFrom: receipt.documentDate, dateTo: receiptKey };
  try {
    return await prisma.$transaction(async tx => {
      const periods = [...new Set([period, month])].sort();
      await tx.$queryRaw`SELECT id FROM "PayrollPeriod" WHERE "periodKey" IN (${Prisma.join(periods)}) ORDER BY "periodKey" FOR UPDATE`;
      const closed = await tx.payrollOneCControlSnapshot.findFirst({ where: { kind: ARCHIVE_KIND, periodKey: { in: periods } }, select: { id: true } });
      if (closed) return { error: 'Один из месяцев уже закрыт. Сначала проверьте архив выплат.' };
      const latest = await tx.payrollRun.findFirst({ where: { periodId: run.periodId, status: 'FINAL' }, orderBy: { id: 'desc' }, select: { id: true } });
      if (latest?.id !== run.id) return { error: 'Ведомость изменилась. Обновите выплаты.' };
      const current = await tx.payrollOneCControlSnapshot.findUnique({ where: { periodKey_kind_dateFrom_dateTo: key } });
      if (current && (current.payload as unknown as PayrollReceiptMonthChoice).sourceVersion === sourceVersion) {
        return (current.payload as unknown as PayrollReceiptMonthChoice).month === month ? { month }
          : { error: 'Месяц уже подтверждён. Обновите выплаты.' };
      }
      const values = { payloadVersion: 1, payload: { ...choice, confirmedBy: userId, confirmedAt: new Date().toISOString() },
        contentHash: sourceVersion, sourceCheckedAt: new Date(evidence.cash.checkedAt) };
      if (current) {
        // Retain the earlier decision when 1C changes the source of the same receipt.
        await tx.payrollOneCControlSnapshot.create({ data: { ...key, kind: `${RECEIPT_MONTH_KIND}_REV_${current.revision}`,
          payload: current.payload as Prisma.InputJsonValue, payloadVersion: current.payloadVersion, contentHash: current.contentHash,
          sourceCheckedAt: current.sourceCheckedAt } });
        await tx.payrollOneCControlSnapshot.update({ where: { id: current.id }, data: { ...values, revision: { increment: 1 } } });
      } else await tx.payrollOneCControlSnapshot.create({ data: { ...key, ...values } });
      return { month };
    });
  } catch (error) {
    if (uniqueError(error)) return { error: 'Сверка обновилась. Повторите проверку выплат.' };
    throw error;
  }
}

/** A candidate check that never changes the current or archived payroll statements. */
export async function inspectAdminPayrollSettlementForClose(period: string, today: string) {
  const [archive, final] = await Promise.all([readArchive(period), currentFinal(period)]);
  const status = settlementEntryStatus(archive, final?.id);
  if (archive || !final) return { status: !final && !archive ? 'no-final' : status, ready: false };
  const evidence = await loadFresh(period, today, true, true);
  const review = inspectPayrollSettlement(evidence, archiveAccruals(final, period), true, true);
  return { status: review.safeForAutomaticClose ? 'ready' : review.automaticCloseHold?.reason ?? 'open', ready: review.safeForAutomaticClose,
    remainingMinor: review.rows.reduce((sum, row) => sum + (row.remainingMinor ?? 0), 0), employees: review.rows.length,
    blocked: review.blocked.length, checkedAt: evidence.cash.checkedAt };
}

async function flagChange(archive: StoredArchive, changed: boolean, auditFailed = false) {
  const reviewedAt = new Date().toISOString();
  const data = { ...archive.data, reviewedAt: auditFailed ? archive.data.reviewedAt : reviewedAt,
    changedAt: archive.data.changedAt ?? (changed ? reviewedAt : undefined), auditFailedAt: auditFailed ? reviewedAt : undefined };
  // Compare-and-swap also guards against an audit racing a new approved closure.
  const updated = await prisma.payrollOneCControlSnapshot.updateMany({
    where: { id: archive.row.id, revision: archive.row.revision, updatedAt: archive.row.updatedAt },
    data: { payload: json(data) },
  });
  return updated.count ? { ...archive, data } : await readArchive(archive.row.periodKey) ?? archive;
}

export async function readAdminPayrollSettlement(period: string, today: string, refresh: boolean, autoClose = false, explainAutoClose = false): Promise<AdminPayrollSettlement> {
  const [stored, final] = await Promise.all([readArchive(period), currentFinal(period)]);
  const archive = stored && final?.id !== stored.data.runId && !stored.data.changedAt ? await flagChange(stored, true) : stored;
  const canArchive = Boolean(final && period < today.slice(0, 7));
  const tolerance = archive ? archive.data.tolerance === true : payrollSettlementRulesEnabled(period);
  const recurring = archive ? archive.data.recurring === true : tolerance;
  const detailsFor = (evidence: PayrollSettlementEvidence) => final && tolerance
    ? inspectPayrollSettlement(evidence, archiveAccruals(final, period), tolerance, recurring).settlementDetails : undefined;
  if (archive && !archive.data.changedAt && !refresh) {
    return { ...archive.data.evidence, archive: statusOf(archive), canArchive, archivedRows: archive.data.totals,
      settlementDetails: detailsFor(archive.data.evidence) };
  }
  const live = await loadFresh(period, today, refresh || Boolean(archive?.data.changedAt), !archive).catch(error => {
    if (!archive || refresh) throw error;
    return null;
  });
  if (!live && archive) return { ...archive.data.evidence, archive: statusOf(archive),
    archivedRows: archive.data.totals, canArchive: false, archiveSourceUnavailable: true };
  if (!live) throw Error('PAYROLL_SETTLEMENT_MISSING');
  let resultArchive = archive;
  if (recurring && archive && refresh && !archive.data.changedAt && live.cash.dateTo > archive.data.evidence.cash.dateTo) {
    if (hasLateReceipt(archive, live.cash.documents)) await flagChange(archive, true);
    else await verifyArchivedPayrollPeriod(period);
    resultArchive = await readArchive(period) ?? archive;
    if (!resultArchive.data.changedAt) {
      return { ...resultArchive.data.evidence, archive: statusOf(resultArchive), canArchive,
        archivedRows: resultArchive.data.totals, settlementDetails: detailsFor(resultArchive.data.evidence) };
    }
  }
  const inspection = final && ((archive && (archive.data.changedAt || refresh)) || (!archive && (autoClose || explainAutoClose || tolerance) && canArchive))
    ? inspectPayrollSettlement(live, archiveAccruals(final, period), tolerance, recurring) : null;
  if (archive && refresh && !resultArchive?.data.changedAt && inspection) {
    resultArchive = await flagChange(archive, !inspection.complete || inspection.hash !== archive.row.contentHash);
  }
  if (autoClose && canArchive && !archive && inspection?.safeForAutomaticClose) {
    // Verify a complete fresh read before persisting; the initial display can use cached sources.
    const result = await closeAdminPayrollSettlement(period, today, null).catch(() => null);
    if (result && 'archive' in result) {
      const saved = await readArchive(period);
      if (saved && !saved.data.changedAt && saved.data.runId === final?.id) {
        return { ...saved.data.evidence, archive: statusOf(saved), canArchive, archivedRows: saved.data.totals,
          settlementDetails: detailsFor(saved.data.evidence) };
      }
    }
  }
  const settlementComparison = resultArchive?.data.changedAt && inspection
    ? compareArchivedPayrollSettlement(resultArchive.data.totals, resultArchive.data.evidence, inspection.rows, live)
    : undefined;
  const automaticCloseHold: PayrollAutomaticCloseHold | undefined = resultArchive ? undefined
    : explainAutoClose ? !final ? { reason: 'no-final' } : inspection?.automaticCloseHold ?? { reason: 'awaiting-check' }
      : tolerance ? inspection?.automaticCloseHold : undefined;
  const result = { ...live, archive: resultArchive ? statusOf(resultArchive) : null, canArchive,
    archivedRows: resultArchive?.data.totals, settlementComparison, automaticCloseHold,
    settlementDetails: tolerance ? inspection?.settlementDetails : undefined,
    settlementBlocked: tolerance && !resultArchive && period < FIRST_PLANNED_PERIOD ? inspection?.blocked : undefined };
  await storeAdminPayrollDisplay(result, final?.id ?? null).catch(() => {
    console.error('Failed to store verified ADMIN payroll payouts');
  });
  return result;
}

export async function closeAdminPayrollSettlement(period: string, today: string, userId: number | null) {
  const automatically = userId === null;
  const [archive, run] = await Promise.all([readArchive(period), currentFinal(period)]);
  if (period >= today.slice(0, 7) || !run) return { error: 'Сначала утвердите ведомость завершившегося месяца.' };
  if (archive && !archive.data.changedAt && archive.data.runId === run.id) return { archive: statusOf(archive) };
  if (automatically && archive) return { error: 'Изменившаяся сверка требует проверки.' };
  const evidence = await loadFresh(period, today, true, false);
  const tolerance = payrollSettlementRulesEnabled(period);
  const inspection = inspectPayrollSettlement(evidence, archiveAccruals(run, period), tolerance);
  if (!inspection.complete) return { error: 'Фиксация доступна после полной выдачи и сверки всех расходников.', blocked: inspection.blocked };
  if (automatically && !inspection.safeForAutomaticClose) return { error: 'Выдачи требуют ручной сверки.' };
  if (!calendarPayrollEvidence(evidence)) return { error: 'Не удалось получить подтверждённые движения 1С за весь месяц.' };
  const sealedAt = new Date().toISOString();
  const data: Archive = { runId: run.id, sealedAt, sealedBy: userId, automatically,
    tolerance: tolerance ? true : undefined, recurring: tolerance ? true : undefined, reviewedAt: sealedAt, evidence, totals: inspection.rows };
  const values = { payloadVersion: ARCHIVE_VERSION, payload: json(data), contentHash: inspection.hash,
    sourceCheckedAt: new Date(evidence.cash.checkedAt) };
  try {
    return await prisma.$transaction(async tx => {
      await tx.$queryRaw`SELECT id FROM "PayrollPeriod" WHERE id = ${run.periodId} FOR UPDATE`;
      const latest = await tx.payrollRun.findFirst({ where: { periodId: run.periodId, status: 'FINAL' },
        orderBy: { id: 'desc' }, select: { id: true } });
      if (latest?.id !== run.id) return { error: 'Ведомость изменилась во время сверки. Обновите выплаты и повторите фиксацию.' };
      if (!archive) {
        const row = await tx.payrollOneCControlSnapshot.create({ data: { ...snapshotKey(period), ...values } });
        return { archive: statusOf({ row, data }) };
      }
      const updated = await tx.payrollOneCControlSnapshot.updateMany({
        where: { id: archive.row.id, revision: archive.row.revision, updatedAt: archive.row.updatedAt },
        data: { ...values, revision: { increment: 1 } },
      });
      if (!updated.count) return { error: 'Сверка уже изменилась. Обновите выплаты.' };
      await tx.payrollOneCControlSnapshot.create({ data: {
        ...snapshotKey(period), kind: ARCHIVE_KIND + '_REV_' + archive.row.revision, payloadVersion: archive.row.payloadVersion,
        payload: json(archive.data), sourceCheckedAt: archive.row.sourceCheckedAt, contentHash: archive.row.contentHash,
      } });
      return { archive: statusOf({ row: { ...archive.row, revision: archive.row.revision + 1 }, data }) };
    });
  } catch (error) {
    if (uniqueError(error)) return { error: 'Сверка уже изменилась. Обновите выплаты.' };
    throw error;
  }
}

function hasLateReceipt(archive: StoredArchive, docs: PayrollSettlementEvidence['cash']['documents']) {
  const period = archive.row.periodKey;
  const names = archive.data.totals.map(row => row.name);
  return docs.some(doc => {
    if (!doc.identityConfirmed || doc.documentDate <= archive.data.evidence.cash.dateTo
      || (doc.advancePeriod && doc.advancePeriod !== period)) return false;
    const name = matchPayrollAdvanceEmployee({ ...doc, periodKey: period }, names);
    return name && payrollPaymentMonth(name, doc)?.period === period;
  });
}

export async function flagLateArchivedPayments(evidence: Pick<PayrollSettlementEvidence, 'periodKey' | 'cash'>) {
  const docs = evidence.cash.documents.filter(doc => doc.identityConfirmed);
  if (!docs.length) return;
  const possiblePeriods = new Set(docs.flatMap(doc => {
    const month = doc.documentDate.slice(0, 7);
    const labelled = /^(?:зарплата|заработная плата) за (20\d{2})[-.](0[1-9]|1[0-2])\s*[.]?$/iu.exec(doc.comment.trim());
    return doc.advancePeriod ? [doc.advancePeriod] : labelled ? [`${labelled[1]}-${labelled[2]}`]
      : [month, payrollCalendarMonth(month).previous];
  }).filter(period => period < evidence.periodKey));
  if (!possiblePeriods.size) return;
  const candidates = await prisma.payrollOneCControlSnapshot.findMany({
    where: { kind: ARCHIVE_KIND, periodKey: { in: [...possiblePeriods] }, sourceCheckedAt: { lt: new Date(evidence.cash.checkedAt) } },
  });
  for (const candidate of candidates) {
    const archive = archivedPayload(candidate);
    if (!archive || archive.data.changedAt || archive.data.evidence.cash.dateTo >= evidence.cash.dateTo) continue;
    if (hasLateReceipt(archive, docs)) await flagChange(archive, true);
  }
}

// A bounded audit is triggered by normal ADMIN use and runs outside the response.
export async function auditOneArchivedPayrollMonth(today: string) {
  const slot = { periodKey: today.slice(0, 7), kind: AUDIT_KIND, dateFrom: today, dateTo: today };
  const existing = await prisma.payrollOneCControlSnapshot.findUnique({ where: { periodKey_kind_dateFrom_dateTo: slot }, select: { id: true } });
  if (existing) return;
  const selected = archivedPayload(await prisma.payrollOneCControlSnapshot.findFirst({
    where: { kind: ARCHIVE_KIND }, orderBy: [{ updatedAt: 'asc' }, { id: 'asc' }],
  }));
  if (!selected) return;
  try {
    await prisma.payrollOneCControlSnapshot.create({ data: { ...slot, payload: {}, contentHash: today, sourceCheckedAt: new Date() } });
  } catch (error) {
    if (uniqueError(error)) return;
    throw error;
  }
  try {
    await verifyArchivedPayrollPeriod(selected.row.periodKey);
  } finally {
    // A changed month or unavailable source must not starve other archived months.
    await prisma.payrollOneCControlSnapshot.updateMany({
      where: { id: selected.row.id, updatedAt: selected.row.updatedAt }, data: { updatedAt: new Date() },
    });
  }
}
