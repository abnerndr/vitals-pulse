import { Worker } from 'bullmq';
import { finalizeFailedJob, type createCollectProcessor, type ProcessorDeps } from './processor.js';
import type { CollectJobData } from './queue.js';

/**
 * Worker inside the API process. Its blocking connection comes from the URL (BullMQ configures it);
 * a job whose lock is not renewed for 60 s (process killed) is detected as stalled and handed back.
 */
export function startCollectWorker(opts: {
  redisUrl: string;
  queueName: string;
  concurrency: number;
  processor: ReturnType<typeof createCollectProcessor>;
  deps: Pick<ProcessorDeps, 'redis' | 'queueName' | 'logger'>;
}): Worker<CollectJobData> {
  const { logger } = opts.deps;
  const worker = new Worker<CollectJobData>(opts.queueName, opts.processor, {
    connection: { url: opts.redisUrl },
    concurrency: opts.concurrency,
    lockDuration: 60_000,
    stalledInterval: 30_000,
    maxStalledCount: 2,
  });
  worker.on('failed', (job, err) => {
    if (!job) return;
    logger.warn(
      `collect job ${job.id} (item ${job.data.itemId}) failed on attempt ${job.attemptsMade}: ${err.message}`,
    );
    // Only once the job is finally failed (no retry scheduled): covers exhausted attempts and
    // jobs that stalled too many times.
    job
      .getState()
      .then((state) => (state === 'failed' ? finalizeFailedJob(opts.deps, job) : undefined))
      .catch((e: unknown) =>
        logger.error(
          `could not finalize failed job ${job.id}: ${e instanceof Error ? e.message : String(e)}`,
        ),
      );
  });
  worker.on('error', (err) => logger.error(`collect worker error: ${err.message}`));
  return worker;
}
