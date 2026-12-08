import { Prisma } from '../../generated/prisma/client.js';
import { prisma } from '../../lib/prisma.js';

/** QUEUED when something enters the queue, unless a collection of the item is running now. */
export async function markQueued(itemId: string): Promise<void> {
  await prisma.monitoredItem.updateMany({
    where: { id: itemId, OR: [{ lastStatus: null }, { lastStatus: { not: 'RUNNING' } }] },
    data: { lastStatus: 'QUEUED' },
  });
}

/** SUCCESS if the latest run of every strategy succeeded, ERROR if any failed, null if none. */
async function statusFromLatestRuns(itemId: string): Promise<'SUCCESS' | 'ERROR' | null> {
  const rows = await prisma.$queryRaw<{ status: string }[]>(Prisma.sql`
    SELECT DISTINCT ON (strategy) status::text AS status
    FROM pagespeed_runs
    WHERE "itemId" = ${itemId}
    ORDER BY strategy, "executedAt" DESC`);
  if (rows.length === 0) return null;
  return rows.every((r) => r.status === 'SUCCESS') ? 'SUCCESS' : 'ERROR';
}

/**
 * Item status after a job ends or is dropped: QUEUED while other collections of the item wait,
 * else `result` (null = derived from the latest runs). Never throws for a deleted item.
 */
export async function settleItemStatus(
  itemId: string,
  opts: { pending: number; result: 'SUCCESS' | 'ERROR' | null; touchLastRunAt: boolean },
): Promise<void> {
  const lastStatus =
    opts.pending > 0 ? ('QUEUED' as const) : (opts.result ?? (await statusFromLatestRuns(itemId)));
  await prisma.monitoredItem.updateMany({
    where: { id: itemId },
    data: { lastStatus, ...(opts.touchLastRunAt ? { lastRunAt: new Date() } : {}) },
  });
}
