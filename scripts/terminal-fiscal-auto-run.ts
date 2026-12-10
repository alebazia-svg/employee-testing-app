import { prisma } from '../lib/prisma';
import { terminalFiscalIsRegularTick, terminalFiscalPendingPeriods, parseTerminalFiscalAutoRunCli, terminalFiscalAutomaticPeriods, terminalFiscalPeriodTracksSourceHealth, terminalFiscalShouldEvaluateDayClosure, terminalFiscalShouldRunUnresolvedSweep, terminalFiscalUnresolvedPeriods } from '../lib/terminal-fiscal-auto-run';
import { runTerminalFiscalHistoricalDryRun } from '../lib/terminal-fiscal-runner';
import { syncTerminalFiscalEmployeeReviews } from '../lib/terminal-fiscal-employee-review';
import { loadDailyFiscalReport } from '../lib/terminal-fiscal-daily-report-loader';
import { resolveTerminalFiscalReviewsForDay, terminalFiscalDayClosureDecision } from '../lib/terminal-fiscal-day-closure';
import { settledGroupAmounts } from '../lib/terminal-fiscal-cross-day';
import { technicalHash } from '../lib/terminal-fiscal-sources';
import { getMoscowDateKey } from '../lib/workday';

async function main() {
  const options = parseTerminalFiscalAutoRunCli(process.argv.slice(2));
  const now = new Date();
  const pendingTick=process.argv.includes('--pending-rechecks')&&options.mode==='current'&&options.persist&&!terminalFiscalIsRegularTick(now);
  const pending=pendingTick ? await prisma.terminalFiscalEmployeeReview.findMany({where:{status:'open',bankOperationAt:{gte:new Date(+now-7*86400000)}},select:{bankOperationAt:true}}) : [];
  const periods = pendingTick ? terminalFiscalPendingPeriods(pending.map(r=>r.bankOperationAt),now) : terminalFiscalAutomaticPeriods(options.mode, now);
  if (!pendingTick && options.mode === 'current' && options.persist && terminalFiscalShouldRunUnresolvedSweep(now)) {
    const unresolved = await prisma.terminalFiscalEmployeeReview.findMany({
      where: { status: { in: ['admin_review', 'open'] } },
      select: { bankOperationAt: true },
    });
    periods.push(...terminalFiscalUnresolvedPeriods(unresolved.map((item) => item.bankOperationAt)));
  }
  if (periods.length === 0) {
    process.stdout.write(`${JSON.stringify({ ok: true, skipped: true, reason: 'PERIOD_NOT_READY' })}\n`);
    return;
  }
  const results = [];
  const dayClosures = [];
  for (const period of periods) {
    const reviewContexts: NonNullable<Awaited<ReturnType<typeof runTerminalFiscalHistoricalDryRun>>['employeeReviewContext']>[] = [];
    const mappings = await prisma.terminalFiscalMapping.findMany({
      where: {
        isActive: true,
        effectiveFrom: { lt: period.periodTo },
        OR: [{ effectiveTo: null }, { effectiveTo: { gt: period.periodFrom } }],
      },
      select: { id: true }, orderBy: { id: 'asc' },
    });
    for (const mapping of mappings) {
      const result = await runTerminalFiscalHistoricalDryRun({
        mappingId: mapping.id, periodFrom: period.periodFrom, periodTo: period.periodTo,
        persist: options.persist,
        syncSourceHealth: options.persist
          && options.mode === 'current'
          && terminalFiscalPeriodTracksSourceHealth(period, now),
        syncWorkdayControl: options.persist && process.env.TERMINAL_FISCAL_WORKDAY_CONTROL_ENABLED === 'true',
        deferEmployeeReviewSync: options.persist && process.env.TERMINAL_FISCAL_WORKDAY_CONTROL_ENABLED === 'true',
      });
      if (result.acquired && result.employeeReviewContext) reviewContexts.push(result.employeeReviewContext);
      results.push({
        periodFrom: period.periodFrom.toISOString(), periodTo: period.periodTo.toISOString(),
        acquired: result.acquired, persisted: result.acquired ? result.persisted : false,
        statuses: result.acquired ? result.summary.statuses : undefined,
      });
    }
    // Employee-facing conclusions are safe only after every active mapping for
    // the period participated in the same cycle. A partial cycle may miss the
    // check made through the other KKM/terminal and must not accuse anyone.
    if (reviewContexts.length === mappings.length && reviewContexts.length > 0) {
      const checks = [...new Map(reviewContexts.flatMap((context) => context.oneCChecks).map((check) => [check.sourceRef, check])).values()];
      const globalCoverage = {
        records: reviewContexts.flatMap((context) => context.output.records),
        mappings: reviewContexts.map((context) => context.mapping),
        oneCChecks: checks,
      };
      for (const context of reviewContexts) {
        await syncTerminalFiscalEmployeeReviews(prisma, {
          output: context.output,
          mapping: context.mapping,
          oneCChecks: context.oneCChecks,
          fiscalEvidenceChecks: reviewContexts.flatMap(item => item.fiscalEvidenceChecks),
          ofdReceipts: reviewContexts.every(item => item.ofdReceipts !== undefined) ? reviewContexts.flatMap(item => item.ofdReceipts ?? []) : undefined,
          mode: context.mode,
          globalCoverage,
        });
      }
    }
    if (!pendingTick && options.persist && terminalFiscalShouldEvaluateDayClosure(options.mode, period, now)) {
      const day = getMoscowDateKey(period.periodFrom);
      const checkedAt = new Date();
      const report = await loadDailyFiscalReport(day);
      const decision = terminalFiscalDayClosureDecision({
        configurationComplete: report.configurationComplete,
        nativeFiscalComplete: report.nativeFiscalComplete,
        nativeFiscalKopecks: report.nativeFiscalKopecks,
        ofdComplete: report.complete.ofd,
        ofdKopecks: report.total.ofdKopecks,
        settlement: report.settlement,
      });
      const resolution = decision.close
        ? await resolveTerminalFiscalReviewsForDay(prisma, {
          from: period.periodFrom,
          to: period.periodTo,
          resolvedAt: now,
        })
        : { resolved: 0, notificationsCancelled: 0 };
      const coverage = { resolved: 0, notificationsCancelled: 0 };
      for (const group of report.transactions.filter(row => row.status === 'covered' && row.settledAmountCoverage)) {
        const outcome = await resolveTerminalFiscalReviewsForDay(prisma, {
          from: period.periodFrom,
          to: period.periodTo,
          resolvedAt: new Date(),
          coverage: {
            matchingHashes: group.bank.map(bank => technicalHash(`terminal-fiscal:${bank.key}`)),
            terminalKey: group.bank[0].key.split('|', 1)[0],
            amountsKopecks: [...new Set([...settledGroupAmounts(group)].map(Math.abs))],
            checkedAt,
          },
        });
        coverage.resolved += outcome.resolved;
        coverage.notificationsCancelled += outcome.notificationsCancelled;
      }
      dayClosures.push({
        day, ...decision,
        resolved: resolution.resolved + coverage.resolved,
        notificationsCancelled: resolution.notificationsCancelled + coverage.notificationsCancelled,
      });
    }
  }
  process.stdout.write(`${JSON.stringify({
    ok: true,
    mode: options.mode,
    persisted: options.persist,
    periodCount: periods.length,
    results,
    dayClosures,
  })}\n`);
}

main().catch((error) => {
  const message = error instanceof Error && /^[A-Z0-9_]{1,100}$/.test(error.message)
    ? error.message
    : 'TERMINAL_FISCAL_AUTO_RUN_FAILED';
  process.stderr.write(`${message}\n`);
  process.exitCode = 1;
}).finally(() => prisma.$disconnect());
