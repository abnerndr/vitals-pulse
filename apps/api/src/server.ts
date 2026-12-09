import 'dotenv/config';
import { buildApp } from './app.js';
import { loadEnv } from './config/env.js';
import { createPsiClient } from './services/pagespeed/client.js';
import { createCollector } from './services/pagespeed/collector.js';
import { createRedisConnection, waitForRedisReady } from './services/queue/connection.js';
import { createCollectProcessor } from './services/queue/processor.js';
import { createCollectQueue } from './services/queue/queue.js';
import { reconcile, RECONCILE_INTERVAL_MS } from './services/queue/reconcile.js';
import { startCollectWorker } from './services/queue/worker.js';
import { createScheduler } from './services/scheduler.js';

const env = loadEnv();
// `app` is assigned below; the loggers are only called after that.
const logger = {
  info: (m: string) => app.log.info(m),
  warn: (m: string) => app.log.warn(m),
  error: (m: string) => app.log.error(m),
};

// 1. Queue (producer connection), collector, processor and worker.
const queue = createCollectQueue({ redis: createRedisConnection(env.REDIS_URL) });
const processor = createCollectProcessor({
  redis: queue.redis,
  queue: queue.queue,
  queueName: queue.name,
  collector: createCollector({
    client: createPsiClient({
      apiKey: env.GOOGLE_PSI_API_KEY,
      endpoint: env.PSI_API_BASE_URL,
      timeoutMs: env.PSI_REQUEST_TIMEOUT_MS,
    }),
    samplesPerRun: env.PSI_SAMPLES_PER_RUN,
  }),
  logger,
});
const worker = startCollectWorker({
  redisUrl: env.REDIS_URL,
  queueName: queue.name,
  concurrency: env.PSI_MAX_CONCURRENCY,
  processor,
  deps: { redis: queue.redis, queueName: queue.name, logger },
});

// 2. Cron clock: every tick only enqueues.
const scheduler = createScheduler({
  enqueue: (itemId, scheduledFor) => queue.enqueueCron(itemId, scheduledFor),
  logger,
});

// 3. HTTP app.
const app = await buildApp({ env, scheduler, queue });

const runReconcile = () =>
  reconcile({ queue, logger }).catch((err: unknown) =>
    logger.error(`reconcile failed: ${err instanceof Error ? err.message : String(err)}`),
  );

let reconcileTimer: NodeJS.Timeout | undefined;
try {
  // 4. Recover ticks missed while the API was down. Never blocks the boot.
  if (!(await waitForRedisReady(queue.redis, 10_000))) {
    logger.warn(
      'Redis indisponível no boot: coletas atrasam até ele voltar (a API sobe mesmo assim)',
    );
  }
  await runReconcile();
  // 5. Live clock (after reconcile, which needs the past nextRunAt values start() keeps).
  await scheduler.start();
  // 6. Periodic self-healing.
  reconcileTimer = setInterval(() => void runReconcile(), RECONCILE_INTERVAL_MS);
  reconcileTimer.unref();
  // 7. Listen.
  await app.listen({ port: env.PORT, host: '0.0.0.0' });
} catch (err) {
  app.log.error(err);
  process.exit(1);
}

let shuttingDown = false;
for (const signal of ['SIGINT', 'SIGTERM'] as const) {
  process.on(signal, () => {
    if (shuttingDown) return;
    shuttingDown = true;
    void (async () => {
      scheduler.stopAll();
      clearInterval(reconcileTimer);
      // Let the running collection finish; past ~20 s BullMQ hands it back as stalled on next boot.
      await Promise.race([
        worker.close().catch(() => undefined),
        new Promise((r) => setTimeout(r, 20_000)),
      ]);
      await queue.close().catch(() => undefined);
      await app.close().catch(() => undefined);
      process.exit(0);
    })();
  });
}
