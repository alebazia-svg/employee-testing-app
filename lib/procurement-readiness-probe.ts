import 'server-only';

import { hasDueProcurementApproval } from './procurement-approval-commands';
import { withProcurementSourceSlot } from './procurement-source-slot';
import { readAdminPlans } from './procurement-admin-plans';
import { prisma } from './prisma';
import { refreshRequestContexts } from './procurement-request-context';
import { recordProcurementAvailability } from './procurement-source-incident';
import { readBuyerDisplay, writeBuyerDisplay } from './procurement-buyer-display-cache';
import { COMPLETE_PAYMENT_REFRESH_MS, refreshSharedPaymentDisplay } from './procurement-shared-payment-display';

export function fullPaymentRefreshDue(at: number | undefined, now: number) {
  return at === undefined || !Number.isFinite(at) || at > now + 60_000 || now - at >= COMPLETE_PAYMENT_REFRESH_MS;
}

/** The existing timer refreshes choices every cycle, with a separate budget
 * for complete payment reconciliation. The worker's lock covers both reads. */
export async function probeProcurementRequests() {
  const startedAt = new Date();
  try {
    const managers = await prisma.user.findMany({ where: { role: 'EMPLOYEE', portalArea: 'PROCUREMENT', isActive: true } });
    await refreshRequestContexts(managers);
    await withProcurementSourceSlot(async () => {
      if (await hasDueProcurementApproval()) return;
      const attemptScope = 'all-procurement-payment-refresh-attempt-v1';
      const lastAttempt = await readBuyerDisplay<{ attempt: true }>(attemptScope, 'payment-sources');
      if (!fullPaymentRefreshDue(lastAttempt?.startedAt, startedAt.getTime())) return;

      const plans = await readAdminPlans();
      const interrupt = new AbortController();
      let watching = true;
      // Let the already-started reads settle, then release the source slot.
      const watch = async () => {
        while (watching) {
          await new Promise(resolve => setTimeout(resolve, 350));
          if (watching && await hasDueProcurementApproval()) {
            interrupt.abort();
            return;
          }
        }
      };
      const watcher = watch().catch(() => { if (watching) interrupt.abort(); });
      try {
        await refreshSharedPaymentDisplay(plans, startedAt, AbortSignal.any([interrupt.signal, AbortSignal.timeout(65_000)]));
        await recordProcurementAvailability(true, startedAt);
      } catch (error) {
        if (interrupt.signal.aborted) return;
        throw error;
      } finally {
        watching = false;
        await watcher;
        if (!interrupt.signal.aborted) {
          // A real failed read consumes the interval. Yielding to an approval
          // does not postpone the background run for another 15 minutes.
          await writeBuyerDisplay(attemptScope, 'payment-sources', { attempt: true }, startedAt.getTime());
        }
      }
    });
  } catch (error) {
    await recordProcurementAvailability(false, startedAt, error);
    throw error;
  }
}
