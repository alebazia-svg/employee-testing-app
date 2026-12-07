import 'server-only';

import { prisma } from './prisma';

// The timer and the API run in different processes. Hold the slot for the
// complete source read, never the existing short financial write lock.
export async function withProcurementSourceSlot<T>(run: () => Promise<T>): Promise<T | null> {
  return prisma.$transaction(async tx => {
    const [row] = await tx.$queryRaw<{ acquired: boolean }[]>`SELECT pg_try_advisory_xact_lock(731062, 76) AS acquired`;
    return row?.acquired ? run() : null;
  }, { timeout: 180_000 });
}
