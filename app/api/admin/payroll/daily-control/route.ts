import { moscowDateKey } from '@/lib/one-c-date';
import { readCheckedLiveRetailPromo } from '@/lib/payroll-retail-promo-live';
import { saveAdminRetailPromoLiveCheckpoint } from '@/lib/payroll-retail-promo-live-store';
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
    const headers = { 'Cache-Control': 'private, no-store' };
    if (!live) return Response.json({ employees: null, includedThrough }, { headers });
    const data = {
      employees: live.employees, receiptPreview: live.receiptPreview, includedThrough,
      checkedAt: live.checkedAt, salesThrough: moscowDateKey(live.sourceCheckedAt),
    };
    await saveAdminRetailPromoLiveCheckpoint(data, live.sourceCheckedAt).catch(() => {
      console.error('Failed to store verified ADMIN campaign sales');
    });
    return Response.json(data, { headers });
  }
  return readPayrollOneCControl(request);
}

export async function POST(request: Request) {
  const access = await requireAdminApi();
  if (!access.ok) return access.response;
  const result = await withPayrollSourceLock(() => refreshPayrollOneCControl(request));
  return result ?? Response.json({ error: 'Данные уже обновляются. Попробуйте чуть позже.' }, { status: 409 });
}
