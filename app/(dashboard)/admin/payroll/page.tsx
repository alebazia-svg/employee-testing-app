import { payrollAutomaticClosureEnabled, payrollSettlementPreviewEnabled, payrollSettlementReviewEnabled, payrollSettlementToday } from '@/lib/payroll-local-auto-close';
import { dianaAttendanceNote } from '@/lib/payroll-individual-note-server';
import { payrollDayReviewEnabled } from '@/lib/payroll-day-review';
import { redirect } from 'next/navigation';
import { getCurrentUser } from '@/lib/auth';
import AdminPayrollPage from './PayrollClient';
import { parsePayrollRolloverScenario, payrollRolloverDate } from '@/lib/payroll-rollover-preview';
import { payrollFeatureState } from '@/lib/payroll-features';
import { localPayrollSettlementPeriods, payrollSettlementEntryStatus } from '@/lib/payroll-settlement-archive-store';
import { payrollCalendarMonth } from '@/lib/payroll-settlement-archive';
import './payroll-settlement-preview.css';

export const dynamic = 'force-dynamic';

export default async function PayrollPage({searchParams}:{searchParams?:Promise<{period?:string;tab?:string;layout?:string;scenario?:string}>}) {
  const query=await searchParams;
  const testEnvironment = payrollSettlementPreviewEnabled();
  const localLayoutReview = testEnvironment && query?.layout === 'review';
  const layoutReview = localLayoutReview || !testEnvironment && payrollSettlementReviewEnabled();
  const scenario = localLayoutReview ? parsePayrollRolloverScenario(query?.scenario) : undefined;
  const today = scenario ? payrollRolloverDate : payrollSettlementToday();
  const current = today.slice(0, 7);
  const explicitPeriod=query?.period&&/^20\d{2}-(0[1-9]|1[0-2])$/.test(query.period)&&query.period<=current?query.period:undefined;
  const admin = await getCurrentUser();
  if (!admin) redirect('/login');
  if (admin.role !== 'ADMIN') redirect('/employee');
  const previous = payrollCalendarMonth(current).previous;
  const explicitEntry = Boolean(explicitPeriod || query?.tab === 'payments' || query?.tab === 'accruals');
  const automaticCloseEnabled = payrollAutomaticClosureEnabled();
  if (!layoutReview && !automaticCloseEnabled) {
    return <AdminPayrollPage individualAttendanceNote={dianaAttendanceNote} initialPeriod={explicitPeriod} initialPaymentsTab={query?.tab==='payments'}
      liveWorkspace dayReviewEnabled={payrollDayReviewEnabled()} serverDraftsEnabled={payrollFeatureState().draftsEnabled} testEnvironment={testEnvironment} />;
  }
  const older = automaticCloseEnabled && !scenario ? await localPayrollSettlementPeriods(previous).catch(() => undefined) : undefined;
  const paymentPeriod = older?.review?.periodKey ?? older?.pending ?? previous;
  const previousStatus = scenario
    ? scenario === 'closed' || scenario === 'changed' ? scenario : 'open'
    : await payrollSettlementEntryStatus(paymentPeriod).catch(() => 'open' as const);
  const previousClosed = previousStatus === 'closed' || previousStatus === 'closed-automatically';
  const previousSettlementNeedsReview = previousStatus === 'changed' || previousStatus === 'audit-unavailable';
  const initialPaymentsTab = !explicitEntry || query?.tab === 'payments';
  const initialPeriod = explicitPeriod ?? (!explicitEntry && !previousClosed ? paymentPeriod : current);
  return <AdminPayrollPage layoutReview={layoutReview} automaticCloseEnabled={automaticCloseEnabled} rolloverScenario={scenario} closedPaymentPeriod={previousClosed ? previous : undefined} closedPaymentAutomatically={previousStatus === 'closed-automatically'} paymentReview={previousSettlementNeedsReview ? { period: paymentPeriod, status: previousStatus } : undefined} individualAttendanceNote={dianaAttendanceNote} initialPeriod={initialPeriod} initialPaymentsTab={initialPaymentsTab} entryPeriods={{ accruals: current, payments: previousClosed ? current : paymentPeriod }} liveWorkspace dayReviewEnabled={payrollDayReviewEnabled()} serverDraftsEnabled={payrollFeatureState().draftsEnabled} testEnvironment={testEnvironment} />;
}
