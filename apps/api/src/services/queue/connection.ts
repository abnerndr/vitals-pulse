import { Redis, type RedisOptions } from 'ioredis';

/**
 * Connection for the producer side (queue.add, pending sets, locks). It fails fast while Redis is
 * down (no offline queue) so a cron tick or a "Rodar agora" click gets an error instead of hanging;
 * the worker opens its own blocking connection from the URL.
 */
export function createRedisConnection(url: string, overrides: RedisOptions = {}): Redis {
  return new Redis(url, {
    enableOfflineQueue: false,
    maxRetriesPerRequest: 1,
    connectTimeout: 5_000,
    ...overrides,
  });
}

/** Resolves true once the connection is ready, false after `timeoutMs`. */
export function waitForRedisReady(redis: Redis, timeoutMs: number): Promise<boolean> {
  if (redis.status === 'ready') return Promise.resolve(true);
  return new Promise((resolve) => {
    const done = (ok: boolean) => {
      clearTimeout(timer);
      redis.off('ready', onReady);
      resolve(ok);
    };
    const onReady = () => done(true);
    const timer = setTimeout(() => done(false), timeoutMs);
    redis.on('ready', onReady);
  });
}

/** Throws a readable error when the connection is not usable right now. */
export function assertRedisReady(redis: Redis): void {
  if (redis.status !== 'ready') throw new Error(`Redis indisponível (status ${redis.status})`);
}
