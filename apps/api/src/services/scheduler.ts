import cron, { type ScheduledTask } from 'node-cron';
import { prisma } from '../lib/prisma.js';
import { nextRuns } from './schedule-summary.js';

export interface SchedulableItem {
  id: string;
  cronExpression: string;
  timezone: string;
  isActive: boolean;
}

export interface SchedulerDeps {
  /** Queues the collection of one tick (the queue dedupes the same tick). */
  enqueue: (itemId: string, scheduledFor: Date) => Promise<void>;
  logger?: { info: (msg: string) => void; error: (msg: string) => void };
}

/**
 * In-process cron registry: one node-cron job per active monitored item. node-cron is only the
 * clock: each tick enqueues a collection; the queue worker runs it.
 */
export interface CronScheduler {
  /** Loads every active item and schedules it (a past nextRunAt is kept for reconciliation). */
  start(): Promise<void>;
  /** (Re)schedules an active item, or removes its job when inactive. */
  upsert(item: SchedulableItem): void;
  remove(itemId: string): void;
  stopAll(): void;
  has(itemId: string): boolean;
  /** Registered job (exposed for tests: `execute()` fires the job body once). */
  getJob(itemId: string): ScheduledTask | undefined;
  readonly size: number;
}

export function createScheduler(deps: SchedulerDeps): CronScheduler {
  const logger = deps.logger ?? console;
  const jobs = new Map<string, ScheduledTask>();

  function remove(itemId: string): void {
    const job = jobs.get(itemId);
    if (!job) return;
    jobs.delete(itemId);
    void Promise.resolve(job.destroy()).catch(() => undefined);
  }

  /**
   * Moves nextRunAt to the next tick. After a fired tick, a nextRunAt behind it marks earlier ticks
   * that were never queued (Redis outage): it stays for the reconciliation, which enqueues them.
   */
  async function refreshNextRunAt(item: SchedulableItem, firedTick?: Date): Promise<void> {
    const [next] = nextRuns(item.cronExpression, item.timezone, 1);
    await prisma.monitoredItem.updateMany({
      where: {
        id: item.id,
        ...(firedTick ? { OR: [{ nextRunAt: null }, { nextRunAt: { gte: firedTick } }] } : {}),
      },
      data: { nextRunAt: next ?? null },
    });
  }

  async function fire(
    item: SchedulableItem,
    date: Date,
    job: () => ScheduledTask | undefined,
  ): Promise<void> {
    // A PATCH may have replaced this job while it was running: only the current job may touch state.
    const isCurrent = () => jobs.get(item.id) === job();
    const tick = new Date(Math.floor(date.getTime() / 60_000) * 60_000);
    try {
      await deps.enqueue(item.id, tick);
    } catch (err) {
      // nextRunAt stays in the past: the reconciliation enqueues this tick once the queue is back.
      logger.error(
        `cron: could not enqueue item ${item.id} (tick ${tick.toISOString()}): ${err instanceof Error ? err.message : String(err)}`,
      );
      return;
    }
    try {
      if (isCurrent()) await refreshNextRunAt(item, tick);
    } catch (err) {
      logger.error(
        `cron: nextRunAt update failed for item ${item.id}: ${err instanceof Error ? err.message : String(err)}`,
      );
    }
  }

  function upsert(item: SchedulableItem): void {
    remove(item.id);
    if (!item.isActive) return;
    const snapshot = { ...item };
    const job: ScheduledTask = cron.schedule(
      snapshot.cronExpression,
      (ctx) => fire(snapshot, ctx.date, () => job),
      {
        timezone: snapshot.timezone,
        name: `item:${snapshot.id}`,
      },
    );
    jobs.set(snapshot.id, job);
  }

  return {
    async start() {
      const items = await prisma.monitoredItem.findMany({
        where: { isActive: true },
        select: {
          id: true,
          cronExpression: true,
          timezone: true,
          isActive: true,
          nextRunAt: true,
        },
      });
      const now = Date.now();
      for (const { nextRunAt, ...item } of items) {
        try {
          upsert(item);
          // A past nextRunAt marks ticks missed while the process was down: keep it for reconcile.
          if (!nextRunAt || nextRunAt.getTime() >= now) await refreshNextRunAt(item);
        } catch (err) {
          logger.error(
            `cron: could not schedule item ${item.id}: ${err instanceof Error ? err.message : String(err)}`,
          );
        }
      }
      logger.info(`cron: ${jobs.size} job(s) scheduled`);
    },
    upsert,
    remove,
    stopAll() {
      for (const id of [...jobs.keys()]) remove(id);
    },
    has: (id) => jobs.has(id),
    getJob: (id) => jobs.get(id),
    get size() {
      return jobs.size;
    },
  };
}
