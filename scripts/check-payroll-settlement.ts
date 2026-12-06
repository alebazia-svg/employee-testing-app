import { prisma } from '@/lib/prisma';
import { getPayrollOneCCashPayments } from '@/lib/payroll-one-c-control-source';
import { payrollAutomaticClosureEnabled, payrollSettlementToday } from '@/lib/payroll-local-auto-close';
import { payrollCalendarMonth } from '@/lib/payroll-settlement-archive';
import { payrollSettlementWindow } from '@/lib/payroll-settlement-window';
import { auditOneArchivedPayrollMonth, closeAdminPayrollSettlement, flagLateArchivedPayments, inspectAdminPayrollSettlementForClose,
  localPayrollSettlementPeriods } from '@/lib/payroll-settlement-archive-store';
import { nextPayrollDate } from '@/lib/payroll-upcoming-plan';

async function auditScheduledPayroll(today: string) {
  const periodKey = today.slice(0, 7);
  const cash = await getPayrollOneCCashPayments(`${periodKey}-01`, today);
  await flagLateArchivedPayments({ periodKey, cash });
  await auditOneArchivedPayrollMonth(today);
}

async function run() {
  const [mode, requested, extra] = process.argv.slice(2);
  if (extra || (mode !== '--inspect' && mode !== '--scheduled') || (mode === '--scheduled' && requested)) {
    throw Error('Expected --inspect [YYYY-MM] or --scheduled.');
  }
  const today = payrollSettlementToday();
  const previousMonth = payrollCalendarMonth(today.slice(0, 7)).previous;
  if (requested && (!payrollSettlementWindow(requested, today) || requested > previousMonth)) throw Error('Choose a completed month.');
  if (mode === '--scheduled' && !payrollAutomaticClosureEnabled()) {
    console.info(JSON.stringify({ status: 'disabled' }));
    return;
  }
  const { pending } = await localPayrollSettlementPeriods(previousMonth);
  const period = requested ?? pending ?? previousMonth;
  if (mode === '--scheduled' && (!pending || today <= nextPayrollDate(period, 16))) {
    await auditScheduledPayroll(today);
    console.info(JSON.stringify({ period, status: pending ? 'payout-date' : 'no-pending-period' }));
    return;
  }
  const review = await inspectAdminPayrollSettlementForClose(period, today);
  if (mode === '--inspect' || !review.ready) {
    if (mode === '--scheduled') await auditScheduledPayroll(today);
    console.info(JSON.stringify({ period, ...review }));
    return;
  }
  const result = await closeAdminPayrollSettlement(period, today, null);
  if ('error' in result) {
    console.info(JSON.stringify({ period, status: 'changed-during-recheck' }));
    return;
  }
  await auditScheduledPayroll(today);
  console.info(JSON.stringify({ period, status: result.archive.status, revision: result.archive.revision }));
}

void run().catch(error => {
  console.error(JSON.stringify({ status: 'check-failed', error: error instanceof Error ? error.name : 'unknown' }));
  process.exitCode = 1;
}).finally(() => prisma.$disconnect());
