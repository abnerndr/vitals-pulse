import { prisma } from '../../lib/prisma.js';
import { nextRuns, ticksBetween } from '../schedule-summary.js';
import type { CollectQueue } from './queue.js';

export const RECONCILE_INTERVAL_MS = 300_000;
/** A tick this late (the live clock had its chance) is considered missed. */
export const MISSED_TICK_GRACE_MS = 120_000;
/** Log a warning when one site has more queued collections than this. */
export const HOST_BACKLOG_WARN = 20;

export interface ReconcileLogger {
  info(m: string): void;
  warn(m: string): void;
  error(m: string): void;
}

const message = (e: unknown) => (e instanceof Error ? e.message : String(e));

/** First tick strictly after `after` (never skips one that fell between `after` and the clock). */
function nextTickAfter(expression: string, timezone: string, after: Date): Date | null {
  const [upcoming] = nextRuns(expression, timezone, 1);
  if (!upcoming) return null;
  if (upcoming.getTime() <= after.getTime()) return upcoming;
  const [first] = ticksBetween(expression, timezone, new Date(after.getTime() + 1), upcoming);
  return first ?? upcoming;
}

/**
 * Self-healing pass (boot and every 5 minutes):
 * 1. enqueues every cron tick missed between an item's nextRunAt and now (deploy, Redis outage);
 * 2. prunes per-item pending entries whose job is gone or finished;
 * 3. turns QUEUED/RUNNING items with nothing left in the queue into ERROR;
 * 4. warns when one site accumulates a large backlog.
 * Deterministic job ids make it safe to run any number of times.
 */
export async function reconcile(deps: {
  queue: CollectQueue;
  now?: Date;
  logger: ReconcileLogger;
}): Promise<{ enqueuedTicks: number; prunedPending: number; clearedItems: number }> {
  const { queue, logger } = deps;
  const now = deps.now ?? new Date();
  const result = { enqueuedTicks: 0, prunedPending: 0, clearedItems: 0 };
  if (queue.redis.status !== 'ready') {
    logger.warn('reconcile: Redis indisponível, tentando de novo no próximo ciclo');
    return result;
  }

  // 1. Missed ticks: one job per tick, none skipped.
  const behind = await prisma.monitoredItem.findMany({
    where: { isActive: true, nextRunAt: { lt: new Date(now.getTime() - MISSED_TICK_GRACE_MS) } },
    select: { id: true, cronExpression: true, timezone: true, nextRunAt: true },
  });
  for (const item of behind) {
    try {
      const ticks = ticksBetween(item.cronExpression, item.timezone, item.nextRunAt!, now);
      for (const tick of ticks) {
        await queue.enqueueCron(item.id, tick);
        result.enqueuedTicks++;
      }
      // Only if nothing (a PATCH, the live clock) moved it meanwhile.
      await prisma.monitoredItem.updateMany({
        where: { id: item.id, nextRunAt: item.nextRunAt },
        data: { nextRunAt: nextTickAfter(item.cronExpression, item.timezone, now) },
      });
      if (ticks.length > 0) {
        logger.info(`reconcile: item ${item.id}: ${ticks.length} missed tick(s) enqueued`);
      }
    } catch (e) {
      logger.error(`reconcile: could not recover ticks of item ${item.id}: ${message(e)}`);
    }
  }

  // 2. Pending entries whose job is gone or already finished.
  const counts = new Map<string, number>();
  const prefix = `${queue.name}:pending:`;
  let cursor = '0';
  do {
    const [next, keys] = await queue.redis.scan(cursor, 'MATCH', `${prefix}*`, 'COUNT', 200);
    cursor = next;
    for (const key of keys) {
      const members = await queue.redis.zrange(key, 0, -1);
      let alive = 0;
      for (const id of members) {
        const state = await queue.queue.getJobState(id);
        if (state === 'unknown' || state === 'completed' || state === 'failed') {
          await queue.redis.zrem(key, id);
          result.prunedPending++;
        } else {
          alive++;
        }
      }
      counts.set(key.slice(prefix.length), alive);
    }
  } while (cursor !== '0');

  // 3. Status left QUEUED/RUNNING by a job that no longer exists.
  const stuck = await prisma.monitoredItem.findMany({
    where: { lastStatus: { in: ['QUEUED', 'RUNNING'] } },
    select: { id: true },
  });
  const orphans = stuck.filter((i) => (counts.get(i.id) ?? 0) === 0).map((i) => i.id);
  if (orphans.length > 0) {
    const { count } = await prisma.monitoredItem.updateMany({
      where: { id: { in: orphans }, lastStatus: { in: ['QUEUED', 'RUNNING'] } },
      data: { lastStatus: 'ERROR', lastRunAt: new Date() },
    });
    result.clearedItems = count;
    if (count > 0)
      logger.warn(`reconcile: ${count} item(s) sem coleta na fila marcados como ERROR`);
  }

  // 4. Backlog per site (1 collection per site at a time: a long queue means the cron is too tight).
  const busyIds = [...counts].filter(([, n]) => n > 0).map(([id]) => id);
  if (busyIds.length > 0) {
    const items = await prisma.monitoredItem.findMany({
      where: { id: { in: busyIds } },
      select: { id: true, url: true },
    });
    const perHost = new Map<string, number>();
    for (const item of items) {
      let host: string;
      try {
        host = new URL(item.url).host;
      } catch {
        continue;
      }
      perHost.set(host, (perHost.get(host) ?? 0) + (counts.get(item.id) ?? 0));
    }
    for (const [host, n] of perHost) {
      if (n > HOST_BACKLOG_WARN) {
        logger.warn(
          `reconcile: ${n} coletas na fila para ${host} (1 por vez por site); considere espaçar os crons`,
        );
      }
    }
  }

  return result;
}
