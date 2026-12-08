import type { Redis } from 'ioredis';

// Token-owned locks: only the holder (job id) can extend or release them.
const ACQUIRE = `
if redis.call('set', KEYS[1], ARGV[1], 'NX', 'PX', ARGV[2]) then return 1 end
if redis.call('get', KEYS[1]) == ARGV[1] then
  redis.call('pexpire', KEYS[1], ARGV[2])
  return 1
end
return 0`;

const EXTEND = `
if redis.call('get', KEYS[1]) == ARGV[1] then
  redis.call('pexpire', KEYS[1], ARGV[2])
  return 1
end
return 0`;

const RELEASE = `
if redis.call('get', KEYS[1]) == ARGV[1] then return redis.call('del', KEYS[1]) end
return 0`;

/** SET NX PX; also true (and refreshed) when the lock already belongs to `token`. */
export async function acquireLock(
  redis: Redis,
  key: string,
  token: string,
  ttlMs: number,
): Promise<boolean> {
  return (await redis.eval(ACQUIRE, 1, key, token, String(ttlMs))) === 1;
}

/** Renews the TTL only if `token` still holds the lock. */
export async function extendLock(
  redis: Redis,
  key: string,
  token: string,
  ttlMs: number,
): Promise<boolean> {
  return (await redis.eval(EXTEND, 1, key, token, String(ttlMs))) === 1;
}

/** Compare-and-delete: never removes a lock someone else took after ours expired. */
export async function releaseLock(redis: Redis, key: string, token: string): Promise<void> {
  await redis.eval(RELEASE, 1, key, token);
}

/** Deletes `key` only if its value is `value` (same script as a lock release). */
export const deleteIfEquals = releaseLock;
