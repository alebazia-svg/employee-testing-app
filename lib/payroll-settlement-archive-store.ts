import 'server-only';
import { Prisma } from '@prisma/client';
import { prisma } from '@/lib/prisma';
import { agentCreditCommissionEmployee, isPayrollEmployeeActiveForPeriod, payrollEmployees } from './payroll-calculation-engine';
import { calendarPayrollEvidence, inspectPayrollSettlement, payrollCalendarMonth, type ArchivedPayrollRow,
  type PayrollSettlementArchiveStatus, type PayrollSettlementEvidence } from './payroll-settlement-archive';
import { payrollPaymentMonth } from './payroll-settlement-month';
import { matchPayrollAdvanceEmployee } from './payroll-one-c-advances';
import { readPayrollSettlementSource } from './payroll-settlement-source';
import { readZalinaAgreement } from './payroll-zalina-agreement';
import type { PayrollPlanInput } from './payroll-upcoming-plan';
import { FILM_NOVEMBER_CREDIT_PERIOD, FILM_TRAINEE_NAME } from './payroll-trainee';
import { createPersonalPayrollSourceCache } from './payroll-personal-source-cache';
import { employeePayrollMonths } from './employee-payroll-view';

const ARCHIVE_KIND = 'PAYOUT_RECONCILIATION';
const AUDIT_KIND = 'PAYOUT_RECONCILIATION_AUDIT';
const ARCHIVE_VERSION = 1;

type Archive = {
  runId: number;
  sealedAt: string;
  sealedBy: number;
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
  return { status: data.changedAt ? 'changed' : 'archived', revision: row.revision, sealedAt: data.sealedAt, reviewedAt: data.reviewedAt, auditFailedAt: data.auditFailedAt };
}

async function currentFinal(periodKey: string) {
  return prisma.payrollRun.findFirst({ where: { status: 'FINAL', period: { periodKey } }, orderBy: { id: 'desc' },
    select: { id: true, periodId: true, employeeResults: { select: {
      employeeName: true, salaryType: true, grossPay: true, netPay: true, dayPay: true, fixedDeduction: true,
      advance: true, agentCreditCommission: true,
    } } } });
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
  return { ...settlement, balance: settlement.balance, agreement,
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

export async function readAdminPayrollSettlement(period: string, today: string, refresh: boolean) {
  const [stored, final] = await Promise.all([readArchive(period), currentFinal(period)]);
  const archive = stored && final?.id !== stored.data.runId && !stored.data.changedAt ? await flagChange(stored, true) : stored;
  const canArchive = Boolean(final && period < today.slice(0, 7));
  if (archive && !archive.data.changedAt && !refresh) {
    return { ...archive.data.evidence, archive: statusOf(archive), canArchive, archivedRows: archive.data.totals };
  }
  const live = await loadFresh(period, today, refresh, !archive).catch(error => {
    if (!archive || refresh) throw error;
    return null;
  });
  if (!live && archive) return { ...archive.data.evidence, archive: statusOf(archive),
    archivedRows: archive.data.totals, canArchive: false, archiveSourceUnavailable: true };
  if (!live) throw Error('PAYROLL_SETTLEMENT_MISSING');
  let resultArchive = archive;
  if (archive && refresh && !archive.data.changedAt && final) {
    const inspection = inspectPayrollSettlement(live, archiveAccruals(final, period));
    resultArchive = await flagChange(archive, !inspection.complete || inspection.hash !== archive.row.contentHash);
  }
  return { ...live, archive: resultArchive ? statusOf(resultArchive) : null, canArchive, archivedRows: resultArchive?.data.totals };
}

export async function closeAdminPayrollSettlement(period: string, today: string, userId: number) {
  const [archive, run] = await Promise.all([readArchive(period), currentFinal(period)]);
  if (period >= today.slice(0, 7) || !run) return { error: 'Сначала утвердите ведомость завершившегося месяца.' };
  if (archive && !archive.data.changedAt && archive.data.runId === run.id) return { archive: statusOf(archive) };
  const evidence = await loadFresh(period, today, true, false);
  const inspection = inspectPayrollSettlement(evidence, archiveAccruals(run, period));
  if (!inspection.complete) return { error: 'Фиксация доступна после полной выдачи и сверки всех расходников.', blocked: inspection.blocked };
  if (!calendarPayrollEvidence(evidence)) return { error: 'Не удалось получить подтверждённые движения 1С за весь месяц.' };
  const sealedAt = new Date().toISOString();
  const data: Archive = { runId: run.id, sealedAt, sealedBy: userId, reviewedAt: sealedAt, evidence, totals: inspection.rows };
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

export async function flagLateArchivedPayments(evidence: PayrollSettlementEvidence) {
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
    const names = archive.data.totals.map(row => row.name);
    const late = docs.some(doc => {
      if (doc.documentDate <= archive.data.evidence.cash.dateTo || (doc.advancePeriod && doc.advancePeriod !== candidate.periodKey)) return false;
      const name = matchPayrollAdvanceEmployee({ ...doc, periodKey: candidate.periodKey }, names);
      return name && payrollPaymentMonth(name, doc)?.period === candidate.periodKey;
    });
    if (late) await flagChange(archive, true);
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
    if (selected.data.changedAt) return;
    const run = await currentFinal(selected.row.periodKey);
    if (!run || run.id !== selected.data.runId) {
      await flagChange(selected, true);
      return;
    }
    const evidence = await loadFresh(selected.row.periodKey, selected.data.evidence.cash.dateTo, true, false);
    const inspection = inspectPayrollSettlement(evidence, archiveAccruals(run, selected.row.periodKey));
    await flagChange(selected, !inspection.complete || inspection.hash !== selected.row.contentHash);
  } catch {
    await flagChange(selected, false, true);
  } finally {
    // A changed month or unavailable source must not starve other archived months.
    await prisma.payrollOneCControlSnapshot.updateMany({
      where: { id: selected.row.id, updatedAt: selected.row.updatedAt }, data: { updatedAt: new Date() },
    });
  }
}
