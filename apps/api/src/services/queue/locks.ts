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

// Site line: a ZSET of the jobs waiting for a host, lowest score first. Only its head may take
// the host lock, so a manual run is never overtaken by cron ticks that happened to wake first.
const TAKE_TURN = `
if redis.call('get', KEYS[1]) == ARGV[1] then
  redis.call('pexpire', KEYS[1], ARGV[2])
  redis.call('zrem', KEYS[2], ARGV[1])
  return 1
end
redis.call('zadd', KEYS[2], 'NX', ARGV[3], ARGV[1])
local head = redis.call('zrange', KEYS[2], 0, 0)[1]
if head ~= ARGV[1] then return head end
if redis.call('set', KEYS[1], ARGV[1], 'NX', 'PX', ARGV[2]) then
  redis.call('zrem', KEYS[2], ARGV[1])
  return 1
end
return 0`;

/** Cron ticks sort after every manual run (job timestamps stay far below this offset). */
const CRON_LINE_OFFSET = 1e13;

/** Place in the site line: manual runs by click time, then cron ticks by scheduledFor. */
export function hostLineScore(
  data: { trigger: 'CRON' | 'MANUAL'; scheduledFor: string | null },
  createdAtMs: number,
): number {
  if (data.trigger === 'MANUAL' || !data.scheduledFor) return createdAtMs;
  return CRON_LINE_OFFSET + Date.parse(data.scheduledFor);
}

/**
 * Joins the site line (if not in it) and takes the host lock only when first in line, atomically.
 * Returns true when the lock is ours, false when we are first but the site is busy (the holder
 * hands it over on release), or the id of the job ahead of us.
 */
export async function takeHostTurn(
  redis: Redis,
  lockKey: string,
  lineKey: string,
  token: string,
  ttlMs: number,
  score: number,
): Promise<true | false | string> {
  const res = (await redis.eval(
    TAKE_TURN,
    2,
    lockKey,
    lineKey,
    token,
    String(ttlMs),
    String(score),
  )) as number | string;
  if (res === 1) return true;
  if (res === 0) return false;
  return String(res);
}
