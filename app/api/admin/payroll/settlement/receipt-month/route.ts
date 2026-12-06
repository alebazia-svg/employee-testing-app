import { requireAdminApi } from '@/lib/admin-api-auth';
import { payrollSettlementRulesEnabled, payrollSettlementToday } from '@/lib/payroll-local-auto-close';
import { confirmAdminPayrollReceiptMonth } from '@/lib/payroll-settlement-archive-store';
import { payrollSettlementWindow } from '@/lib/payroll-settlement-window';

export const runtime = 'nodejs';
const headers = { 'Cache-Control': 'no-store' };

export async function POST(request: Request) {
  const auth = await requireAdminApi();
  if (!auth.ok) return auth.response;
  const data = await request.json().catch(() => null);
  const today = payrollSettlementToday();
  if (!data || typeof data.period !== 'string' || typeof data.month !== 'string'
    || !payrollSettlementWindow(data.period, today) || !payrollSettlementWindow(data.month, today)
    || typeof data.receiptKey !== 'string' || !/^[a-f0-9-]{36}:\d+$/i.test(data.receiptKey)
    || typeof data.sourceVersion !== 'string' || data.sourceVersion.length > 1500) {
    return Response.json({ error: 'Выберите месяц и повторите подтверждение.' }, { status: 400, headers });
  }
  if (!payrollSettlementRulesEnabled(data.period)) return Response.json({ error: 'Подтверждение месяца недоступно для этой ведомости.' }, { status: 403, headers });
  try {
    const result = await confirmAdminPayrollReceiptMonth(data.period, today, auth.user.id, {
      receiptKey: data.receiptKey, month: data.month, sourceVersion: data.sourceVersion,
    });
    return Response.json(result, { status: 'error' in result ? 409 : 200, headers });
  } catch {
    return Response.json({ error: 'Не удалось сохранить месяц. Обновите выплаты и повторите подтверждение.' }, { status: 503, headers });
  }
}
