import type { TriggerType } from '@vitalspulse/shared';
import cron, { type ScheduledTask } from 'node-cron';
import { HttpError } from '../lib/http-error.js';
import { prisma } from '../lib/prisma.js';
import { nextRuns } from './schedule-summary.js';

export interface SchedulableItem {
  id: string;
  cronExpression: string;
  timezone: string;
  isActive: boolean;
}

export interface SchedulerDeps {
  runItem: (itemId: string, opts: { trigger: TriggerType }) => Promise<unknown>;
  logger?: { info: (msg: string) => void; error: (msg: string) => void };
}

/** In-process cron registry: one node-cron job per active monitored item. */
export interface CronScheduler {
  /** Loads every active item from the database and schedules it. */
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

  async function refreshNextRunAt(item: SchedulableItem): Promise<void> {
    const [next] = nextRuns(item.cronExpression, item.timezone, 1);
    await prisma.monitoredItem.updateMany({
      where: { id: item.id },
      data: { nextRunAt: next ?? null },
    });
  }

  async function fire(item: SchedulableItem, job: () => ScheduledTask | undefined): Promise<void> {
    // A PATCH may have replaced this job while it was running: only the current job may touch state.
    const isCurrent = () => jobs.get(item.id) === job();
    try {
      await deps.runItem(item.id, { trigger: 'CRON' });
    } catch (err) {
      if (err instanceof HttpError && err.statusCode === 409) {
        logger.info(`cron: item ${item.id} already running, skipping this tick`);
      } else if (err instanceof HttpError && err.statusCode === 404) {
        logger.info(`cron: item ${item.id} no longer exists, removing its job`);
        if (isCurrent()) remove(item.id);
        return;
      } else {
        logger.error(
          `cron: run failed for item ${item.id}: ${err instanceof Error ? err.message : String(err)}`,
        );
      }
    }
    try {
      if (isCurrent()) await refreshNextRunAt(item);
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
      () => fire(snapshot, () => job),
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
        select: { id: true, cronExpression: true, timezone: true, isActive: true },
      });
      for (const item of items) {
        try {
          upsert(item);
          await refreshNextRunAt(item);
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

/** In-memory run locks are lost on restart: items left RUNNING by a previous process become ERROR. */
export async function sweepStaleRunning(): Promise<number> {
  const { count } = await prisma.monitoredItem.updateMany({
    where: { lastStatus: 'RUNNING' },
    // lastRunAt moves too, so open pages (which wait for it to change) see the run as finished.
    data: { lastStatus: 'ERROR', lastRunAt: new Date() },
  });
  return count;
}
