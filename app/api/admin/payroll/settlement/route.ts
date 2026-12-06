import { after } from 'next/server';
import { payrollAutomaticClosureEnabled, payrollSettlementToday } from '@/lib/payroll-local-auto-close';
import { requireAdminApi } from '@/lib/admin-api-auth';
import { payrollCalendarMonth } from '@/lib/payroll-settlement-archive';
import { payrollSettlementWindow } from '@/lib/payroll-settlement-window';
import { PayrollSettlementReadError } from '@/lib/payroll-settlement-source';
import { auditOneArchivedPayrollMonth, closeAdminPayrollSettlement,
  flagLateArchivedPayments, localPayrollSettlementPeriods, readAdminPayrollSettlement, readSavedAdminPayrollPayments } from '@/lib/payroll-settlement-archive-store';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';
const headers = { 'Cache-Control': 'no-store' };

function periodOf(request: Request) {
  const url = new URL(request.url);
  const period = url.searchParams.get('period') ?? '';
  const today = payrollSettlementToday();
  return { period, today, refresh: url.searchParams.get('refresh') === '1', valid: Boolean(payrollSettlementWindow(period, today)) };
}

function readError(error: unknown) {
  const source = error instanceof PayrollSettlementReadError ? error.source : null;
  return Response.json({ source, error: 'Не удалось проверить выплаты в 1С.' }, { status: 503, headers });
}

export async function GET(request: Request) {
  const auth = await requireAdminApi();
  if (!auth.ok) return auth.response;
  const { period, today, refresh, valid } = periodOf(request);
  if (!valid) return Response.json({ error: 'Выберите прошедший или текущий месяц.' }, { status: 400, headers });
  try {
    if (new URL(request.url).searchParams.get('snapshot') === 'stored') {
      return Response.json(await readSavedAdminPayrollPayments(period), { headers });
    }
    const priorPeriod = payrollCalendarMonth(today.slice(0, 7)).previous;
    const backgroundClosing = payrollAutomaticClosureEnabled();
    const openCycle = backgroundClosing ? await localPayrollSettlementPeriods(priorPeriod) : undefined;
    const settlement = await readAdminPayrollSettlement(period, today, refresh, false,
      backgroundClosing && period === (openCycle?.pending ?? priorPeriod));
    after(async () => {
      if (settlement.cash.dateTo === today) await flagLateArchivedPayments(settlement).catch(() => undefined);
      if (!backgroundClosing && !refresh) await auditOneArchivedPayrollMonth(today).catch(() => undefined);
    });
    return Response.json(settlement, { headers });
  } catch (error) {
    return readError(error);
  }
}

export async function POST(request: Request) {
  const auth = await requireAdminApi();
  if (!auth.ok) return auth.response;
  const { period, today, valid } = periodOf(request);
  if (!valid) return Response.json({ error: 'Выберите прошедший или текущий месяц.' }, { status: 400, headers });
  try {
    const result = await closeAdminPayrollSettlement(period, today, auth.user.id);
    return Response.json(result, { status: 'error' in result ? 409 : 200, headers });
  } catch (error) {
    if (error instanceof PayrollSettlementReadError) return readError(error);
    return Response.json({ error: 'Не удалось сохранить сверку выплат. Повторите попытку.' }, { status: 503, headers });
  }
}
