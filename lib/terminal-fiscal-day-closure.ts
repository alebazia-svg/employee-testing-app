import 'server-only';

import type { PrismaClient } from '@prisma/client';
import { FISCAL_AMOUNT_COVERAGE_REVIEW_REASONS } from './terminal-fiscal-coverage-policy';
import { TERMINAL_FISCAL_LATE_MATCH_WINDOW_MS } from './terminal-fiscal-matching';
import type { FiscalSettlement } from './terminal-fiscal-settlement';

export const TERMINAL_FISCAL_DAY_SETTLEMENT_RESOLVED = 'DAY_SETTLEMENT_RECONCILED';
export const TERMINAL_FISCAL_OWNER_DAY_TOTAL_RESOLVED = 'OWNER_REVIEWED_DAY_TOTAL_RECONCILED';
export const TERMINAL_FISCAL_OWNER_ARCHIVED_UNRESOLVED = 'OWNER_ARCHIVED_UNRESOLVED';

export const TERMINAL_FISCAL_SETTLED_AMOUNT_COVERED = 'SETTLED_AMOUNT_COVERED';

const terminalFiscalPriorOpenReview = {
  OR: [
    { status: { in: ['open', 'admin_review', 'shadow_candidate'] } },
    { status: 'resolved', reasonCode: TERMINAL_FISCAL_OWNER_ARCHIVED_UNRESOLVED },
  ],
};

const FINAL_RESOLUTION_REASONS = new Set([
  TERMINAL_FISCAL_DAY_SETTLEMENT_RESOLVED,
  TERMINAL_FISCAL_SETTLED_AMOUNT_COVERED,
  TERMINAL_FISCAL_OWNER_DAY_TOTAL_RESOLVED,
  TERMINAL_FISCAL_OWNER_ARCHIVED_UNRESOLVED,
]);

export function terminalFiscalReviewHasFinalResolution(input: { status: string; reasonCode: string }) {
  return input.status === 'resolved' && FINAL_RESOLUTION_REASONS.has(input.reasonCode);
}

export type TerminalFiscalDayClosureInput = {
  configurationComplete: boolean;
  nativeFiscalComplete: boolean;
  nativeFiscalKopecks: number;
  ofdComplete: boolean;
  ofdKopecks: number;
  settlement: FiscalSettlement;
};

export function terminalFiscalDayClosureDecision(input: TerminalFiscalDayClosureInput) {
  if (!input.configurationComplete) return { close: false as const, reason: 'CONFIGURATION_INCOMPLETE' };
  if (!input.nativeFiscalComplete) return { close: false as const, reason: 'ONE_C_INCOMPLETE' };
  if (!input.ofdComplete) return { close: false as const, reason: 'OFD_INCOMPLETE' };
  if (input.nativeFiscalKopecks !== input.ofdKopecks) return { close: false as const, reason: 'ONE_C_OFD_DIFFERENCE' };
  if (!input.settlement.complete || input.settlement.status !== 'amount_equal') {
    return { close: false as const, reason: 'SETTLEMENT_NOT_CONFIRMED' };
  }
  if (input.settlement.fiscalKopecks !== input.nativeFiscalKopecks
    || input.settlement.differenceKopecks !== 0
    || input.settlement.settlementKopecks !== input.nativeFiscalKopecks) {
    return { close: false as const, reason: 'SETTLEMENT_AMOUNT_DIFFERENCE' };
  }
  return { close: true as const, reason: TERMINAL_FISCAL_DAY_SETTLEMENT_RESOLVED };
}

export function canUseSettledAmountCoverage(input: {
  closedDay: boolean;
  configurationComplete: boolean;
  sourcesComplete: boolean;
  fiscalReceiptsComplete: boolean;
  terminalKopecks: number;
  ofdKopecks: number;
  settlement: FiscalSettlement;
}) {
  const { settlement } = input;
  return input.closedDay && input.configurationComplete && input.sourcesComplete
    && input.fiscalReceiptsComplete
    && settlement.complete && settlement.status === 'amount_equal' && settlement.differenceKopecks === 0
    && input.terminalKopecks === input.ofdKopecks
    && input.ofdKopecks === settlement.fiscalKopecks
    && input.terminalKopecks === settlement.settlementKopecks;
}

export async function resolveTerminalFiscalReviewsForDay(
  db: PrismaClient,
  input: {
    from: Date; to: Date; resolvedAt: Date;
    coverage?: { matchingHashes: string[]; terminalKey: string; amountsKopecks: number[]; checkedAt: Date };
  },
) {
  const { coverage } = input;
  if (coverage && (!coverage.matchingHashes.length || !coverage.terminalKey || !coverage.amountsKopecks.length)) return { resolved: 0, notificationsCancelled: 0 };
  const reasonCode = coverage ? TERMINAL_FISCAL_SETTLED_AMOUNT_COVERED : TERMINAL_FISCAL_DAY_SETTLEMENT_RESOLVED;
  return db.$transaction(async (tx) => {
    if (coverage && await tx.terminalFiscalEmployeeReview.findFirst({
      where: {
        bankOperationAt: { gte: new Date(+input.from - TERMINAL_FISCAL_LATE_MATCH_WINDOW_MS), lt: input.from },
        amountKopecks: { in: coverage.amountsKopecks },
        AND: [terminalFiscalPriorOpenReview, { OR: [
          { mapping: { terminalKey: coverage.terminalKey } }, { mappingId: null },
        ] }],
      },
      select: { id: true },
    })) return { resolved: 0, notificationsCancelled: 0 };
    const reviews = await tx.terminalFiscalEmployeeReview.findMany({
      where: {
        bankOperationAt: { gte: input.from, lt: input.to },
        status: { in: ['open', 'admin_review', 'shadow_candidate'] },
        ...(coverage ? {
          matchingHash: { in: coverage.matchingHashes },
          lastCheckedAt: { lte: coverage.checkedAt },
          reasonCode: { in: FISCAL_AMOUNT_COVERAGE_REVIEW_REASONS },
        } : {
          OR: [
            { reasonCode: { in: ['ONE_C_CANDIDATE_PENDING', 'ONE_C_CANDIDATE_NOT_FOUND'] } },
            { reasonCode: { startsWith: 'SOURCE_' } },
          ],
        }),
      },
      select: { id: true },
    });
    const ids = reviews.map((review) => review.id);
    if (!ids.length) return { resolved: 0, notificationsCancelled: 0 };
    const resolved = await tx.terminalFiscalEmployeeReview.updateMany({
      where: { id: { in: ids }, status: { in: ['open', 'admin_review', 'shadow_candidate'] },
        ...(coverage ? {
          reasonCode: { in: FISCAL_AMOUNT_COVERAGE_REVIEW_REASONS },
          lastCheckedAt: { lte: coverage.checkedAt },
        } : {}),
      },
      data: {
        status: 'resolved',
        reasonCode,
        resolvedAt: input.resolvedAt,
        lastCheckedAt: input.resolvedAt,
      },
    });
    const cancelled = await tx.workdayNotification.updateMany({
      where: { reviewId: { in: ids }, status: 'pending', ...(coverage ? {
        review: { status: 'resolved', reasonCode, resolvedAt: input.resolvedAt },
      } : {}) },
      data: { status: 'cancelled', pushStatus: 'cancelled', nextPushAttemptAt: null },
    });
    return { resolved: resolved.count, notificationsCancelled: cancelled.count };
  });
}
