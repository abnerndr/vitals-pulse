import { randomUUID } from 'node:crypto';
import type { RunStrategy, TriggerType } from '@vitalspulse/shared';
import { Queue, type JobsOptions } from 'bullmq';
import type { Redis } from 'ioredis';
import type { StrategyProgress } from '../pagespeed/collector.js';
import { assertRedisReady } from './connection.js';
import { markQueued } from './item-status.js';
import { deleteIfEquals } from './locks.js';

export const COLLECT_QUEUE = 'pagespeed-collect';

/** One collection of one item (all its strategies). */
export interface CollectJobData {
  itemId: string;
  trigger: TriggerType;
  userId: string | null;
  /** Cron tick (ISO); null for manual runs. */
  scheduledFor: string | null;
  /** Saved samples and stored run ids per strategy, so a retry never repeats PSI calls. */
  progress?: Partial<Record<RunStrategy, StrategyProgress>>;
}

// BullMQ rejects ':' in custom job ids.
export const cronJobId = (itemId: string, scheduledFor: Date) =>
  `cron-${itemId}-${scheduledFor.getTime()}`;
/** ZSET of the item's queued job ids, scored by scheduledFor ms (manual = 0): only the head runs. */
export const pendingKey = (queueName: string, itemId: string) => `${queueName}:pending:${itemId}`;
/** Id of the manual job waiting for the item (dedupes repeated clicks). */
export const manualKey = (queueName: string, itemId: string) => `${queueName}:manual:${itemId}`;
/** Lock held by the job collecting a site (`hostname:port`): 1 collection per site at a time. */
export const hostLockKey = (queueName: string, host: string) => `${queueName}:host:${host}`;
/** Jobs waiting for a site, in turn order (manual first, then oldest tick): see `takeHostTurn`. */
export const hostLineKey = (queueName: string, host: string) => `${queueName}:line:${host}`;
export const pendingScore = (data: CollectJobData) =>
  data.scheduledFor ? Date.parse(data.scheduledFor) : 0;

const MANUAL_PRIORITY = 1;
const CRON_PRIORITY = 10;
const MANUAL_KEY_TTL_S = 86_400;

export const DEFAULT_JOB_OPTIONS: JobsOptions = {
  attempts: 3,
  backoff: { type: 'exponential', delay: 60_000 },
  removeOnComplete: { age: 604_800, count: 1000 },
  removeOnFail: { age: 2_592_000 },
};

export interface CollectQueue {
  readonly name: string;
  readonly queue: Queue<CollectJobData>;
  readonly redis: Redis;
  /** One job per cron tick (truncated to the minute); the same tick is never queued twice. */
  enqueueCron(itemId: string, scheduledFor: Date): Promise<void>;
  /** `created: false` when a manual job of the item is already waiting. */
  enqueueManual(itemId: string, userId: string): Promise<{ created: boolean }>;
  /** Jobs per item in the queue (waiting, delayed or running). */
  pendingCounts(itemIds: string[]): Promise<Map<string, number>>;
  ping(timeoutMs?: number): Promise<boolean>;
  close(): Promise<void>;
}

const truncateToMinute = (d: Date) => new Date(Math.floor(d.getTime() / 60_000) * 60_000);

export function createCollectQueue(opts: {
  redis: Redis;
  name?: string;
  /** Overrides DEFAULT_JOB_OPTIONS (tests: fast backoff, fewer attempts). */
  jobOptions?: Partial<JobsOptions>;
}): CollectQueue {
  const { redis } = opts;
  const name = opts.name ?? COLLECT_QUEUE;
  const queue = new Queue<CollectJobData>(name, { connection: redis });
  queue.on('error', () => undefined); // connection errors surface on the calls themselves
  redis.on('error', () => undefined); // ioredis would otherwise log every reconnect attempt
  const jobOptions: JobsOptions = { ...DEFAULT_JOB_OPTIONS, ...opts.jobOptions };

  async function track(itemId: string, jobId: string, score: number): Promise<void> {
    await redis.zadd(pendingKey(name, itemId), 'NX', score, jobId);
    await markQueued(itemId);
  }

  return {
    name,
    queue,
    redis,

    async enqueueCron(itemId, scheduledFor) {
      assertRedisReady(redis);
      const tick = truncateToMinute(scheduledFor);
      const jobId = cronJobId(itemId, tick);
      const data: CollectJobData = {
        itemId,
        trigger: 'CRON',
        userId: null,
        scheduledFor: tick.toISOString(),
      };
      await queue.add('collect', data, { ...jobOptions, jobId, priority: CRON_PRIORITY });
      // Same tick already collected (job kept for a while after finishing): nothing to wait for.
      const state = await queue.getJobState(jobId);
      if (state === 'completed' || state === 'failed') return;
      await track(itemId, jobId, tick.getTime());
    },

    async enqueueManual(itemId, userId) {
      assertRedisReady(redis);
      const jobId = `manual-${itemId}-${randomUUID()}`;
      const key = manualKey(name, itemId);
      const set = await redis.set(key, jobId, 'EX', MANUAL_KEY_TTL_S, 'NX');
      if (set === null) return { created: false };
      try {
        await queue.add(
          'collect',
          { itemId, trigger: 'MANUAL', userId, scheduledFor: null },
          { ...jobOptions, jobId, priority: MANUAL_PRIORITY },
        );
      } catch (e) {
        await deleteIfEquals(redis, key, jobId).catch(() => undefined);
        throw e;
      }
      await track(itemId, jobId, 0);
      return { created: true };
    },

    async pendingCounts(itemIds) {
      const counts = new Map<string, number>();
      if (itemIds.length === 0) return counts;
      assertRedisReady(redis);
      const pipeline = redis.pipeline();
      for (const id of itemIds) pipeline.zcard(pendingKey(name, id));
      const results = (await pipeline.exec()) ?? [];
      itemIds.forEach((id, i) => {
        const [err, value] = results[i] ?? [null, 0];
        counts.set(id, err ? 0 : Number(value ?? 0));
      });
      return counts;
    },

    async ping(timeoutMs = 1000) {
      if (redis.status !== 'ready') return false;
      let timer: NodeJS.Timeout | undefined;
      const timeout = new Promise<boolean>((resolve) => {
        timer = setTimeout(() => resolve(false), timeoutMs);
      });
      try {
        return await Promise.race([
          redis.ping().then(
            (r) => r === 'PONG',
            () => false,
          ),
          timeout,
        ]);
      } finally {
        clearTimeout(timer);
      }
    },

    async close() {
      await queue.close().catch(() => undefined);
      redis.disconnect();
    },
  };
}
