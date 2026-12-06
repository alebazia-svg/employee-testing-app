import { payrollAutomaticClosureEnabled, payrollSettlementPreviewEnabled, payrollSettlementReviewEnabled, payrollSettlementToday } from '@/lib/payroll-local-auto-close';
import { dianaAttendanceNote } from '@/lib/payroll-individual-note-server';
import { payrollDayReviewEnabled } from '@/lib/payroll-day-review';
import { redirect } from 'next/navigation';
import { getCurrentUser } from '@/lib/auth';
import AdminPayrollPage from './PayrollClient';
import { parsePayrollRolloverScenario, payrollRolloverDate } from '@/lib/payroll-rollover-preview';
import { readAdminRetailPromoLiveCheckpoint } from '@/lib/payroll-retail-promo-live-store';
import { readPayrollOneCControl } from '@/lib/payroll-one-c-refresh';
import type { DailyControlResponse } from './PayrollDailyOneCControl';
import { retailPromoAutomaticEnabled } from '@/lib/payroll-retail-promo-store';
import { retailPromoPeriod } from '@/lib/payroll-retail-promo-snapshot';
import { payrollFeatureState } from '@/lib/payroll-features';
import { localPayrollSettlementPeriods, payrollSettlementEntryStatus, readSavedAdminPayrollPayments } from '@/lib/payroll-settlement-archive-store';
import { payrollCalendarMonth } from '@/lib/payroll-settlement-archive';
import './payroll-settlement-preview.css';

export const dynamic = 'force-dynamic';

async function readEntryAccrual(period: string) {
  const request = new Request(`http://localhost/api/admin/payroll/daily-control?year=${period.slice(0, 4)}&month=${Number(period.slice(5)) - 1}`);
  const response = await readPayrollOneCControl(request);
  if (!response.ok) return undefined;
  const source = await response.json() as DailyControlResponse;
  return source.ok && source.period.periodKey === period ? source : undefined;
}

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
  const savedPromoRead = current === retailPromoPeriod && !scenario && retailPromoAutomaticEnabled()
    ? readAdminRetailPromoLiveCheckpoint().catch(() => null) : Promise.resolve(null);
  const savedAccrualRead = !scenario ? readEntryAccrual(current).catch(() => undefined) : Promise.resolve(undefined);
  const previous = payrollCalendarMonth(current).previous;
  const explicitEntry = Boolean(explicitPeriod || query?.tab === 'payments' || query?.tab === 'accruals');
  const automaticCloseEnabled = payrollAutomaticClosureEnabled();
  if (!layoutReview && !automaticCloseEnabled) {
    const savedPayments = await readSavedAdminPayrollPayments(explicitPeriod ?? current).catch(() => undefined);
    return <AdminPayrollPage initialPayments={savedPayments} initialAccrual={await savedAccrualRead} initialRetailPromo={(await savedPromoRead) ?? undefined} individualAttendanceNote={dianaAttendanceNote} initialPeriod={explicitPeriod} initialPaymentsTab={query?.tab==='payments'}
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
  const savedPayments = !scenario ? await readSavedAdminPayrollPayments(initialPeriod).catch(() => undefined) : undefined;
  return <AdminPayrollPage initialPayments={savedPayments} initialAccrual={await savedAccrualRead} initialRetailPromo={(await savedPromoRead) ?? undefined} layoutReview={layoutReview} automaticCloseEnabled={automaticCloseEnabled} rolloverScenario={scenario} closedPaymentPeriod={previousClosed ? previous : undefined} closedPaymentAutomatically={previousStatus === 'closed-automatically'} paymentReview={previousSettlementNeedsReview ? { period: paymentPeriod, status: previousStatus } : undefined} individualAttendanceNote={dianaAttendanceNote} initialPeriod={initialPeriod} initialPaymentsTab={initialPaymentsTab} entryPeriods={{ accruals: current, payments: previousClosed ? current : paymentPeriod }} liveWorkspace dayReviewEnabled={payrollDayReviewEnabled()} serverDraftsEnabled={payrollFeatureState().draftsEnabled} testEnvironment={testEnvironment} />;
}
