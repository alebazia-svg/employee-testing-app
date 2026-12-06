import 'server-only';
import { createHash } from 'node:crypto';
import type { Prisma } from '@prisma/client';
import { moscowDateKey, parseOneCDateTime } from './one-c-date';
import { retailPromo } from './payroll-retail-promo';
import { isRetailPromoProduct } from './payroll-retail-promo-breakdown';
import { retailPromoPeriod } from './payroll-retail-promo-snapshot';
import type { AdminRetailPromoLive, RetailPromoLivePosting, RetailPromoLiveSalesPosting } from './payroll-retail-promo-live-view';
import { prisma } from './prisma';

const version = 1;
const names = Object.values(retailPromo.employees);
const legacySlot = { periodKey: retailPromoPeriod, kind: 'RETAIL_PROMO_LIVE', dateFrom: retailPromo.from, dateTo: retailPromo.from };
const slot = { ...legacySlot, kind: 'RETAIL_PROMO_LIVE_V2' };
const adminSlot = { ...legacySlot, kind: 'RETAIL_PROMO_ADMIN_LIVE' };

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
  await writeCheckpoint(slot, payload, sourceCheckedAt);
}

async function writeCheckpoint(key: typeof slot, payload: Prisma.InputJsonValue, sourceCheckedAt: Date) {
  const data = { payload, payloadVersion: version, sourceCheckedAt, contentHash: createHash('sha256').update(JSON.stringify(payload)).digest('hex') };
  await prisma.$transaction(async tx => {
    const created = await tx.payrollOneCControlSnapshot.createMany({ data: { ...key, ...data }, skipDuplicates: true });
    if (!created.count) {
      // An older request may finish after a newer verification in another worker.
      await tx.payrollOneCControlSnapshot.updateMany({
        where: { ...key, sourceCheckedAt: { lt: sourceCheckedAt } },
        data: { ...data, revision: { increment: 1 } },
      });
    }
  }, { maxWait: 1000, timeout: 3000 });
}

export async function saveAdminRetailPromoLiveCheckpoint(value: AdminRetailPromoLive, sourceCheckedAt: Date) {
  const { employees, receiptPreview, checkedAt } = value;
  const payload = { employees, receiptPreview, checkedAt } satisfies Prisma.InputJsonValue;
  await writeCheckpoint(adminSlot, payload, sourceCheckedAt);
}

function isAdminPosting(value: unknown, through: string): value is RetailPromoLiveSalesPosting {
  if (!isPosting(value, through)) return false;
  const row = value as Partial<RetailPromoLiveSalesPosting>;
  return Number.isFinite(row.revenue) && typeof row.document === 'string' && row.document.length > 0;
}

export async function readAdminRetailPromoLiveCheckpoint(now = new Date()): Promise<AdminRetailPromoLive | null> {
  const stored = await prisma.payrollOneCControlSnapshot.findUnique({
    where: { periodKey_kind_dateFrom_dateTo: adminSlot },
    select: { payload: true, payloadVersion: true, sourceCheckedAt: true },
  });
  if (!stored || stored.payloadVersion !== version || !stored.payload || typeof stored.payload !== 'object') return null;
  const { employees, receiptPreview, checkedAt } = stored.payload as Partial<AdminRetailPromoLive>;
  const salesThrough = moscowDateKey(stored.sourceCheckedAt);
  const completed = typeof checkedAt === 'string' ? Date.parse(checkedAt) : NaN;
  if (!checkedAt || !salesThrough.startsWith(retailPromoPeriod + '-')
    || !Number.isFinite(completed) || completed < stored.sourceCheckedAt.getTime() || completed > now.getTime()) return null;
  if (!employees || !receiptPreview || !names.every(name =>
    Array.isArray(employees[name]) && employees[name].every(row => isAdminPosting(row, salesThrough))
      && Array.isArray(receiptPreview[name]) && receiptPreview[name].every(row => isPosting(row, salesThrough) && row.quantity > 0),
  )) return null;
  return { employees, receiptPreview, checkedAt, salesThrough };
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
