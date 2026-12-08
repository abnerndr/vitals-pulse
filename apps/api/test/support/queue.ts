import { randomUUID } from 'node:crypto';
import { createRedisConnection, waitForRedisReady } from '../../src/services/queue/connection.js';
import { createCollectQueue, type CollectQueue } from '../../src/services/queue/queue.js';

export const TEST_REDIS_URL = process.env.REDIS_URL ?? 'redis://localhost:6379';

/** A collect queue with a unique name on the test Redis (fast backoff for retries). */
export async function makeTestQueue(
  jobOptions: Parameters<typeof createCollectQueue>[0]['jobOptions'] = {},
): Promise<CollectQueue> {
  const redis = createRedisConnection(TEST_REDIS_URL);
  if (!(await waitForRedisReady(redis, 5000)))
    throw new Error(`Redis not reachable at ${TEST_REDIS_URL}`);
  return createCollectQueue({
    redis,
    name: `test-${randomUUID()}`,
    jobOptions: { backoff: { type: 'fixed', delay: 10 }, ...jobOptions },
  });
}

/** Removes the queue's BullMQ data and our own keys (`<name>:*`), then closes it. */
export async function destroyTestQueue(q: CollectQueue | undefined): Promise<void> {
  if (!q) return;
  await q.queue.obliterate({ force: true }).catch(() => undefined);
  let cursor = '0';
  do {
    const [next, keys] = await q.redis.scan(cursor, 'MATCH', `${q.name}:*`, 'COUNT', 500);
    cursor = next;
    if (keys.length > 0) await q.redis.del(...keys);
  } while (cursor !== '0');
  await q.close();
}
