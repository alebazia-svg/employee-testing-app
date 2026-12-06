import 'server-only';
import { createHash } from 'node:crypto';
import type { Prisma, PrismaClient } from '@prisma/client';
import { buildPayrollSalesCompactSnapshot, type PayrollSalesClassificationRule } from './payroll-sales-classification';
import { aggregatePayrollOneCControlSlices, isPayrollOneCControlSlice } from './payroll-one-c-control-snapshots';
import { buildSalesPayrollSummaries } from './payroll-calculation-engine';
import { getPayrollOneCSourceFingerprint, type PayrollOneCAggregateSourceKind } from './payroll-one-c-control-aggregate';
import { buildRetailPromoBreakdown, retailPromoBreakdownAmount } from './payroll-retail-promo-breakdown';
import { applyVerifiedRetailPromoPayroll, retailPromo } from './payroll-retail-promo';
import { legacyRetailPromoSnapshotKind, promoPayrollFromSnapshot, readRetailPromoSnapshot, retailPromoPeriod, retailPromoSnapshotKind, type RetailPromoSnapshot } from './payroll-retail-promo-snapshot';

// Recheck the expanded product scope without overwriting the proofs used by
// the previous release or losing the last verified employee calculation.
const proofKind = (sourceKind: PayrollOneCAggregateSourceKind) => sourceKind === 'FINAL' ? 'RETAIL_PROMO_FINAL_V2' : retailPromoSnapshotKind;
const ruleOrder = [{ priority: 'asc' }, { id: 'asc' }] as const;
export const RETAIL_PROMO_CHANGED = 'RETAIL_PROMO_CHANGED';
// The December campaign ships enabled with the portal release. Keep an
// explicit stop switch without requiring changes to the runtime configuration.
export const retailPromoAutomaticEnabled = () => process.env.PAYROLL_RETAIL_PROMO_ENABLED !== '0';
export const retailPromoChangedMessage = 'Данные акции изменились. Обновите расчёт перед сохранением или утверждением.';

export function getRetailPromoRulesFingerprint(rules: readonly PayrollSalesClassificationRule[]) {
  const values = rules.map(rule => [
    rule.id, rule.isActive, rule.priority, rule.matchType, rule.itemText, rule.categoryText, rule.article,
    rule.department, rule.saleContext, rule.targetCalculationType,
  ]);
  return createHash('sha256').update(JSON.stringify(values)).digest('hex');
}

export async function readStoredRetailPromo(
  db: Pick<PrismaClient, 'payrollOneCControlSnapshot'>,
  scope: { periodKey: string; verifiedThrough: string; salesFingerprint: string },
  rules: readonly PayrollSalesClassificationRule[],
  sourceKind: PayrollOneCAggregateSourceKind = 'DAILY',
) {
  if (scope.periodKey !== retailPromoPeriod || scope.verifiedThrough < retailPromo.from) return null;
  const row = await db.payrollOneCControlSnapshot.findFirst({
    where: { periodKey: scope.periodKey, kind: proofKind(sourceKind), dateFrom: retailPromo.from },
    orderBy: { dateTo: 'desc' },
    select: { payload: true },
  });
  if (!row) return retailPromoAutomaticEnabled() ? { state: 'review' } as const : null;
  const snapshot = readRetailPromoSnapshot(row.payload, { ...scope, rulesFingerprint: getRetailPromoRulesFingerprint(rules) });
  if (!snapshot) return { state: 'review' } as const;
  // An older ADMIN aggregate can survive briefly after source refresh. Never
  // attach a previously verified promo to it if the current source rows differ.
  const rows = await db.payrollOneCControlSnapshot.findMany({
    where: { periodKey: scope.periodKey, kind: sourceKind },
    orderBy: { dateTo: 'asc' },
    select: { kind: true, dateFrom: true, dateTo: true, contentHash: true, revision: true },
  });
  if (rows.at(-1)?.dateTo !== scope.verifiedThrough || getPayrollOneCSourceFingerprint(rows) !== scope.salesFingerprint) {
    return { state: 'review' } as const;
  }
  return { state: 'ready', snapshot } as const;
}

/** A prior campaign proof is usable only with the same closed inputs it verified. */
export async function readEarlierRetailPromo(
  db: Pick<PrismaClient, 'payrollOneCControlSnapshot'>,
  periodKey: string,
  slices: Parameters<typeof getPayrollOneCSourceFingerprint>[0],
  rules: readonly PayrollSalesClassificationRule[],
) {
  const latest = slices.at(-1)?.dateTo;
  if (periodKey !== retailPromoPeriod || !latest || latest < retailPromo.from) return null;
  const rows = await db.payrollOneCControlSnapshot.findMany({
    where: { periodKey, dateFrom: retailPromo.from, OR: [
      { kind: retailPromoSnapshotKind, dateTo: { lt: latest } },
      { kind: legacyRetailPromoSnapshotKind, dateTo: { lte: latest } },
    ] },
    orderBy: [{ dateTo: 'desc' }, { kind: 'desc' }],
    select: { dateTo: true, payload: true },
  });
  const rulesFingerprint = getRetailPromoRulesFingerprint(rules);
  for (const row of rows) {
    const prefix = slices.filter(slice => slice.dateTo <= row.dateTo);
    if (prefix.at(-1)?.dateTo !== row.dateTo) continue;
    const snapshot = readRetailPromoSnapshot(row.payload, {
      periodKey, verifiedThrough: row.dateTo, salesFingerprint: getPayrollOneCSourceFingerprint(prefix), rulesFingerprint,
    });
    if (snapshot) return snapshot;
  }
  return null;
}

export async function getIncludedRetailPromoThrough(db: Pick<PrismaClient, 'payrollOneCControlSnapshot' | 'payrollClassificationRule'>) {
  const [rows, rules] = await Promise.all([
    db.payrollOneCControlSnapshot.findMany({ where: { periodKey: retailPromoPeriod, kind: 'DAILY' },
      orderBy: { dateTo: 'asc' }, select: { kind: true, dateFrom: true, dateTo: true, contentHash: true, revision: true } }),
    db.payrollClassificationRule.findMany({ orderBy: [...ruleOrder] }),
  ]);
  const verifiedThrough = rows.at(-1)?.dateTo ?? '';
  const current = await readStoredRetailPromo(db, {
    periodKey: retailPromoPeriod, verifiedThrough, salesFingerprint: getPayrollOneCSourceFingerprint(rows),
  }, rules as unknown as PayrollSalesClassificationRule[]);
  return current?.state === 'ready' ? verifiedThrough : undefined;
}

export async function getRetailPromoSaveEvidence(
  db: Pick<PrismaClient, 'payrollOneCControlSnapshot' | 'payrollClassificationRule'>,
  periodKey: string,
  sourceSummary: Record<string, unknown> | null,
) {
  if (periodKey !== retailPromoPeriod) return null;
  const snapshots = await db.payrollOneCControlSnapshot.findMany({
    where: { periodKey, kind: { in: ['FINAL', 'DAILY'] } },
    orderBy: { dateTo: 'asc' },
    select: { kind: true, dateFrom: true, dateTo: true, contentHash: true, revision: true, payload: true },
  });
  const sourceKind = snapshots.some(row => row.kind === 'FINAL') ? 'FINAL' : 'DAILY';
  const rows = snapshots.filter(row => row.kind === sourceKind);
  const verifiedThrough = rows.at(-1)?.dateTo ?? '';
  const rules = await db.payrollClassificationRule.findMany({ orderBy: [...ruleOrder] });
  const evidence = await readStoredRetailPromo(db, {
    periodKey, verifiedThrough, salesFingerprint: getPayrollOneCSourceFingerprint(rows),
  }, rules as unknown as PayrollSalesClassificationRule[], sourceKind);
  const claimed = sourceSummary?.retailPromoProof;
  if (!evidence) {
    if (claimed) throw new Error(RETAIL_PROMO_CHANGED);
    return null;
  }
  if (evidence.state !== 'ready' || sourceSummary?.kind !== 'automatic-1c-v1'
    || sourceSummary.verifiedThrough !== verifiedThrough) throw new Error(RETAIL_PROMO_CHANGED);
  const { snapshot } = evidence;
  const marker = { verifiedThrough, salesFingerprint: snapshot.salesFingerprint, rulesFingerprint: snapshot.rulesFingerprint };
  if (!claimed || typeof claimed !== 'object' || !Object.entries(marker).every(
    ([key, value]) => (claimed as Record<string, unknown>)[key] === value,
  )) throw new Error(RETAIL_PROMO_CHANGED);

  const movements = [...snapshot.result.sales, ...snapshot.result.returns];
  const detailed = Object.values(retailPromo.employees).map(employee => [employee, buildRetailPromoBreakdown(movements, employee)] as const);
  const amounts = new Map(detailed.map(([employee, lines]) => [employee, retailPromoBreakdownAmount(lines)]));
  const breakdown = { version: 1, employees: Object.fromEntries(detailed) };
  const slices = rows.map(row => row.payload).filter(isPayrollOneCControlSlice);
  if (!slices.length || slices.length !== rows.length) throw new Error(RETAIL_PROMO_CHANGED);
  const { sales } = aggregatePayrollOneCControlSlices(slices);
  const compact = buildPayrollSalesCompactSnapshot(sales.rows.map(row => ({
    ...row, registrar: '', registrars: [], profitability: row.revenue ? row.grossProfit / row.revenue * 100 : 0,
    sourceCostReviewRows: row.costReviewRows, sourceCostCalculationPendingRows: row.costCalculationPendingRows,
  })), rules as unknown as PayrollSalesClassificationRule[], periodKey);
  const expected = applyVerifiedRetailPromoPayroll(periodKey, buildSalesPayrollSummaries(compact.managerSummaries), promoPayrollFromSnapshot(snapshot));
  const relevant = new Set([...amounts.keys(), ...snapshot.accessory.filter(line => line.amount !== 0).map(line => line.employee)]);
  const accessory = new Map(expected.filter(row => relevant.has(row.manager)).map(row => [row.manager, {
    amount: row.accessoryBonus, base: row.accessoryBase ?? 0,
  }]));
  const digest = createHash('sha256').update(JSON.stringify(snapshot)).digest('hex');
  return { amounts, accessory, breakdown, proof: { ...marker, digest } };
}

/** Publish only a proof matching the persisted sales through its cutoff and current rule revisions.
 * No external reads take place inside the transaction.
 */
export async function saveRefreshedRetailPromoProof(db: PrismaClient, proof: RetailPromoSnapshot, sourceKind: PayrollOneCAggregateSourceKind = 'DAILY', closedDailyPrefix = false) {
  return db.$transaction(async tx => {
    const [rows, rules] = await Promise.all([
      tx.payrollOneCControlSnapshot.findMany({ where: { periodKey: proof.periodKey, kind: sourceKind },
        orderBy: { dateTo: 'asc' }, select: { kind: true, dateFrom: true, dateTo: true, contentHash: true, revision: true } }),
      tx.payrollClassificationRule.findMany({ orderBy: [...ruleOrder] }),
    ]);
    const covered = sourceKind === 'DAILY' && closedDailyPrefix ? rows.filter(row => row.dateTo <= proof.verifiedThrough) : rows;
    if (covered.at(-1)?.dateTo !== proof.verifiedThrough || !readRetailPromoSnapshot(proof, {
      periodKey: proof.periodKey, verifiedThrough: proof.verifiedThrough,
      salesFingerprint: getPayrollOneCSourceFingerprint(covered),
      rulesFingerprint: getRetailPromoRulesFingerprint(rules as unknown as PayrollSalesClassificationRule[]),
    })) return false;

    const key = { periodKey: proof.periodKey, kind: proofKind(sourceKind), dateFrom: retailPromo.from, dateTo: proof.verifiedThrough };
    const payload = proof as unknown as Prisma.InputJsonValue;
    const contentHash = createHash('sha256').update(JSON.stringify(proof)).digest('hex');
    const existing = await tx.payrollOneCControlSnapshot.findUnique({
      where: { periodKey_kind_dateFrom_dateTo: key }, select: { contentHash: true },
    });
    if (existing?.contentHash === contentHash) return true;
    const values = { payload, payloadVersion: proof.version, contentHash, sourceCheckedAt: new Date() };
    await tx.payrollOneCControlSnapshot.upsert({ where: { periodKey_kind_dateFrom_dateTo: key },
      create: { ...key, ...values }, update: { ...values, revision: { increment: 1 } } });
    return true;
  }, { isolationLevel: 'Serializable' });
}
