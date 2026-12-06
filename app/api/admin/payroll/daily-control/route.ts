import { moscowDateKey } from '@/lib/one-c-date';
import { readCheckedLiveRetailPromo } from '@/lib/payroll-retail-promo-live';
import { prisma } from '@/lib/prisma';
import { getIncludedRetailPromoThrough, retailPromoAutomaticEnabled } from '@/lib/payroll-retail-promo-store';
import { requireAdminApi } from '@/lib/admin-api-auth';
import { readPayrollOneCControl, refreshPayrollOneCControl } from '@/lib/payroll-one-c-refresh';
import { withPayrollSourceLock } from '@/lib/payroll-source-lock';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

export async function GET(request: Request) {
  const access = await requireAdminApi();
  if (!access.ok) return access.response;
  if (new URL(request.url).searchParams.get('promoLive') === '1') {
    const now = new Date();
    const [live, includedThrough] = retailPromoAutomaticEnabled()
      ? await Promise.all([readCheckedLiveRetailPromo(now), getIncludedRetailPromoThrough(prisma)]) : [null, undefined];
    const salesThrough = live ? moscowDateKey(now) : undefined;
    return Response.json({ employees: live?.employees ?? null, receiptPreview: live?.receiptPreview, includedThrough, salesThrough }, { headers: { 'Cache-Control': 'private, no-store' } });
  }
  return readPayrollOneCControl(request);
}

export async function POST(request: Request) {
  const access = await requireAdminApi();
  if (!access.ok) return access.response;
  const result = await withPayrollSourceLock(() => refreshPayrollOneCControl(request));
  return result ?? Response.json({ error: 'Данные уже обновляются. Попробуйте чуть позже.' }, { status: 409 });
}
