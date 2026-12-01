import { requireAdminApi } from '@/lib/admin-api-auth';
import { payrollSettlementWindow } from '@/lib/payroll-settlement-window';
import { PayrollSettlementReadError, readPayrollAgreementHistory, readPayrollSettlementSource } from '@/lib/payroll-settlement-source';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';
export async function GET(request: Request) {
  const auth = await requireAdminApi();
  if (!auth.ok) return auth.response;
  const periodKey = new URL(request.url).searchParams.get('period') ?? '';
  const today = new Intl.DateTimeFormat('sv-SE', { timeZone: 'Europe/Moscow' }).format(new Date());
  if (!/^20\d{2}-(0[1-9]|1[0-2])$/.test(periodKey) || periodKey > today.slice(0, 7)) return Response.json({ error: 'Выберите прошедший или текущий месяц.' }, { status: 400 });
  const window = payrollSettlementWindow(periodKey, today);
  if (!window) return Response.json({ error: 'Некорректный период проверки.' }, { status: 400 });
  const headers = { 'Cache-Control': 'no-store' };
  try {
    const refresh = new URL(request.url).searchParams.get('refresh') === '1';
    const settlement = await readPayrollSettlementSource(periodKey, today, refresh, true, true);
    const agreement = periodKey >= '2026-11'
      ? await readPayrollAgreementHistory(settlement.cash, today, refresh).catch(() => null)
      : null;
    return Response.json({ ...settlement, agreement }, { headers });
  } catch (error) {
    const source = error instanceof PayrollSettlementReadError ? error.source : null;
    return Response.json({ source, error: 'Не удалось проверить выплаты в 1С.' }, { status: 503, headers });
  }
}
