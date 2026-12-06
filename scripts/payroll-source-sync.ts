import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { prisma } from '../lib/prisma';
import { payrollFeatureState } from '../lib/payroll-features';
import { refreshPayrollOneCControl } from '../lib/payroll-one-c-refresh';
import { refreshPayrollAttendance } from '../lib/payroll-attendance-refresh';
import { withPayrollSourceLock } from '../lib/payroll-source-lock';
import { payrollSyncPeriods, syncPayrollSources } from '../lib/payroll-source-sync';
import { isPayrollSourceSyncEligible } from '../lib/payroll-source-sync-store';
import { checkpointVerifiedPersonalAccruals } from '../lib/payroll-current-store';
import { payrollAutomaticClosureEnabled } from '../lib/payroll-local-auto-close';

async function refreshSources(now: Date) {
  const results = await withPayrollSourceLock(async () => {
    const rows = await syncPayrollSources(now, {
      eligible: ({ periodKey }) => isPayrollSourceSyncEligible(periodKey),
      sales: refreshPayrollOneCControl,
      attendance: refreshPayrollAttendance,
    });
    if (rows[0]?.attendance) await checkpointVerifiedPersonalAccruals(rows[0].period);
    return rows;
  });
  console.log(JSON.stringify({ persisted: results !== null, state: results === null ? 'busy' : 'completed', results }));
  if (results?.some(row => row.state === 'incomplete')) process.exitCode = 1;
}

async function checkSettlement() {
  if (!payrollAutomaticClosureEnabled()) return;
  const { stdout } = await promisify(execFile)(process.execPath,
    ['--conditions=react-server', '--import', 'tsx', 'scripts/check-payroll-settlement.ts', '--scheduled'],
    { timeout: 2 * 60_000, killSignal: 'SIGKILL', maxBuffer: 16_384 });
  const { period, status } = JSON.parse(stdout.trim()) as { period?: string; status: string };
  console.log(JSON.stringify({ payrollSettlement: { period, status } }));
}

async function main() {
  // Dry-run remains source-free. The installed timer uses the confirmed mode.
  const now = new Date();
  if (!process.argv.includes('--confirm-snapshot-write')) {
    console.log(JSON.stringify({ persisted: false, periods: payrollSyncPeriods(now).map(p => p.periodKey) }));
    return;
  }
  if (!payrollFeatureState().draftsEnabled) throw Error('PAYROLL_DRAFTS_DISABLED');
  // Settlement has its own deadline and process. A failure in either job
  // must not prevent the other job from running.
  const [sources, settlement] = await Promise.allSettled([refreshSources(now), checkSettlement()]);
  if (settlement.status === 'rejected') {
    console.error('PAYROLL_SETTLEMENT_CHECK_FAILED');
    process.exitCode = 1;
  }
  if (sources.status === 'rejected') throw sources.reason;
}

// Hard process bound also stops a stalled upstream read and releases the DB lock.
const deadline = setTimeout(() => {
  console.error('PAYROLL_SOURCE_SYNC_TIMEOUT');
  process.exit(1);
}, 8 * 60_000);
deadline.unref();
main().catch(() => {
  // No raw source errors, credentials, employees or financial rows in journals.
  console.error('PAYROLL_SOURCE_SYNC_FAILED');
  process.exitCode = 1;
}).finally(async () => { clearTimeout(deadline); await prisma.$disconnect(); });
