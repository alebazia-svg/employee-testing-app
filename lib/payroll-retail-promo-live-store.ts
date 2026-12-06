import 'server-only';
import { createHash } from 'node:crypto';
import type { Prisma } from '@prisma/client';
import { moscowDateKey, parseOneCDateTime } from './one-c-date';
import { retailPromo } from './payroll-retail-promo';
import { isRetailPromoProduct } from './payroll-retail-promo-breakdown';
import { retailPromoPeriod } from './payroll-retail-promo-snapshot';
import type { RetailPromoLivePosting } from './payroll-retail-promo-live-view';
import { prisma } from './prisma';

const version = 1;
const names = Object.values(retailPromo.employees);
const legacySlot = { periodKey: retailPromoPeriod, kind: 'RETAIL_PROMO_LIVE', dateFrom: retailPromo.from, dateTo: retailPromo.from };
const slot = { ...legacySlot, kind: 'RETAIL_PROMO_LIVE_V2' };

type Checkpoint = {
  employees: Record<string, RetailPromoLivePosting[]>;
  receiptPreview?: Record<string, RetailPromoLivePosting[]>;
  checkedAt: string;
};

function isPromoDay(value: unknown, through: string): value is string {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value) || value < retailPromo.from || value > through) return false;
  return parseOneCDateTime(value) !== null;
}

function isPosting(value: unknown, through: string): value is RetailPromoLivePosting {
  if (!value || typeof value !== 'object') return false;
  const row = value as Partial<RetailPromoLivePosting>;
  if (!isRetailPromoProduct(row.product) || !isPromoDay(row.postedDay, through)
    || typeof row.quantity !== 'number' || !Number.isSafeInteger(row.quantity) || row.quantity === 0) return false;
  return row.quantity > 0 ? row.originalPostedDay === undefined : isPromoDay(row.originalPostedDay, row.postedDay);
}

export async function saveRetailPromoLiveCheckpoint(value: Checkpoint, sourceCheckedAt: Date) {
  // Keep the private employee projection only. Documents, revenue and unread IDs stay out of the checkpoint.
  const employees = Object.fromEntries(names.map(name => [name, value.employees[name].map(
    ({ product, quantity, postedDay, originalPostedDay }) => ({ product, quantity, postedDay, ...(originalPostedDay ? { originalPostedDay } : {}) }),
  )]));
  const receiptPreview = Object.fromEntries(names.map(name => [name, (value.receiptPreview?.[name] ?? []).map(
    ({ product, quantity, postedDay }) => ({ product, quantity, postedDay }),
  )]));
  const payload = { employees, receiptPreview, checkedAt: value.checkedAt } satisfies Prisma.InputJsonValue;
  const data = { payload, payloadVersion: version, sourceCheckedAt, contentHash: createHash('sha256').update(JSON.stringify(payload)).digest('hex') };
  await prisma.$transaction(async tx => {
    const created = await tx.payrollOneCControlSnapshot.createMany({ data: { ...slot, ...data }, skipDuplicates: true });
    if (!created.count) {
      // An older request may finish after a newer verification in another worker.
      await tx.payrollOneCControlSnapshot.updateMany({
        where: { ...slot, sourceCheckedAt: { lt: sourceCheckedAt } },
        data: { ...data, revision: { increment: 1 } },
      });
    }
  }, { maxWait: 1000, timeout: 3000 });
}

export async function readRetailPromoLiveCheckpoint(now: Date) {
  const stored = await prisma.payrollOneCControlSnapshot.findFirst({
    where: { ...slot, kind: { in: [slot.kind, legacySlot.kind] } },
    orderBy: { kind: 'desc' },
    select: { payload: true, payloadVersion: true, sourceCheckedAt: true },
  });
  if (!stored || stored.payloadVersion !== version || !stored.payload || typeof stored.payload !== 'object') return null;
  const value = stored.payload as Partial<Checkpoint>;
  const through = moscowDateKey(stored.sourceCheckedAt);
  if (!through.startsWith(retailPromoPeriod + '-') || typeof value.checkedAt !== 'string') return null;
  const checkedAt = Date.parse(value.checkedAt);
  if (!Number.isFinite(checkedAt) || checkedAt < stored.sourceCheckedAt.getTime() || checkedAt > now.getTime()) return null;
  if (!value.employees || typeof value.employees !== 'object' || Object.keys(value.employees).length !== names.length
    || !names.every(name => Array.isArray(value.employees?.[name]) && value.employees[name].every(row => isPosting(row, through)))) return null;
  const preview = value.receiptPreview;
  const receiptPreview = preview && typeof preview === 'object' && names.every(name => Array.isArray(preview[name])
    && preview[name].every(row => isPosting(row, through) && row.quantity > 0)) ? preview : undefined;
  return { employees: value.employees, receiptPreview, checkedAt: value.checkedAt, sourceCheckedAt: stored.sourceCheckedAt };
}
