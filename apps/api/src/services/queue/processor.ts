import type { RunStrategy } from '@vitalspulse/shared';
import { DelayedError, type Job, type Queue } from 'bullmq';
import type { Redis } from 'ioredis';
import { HttpError } from '../../lib/http-error.js';
import { prisma } from '../../lib/prisma.js';
import { assertPublicHttpUrl, type LookupFn } from '../../lib/ssrf.js';
import { emptyProgress, type Collector, type StrategyProgress } from '../pagespeed/collector.js';
import {
  logPsiAttempt,
  precheckMessage,
  saveErrorRun,
  saveSuccessRun,
  type RunContext,
} from '../pagespeed/persist.js';
import { settleItemStatus } from './item-status.js';
import { deleteIfEquals, extendLock, hostLineScore, releaseLock, takeHostTurn } from './locks.js';
import {
  hostLineKey,
  hostLockKey,
  manualKey,
  pendingKey,
  pendingScore,
  type CollectJobData,
} from './queue.js';

export interface ProcessorLogger {
  info(m: string): void;
  warn(m: string): void;
  error(m: string): void;
}

export interface ProcessorDeps {
  redis: Redis;
  /** The collect queue (job states of the site line, hand-off of the site on release). */
  queue: Queue<CollectJobData>;
  queueName: string;
  collector: Collector;
  lookup?: LookupFn;
  /** Host lock TTL (default 5 min), renewed every ttl/3 while the job runs. */
  hostLockTtlMs?: number;
  /** Delay before a job blocked by ordering or by the host lock tries again (default 15–30 s). */
  lockRetryDelayMs?: () => number;
  logger: ProcessorLogger;
}

/** A transient PSI failure: thrown so BullMQ retries the job later (with backoff). */
export class TransientCollectError extends Error {
  override name = 'TransientCollectError';
}

const GENERIC_PSI_ERROR = 'Falha ao consultar o Google PageSpeed';

const strategiesOf = (strategy: 'MOBILE' | 'DESKTOP' | 'BOTH'): RunStrategy[] =>
  strategy === 'BOTH' ? ['MOBILE', 'DESKTOP'] : [strategy];

/**
 * Processes one collection: waits its turn among the item's jobs (oldest scheduledFor first) and
 * for the site (1 collection per host), then collects every strategy not stored yet, saving
 * progress after each PSI sample so a retry or restart never repeats calls.
 */
export function createCollectProcessor(deps: ProcessorDeps) {
  const { redis, queueName, logger } = deps;
  const ttl = deps.hostLockTtlMs ?? 300_000;
  const retryDelay = deps.lockRetryDelayMs ?? (() => 15_000 + Math.floor(Math.random() * 15_000));

  /** Back to the queue later without consuming an attempt. */
  async function postpone(job: Job<CollectJobData>, token: string | undefined): Promise<never> {
    await job.moveToDelayed(Date.now() + retryDelay(), token);
    throw new DelayedError();
  }

  /** Runs a delayed job now (no-op for a job in any other state). */
  async function wake(jobId: string): Promise<void> {
    const next = await deps.queue.getJob(jobId);
    await next?.promote().catch(() => undefined);
  }

  /**
   * Waits in the site line and takes the host lock when first ('taken'), or reports 'first' (site
   * busy, its holder hands it over on release) or 'behind'. A head whose job already left the queue
   * is dropped; a sleeping head is woken when the site is free (its holder died).
   */
  async function takeTurn(
    job: Job<CollectJobData>,
    lockKey: string,
    lineKey: string,
  ): Promise<'taken' | 'first' | 'behind'> {
    const score = hostLineScore(job.data, job.timestamp);
    for (let attempt = 0; attempt < 3; attempt++) {
      const res = await takeHostTurn(redis, lockKey, lineKey, job.id!, ttl, score);
      if (res === true) return 'taken';
      if (res === false) return 'first';
      const state = await deps.queue.getJobState(res);
      if (state === 'completed' || state === 'failed' || state === 'unknown') {
        await redis.zrem(lineKey, res);
        continue;
      }
      if (state === 'delayed' && (await redis.exists(lockKey)) === 0) await wake(res);
      return 'behind';
    }
    return 'behind';
  }

  return async function processCollect(job: Job<CollectJobData>, token?: string): Promise<void> {
    const data = job.data;
    const jobId = job.id!;
    const zkey = pendingKey(queueName, data.itemId);
    const pending = () => redis.zcard(zkey);

    const item = await prisma.monitoredItem.findUnique({ where: { id: data.itemId } });
    if (!item) {
      await redis.zrem(zkey, jobId);
      await deleteIfEquals(redis, manualKey(queueName, data.itemId), jobId);
      return;
    }
    if (data.trigger === 'CRON' && !item.isActive) {
      await redis.zrem(zkey, jobId);
      await settleItemStatus(item.id, {
        pending: await pending(),
        result: null,
        touchLastRunAt: false,
      });
      return;
    }

    const host = new URL(item.url).host;
    const lineKey = hostLineKey(queueName, host);

    // Per item: only the oldest queued collection (head of the set) runs.
    await redis.zadd(zkey, 'NX', pendingScore(data), jobId);
    const [head] = await redis.zrange(zkey, 0, 0);
    if (head !== jobId) {
      // Not this item's turn: never hold a place in the site line meanwhile.
      await redis.zrem(lineKey, jobId);
      return postpone(job, token);
    }

    // Per site: one collection at a time (concurrent load skews the score), in line order.
    const lockKey = hostLockKey(queueName, host);
    const turn = await takeTurn(job, lockKey, lineKey);
    if (turn !== 'taken') {
      await job.moveToDelayed(Date.now() + retryDelay(), token);
      // First in line, but the holder may have released the site (and failed to wake us) while we
      // were still active: wake ourselves instead of sleeping through a free site.
      if (turn === 'first' && (await redis.exists(lockKey)) === 0) await wake(jobId);
      throw new DelayedError();
    }

    const renew = setInterval(
      () => {
        extendLock(redis, lockKey, jobId, ttl).then(
          (ok) => {
            if (!ok) logger.warn(`host lock lost (${lockKey}, job ${jobId})`);
          },
          (e: unknown) => logger.warn(`host lock renewal failed (${lockKey}): ${String(e)}`),
        );
      },
      Math.max(1000, Math.floor(ttl / 3)),
    );
    renew.unref();

    try {
      if (data.trigger === 'MANUAL')
        await deleteIfEquals(redis, manualKey(queueName, item.id), jobId);

      const progress: Partial<Record<RunStrategy, StrategyProgress>> = { ...(data.progress ?? {}) };
      const saveProgress = () => job.updateData({ ...data, progress });
      const strategies = strategiesOf(item.strategy);
      const context = (strategy: RunStrategy, requestedUrl: string): RunContext => ({
        itemId: item.id,
        projectId: item.projectId,
        strategy,
        trigger: data.trigger,
        userId: data.userId,
        scheduledFor: data.scheduledFor ? new Date(data.scheduledFor) : null,
        executedAt: new Date(),
        startedAtMs: Date.now(),
        requestedUrl,
      });

      let safeUrl: string;
      try {
        safeUrl = (await assertPublicHttpUrl(item.url, { lookup: deps.lookup })).href;
      } catch (e) {
        if (!(e instanceof HttpError) || e.statusCode !== 400) throw e;
        // Leaves a trace (one ERROR run per strategy) instead of silently doing nothing. No quota used.
        for (const strategy of strategies) {
          if (progress[strategy]?.runId) continue;
          const run = await saveErrorRun(context(strategy, item.url), precheckMessage(e));
          progress[strategy] = { ...emptyProgress(), runId: run.id };
          await saveProgress();
        }
        await redis.zrem(zkey, jobId);
        await settleItemStatus(item.id, {
          pending: await pending(),
          result: 'ERROR',
          touchLastRunAt: true,
        });
        return;
      }

      await prisma.monitoredItem.updateMany({
        where: { id: item.id },
        data: { lastStatus: 'RUNNING' },
      });

      const lastAttempt = job.attemptsMade + 1 >= (job.opts.attempts ?? 1);
      const results: ('SUCCESS' | 'ERROR')[] = [];
      for (const strategy of strategies) {
        const saved = progress[strategy];
        if (saved?.runId) {
          const stored = await prisma.pagespeedRun.findUnique({
            where: { id: saved.runId },
            select: { status: true },
          });
          results.push(stored?.status ?? 'ERROR');
          continue;
        }
        const ctx = context(strategy, safeUrl);
        const result = await deps.collector.collectStrategy(
          safeUrl,
          strategy,
          saved ?? emptyProgress(),
          {
            onAttempt: (a) => logPsiAttempt(ctx, a, logger),
            onProgress: async (p) => {
              progress[strategy] = p;
              await saveProgress();
            },
          },
        );
        const { samples } = result.progress;
        if (result.status === 'transient' && !lastAttempt) {
          progress[strategy] = result.progress;
          await saveProgress();
          await settleItemStatus(item.id, { pending: 1, result: null, touchLastRunAt: false });
          throw new TransientCollectError(result.error.message);
        }
        const run =
          samples.length > 0
            ? await saveSuccessRun(ctx, samples)
            : await saveErrorRun(
                ctx,
                result.status === 'transient'
                  ? result.error.message
                  : (result.progress.lastError ?? GENERIC_PSI_ERROR),
              );
        progress[strategy] = { ...result.progress, runId: run.id };
        await saveProgress();
        results.push(run.status);
      }

      await redis.zrem(zkey, jobId);
      await settleItemStatus(item.id, {
        pending: await pending(),
        result: results.every((r) => r === 'SUCCESS') ? 'SUCCESS' : 'ERROR',
        touchLastRunAt: true,
      });
    } finally {
      clearInterval(renew);
      await releaseLock(redis, lockKey, jobId).catch((e: unknown) =>
        logger.warn(`host lock release failed (${lockKey}): ${String(e)}`),
      );
      // Hand the site to the next in line now, not when its retry delay ends.
      await redis
        .zrange(lineKey, 0, 0)
        .then(([next]) => (next ? wake(next) : undefined))
        .catch((e: unknown) => logger.warn(`site hand-off failed (${lineKey}): ${String(e)}`));
    }
  };
}

/** After the last attempt failed: leave the queue state clean and the item visibly ERROR. */
export async function finalizeFailedJob(
  deps: Pick<ProcessorDeps, 'redis' | 'queueName' | 'logger'>,
  job: Job<CollectJobData>,
): Promise<void> {
  const { redis, queueName } = deps;
  const { itemId } = job.data;
  const zkey = pendingKey(queueName, itemId);
  await redis.zrem(zkey, job.id!);
  await deleteIfEquals(redis, manualKey(queueName, itemId), job.id!);
  await settleItemStatus(itemId, {
    pending: await redis.zcard(zkey),
    result: 'ERROR',
    touchLastRunAt: true,
  });
}
