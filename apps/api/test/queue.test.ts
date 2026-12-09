import { afterAll, afterEach, beforeEach, describe, expect, it } from 'vitest';
import { prisma } from '../src/lib/prisma.js';
import { createRedisConnection } from '../src/services/queue/connection.js';
import { markQueued, settleItemStatus } from '../src/services/queue/item-status.js';
import { acquireLock, extendLock, releaseLock } from '../src/services/queue/locks.js';
import {
  createCollectQueue,
  cronJobId,
  manualKey,
  pendingKey,
  type CollectQueue,
} from '../src/services/queue/queue.js';
import { resetAll, seedItem } from './support/helpers.js';
import { destroyTestQueue, makeTestQueue } from './support/queue.js';

let q: CollectQueue;

beforeEach(async () => {
  await resetAll();
  q = await makeTestQueue();
});
afterEach(() => destroyTestQueue(q));
afterAll(async () => {
  await resetAll();
  await prisma.$disconnect();
});

const at = (iso: string) => new Date(iso);

describe('enqueueCron', () => {
  it('is idempotent per tick (truncated to the minute)', async () => {
    const { item } = await seedItem();
    await q.enqueueCron(item.id, at('2026-12-08T08:00:07.000Z'));
    await q.enqueueCron(item.id, at('2026-12-08T08:00:41.000Z'));
    const tick = at('2026-12-08T08:00:00.000Z');
    const jobs = await q.queue.getJobs(['waiting', 'prioritized', 'delayed']);
    expect(jobs).toHaveLength(1);
    expect(jobs[0]!.id).toBe(cronJobId(item.id, tick));
    expect(jobs[0]!.id).toBe(`cron-${item.id}-${tick.getTime()}`);
    expect(jobs[0]!.opts).toMatchObject({ priority: 10, attempts: 3 });
    expect(jobs[0]!.data).toMatchObject({
      itemId: item.id,
      trigger: 'CRON',
      userId: null,
      scheduledFor: tick.toISOString(),
    });
    const members = await q.redis.zrange(pendingKey(q.name, item.id), 0, -1, 'WITHSCORES');
    expect(members).toEqual([jobs[0]!.id, String(tick.getTime())]);
  });

  it('different ticks of the same item become separate jobs', async () => {
    const { item } = await seedItem();
    await q.enqueueCron(item.id, at('2026-12-08T08:00:00.000Z'));
    await q.enqueueCron(item.id, at('2026-12-08T08:15:00.000Z'));
    expect(await q.queue.getJobCountByTypes('waiting', 'prioritized')).toBe(2);
    expect((await q.pendingCounts([item.id])).get(item.id)).toBe(2);
  });

  it('marks the item QUEUED', async () => {
    const { item } = await seedItem({ lastStatus: 'SUCCESS' });
    await q.enqueueCron(item.id, at('2026-12-08T08:00:00.000Z'));
    const after = await prisma.monitoredItem.findUniqueOrThrow({ where: { id: item.id } });
    expect(after.lastStatus).toBe('QUEUED');
  });
});

describe('enqueueManual', () => {
  it('dedupes clicks while the manual job waits', async () => {
    const { item, user } = await seedItem();
    const results = await Promise.all([
      q.enqueueManual(item.id, user.id),
      q.enqueueManual(item.id, user.id),
    ]);
    expect(results.map((r) => r.created).sort()).toEqual([false, true]);
    const jobs = await q.queue.getJobs(['waiting', 'prioritized', 'delayed']);
    expect(jobs).toHaveLength(1);
    expect(jobs[0]!.opts.priority).toBe(1);
    expect(jobs[0]!.data).toMatchObject({ trigger: 'MANUAL', userId: user.id, scheduledFor: null });
    expect(await q.redis.get(manualKey(q.name, item.id))).toBe(jobs[0]!.id);
    expect(await q.redis.zscore(pendingKey(q.name, item.id), jobs[0]!.id!)).toBe('0');
  });

  it('rejects when Redis is unreachable and leaves no manual key behind', async () => {
    const { item, user } = await seedItem();
    const down = createCollectQueue({
      redis: createRedisConnection('redis://127.0.0.1:1', { connectTimeout: 200 }),
      name: q.name,
    });
    await expect(down.enqueueManual(item.id, user.id)).rejects.toThrow();
    await down.close().catch(() => undefined);
    expect(await q.redis.get(manualKey(q.name, item.id))).toBeNull();
  });
});

describe('markQueued', () => {
  it('QUEUED unless the item is RUNNING', async () => {
    const a = (await seedItem()).item;
    const b = (await seedItem({ lastStatus: 'SUCCESS' })).item;
    const c = (await seedItem({ lastStatus: 'RUNNING' })).item;
    await Promise.all([markQueued(a.id), markQueued(b.id), markQueued(c.id)]);
    const status = async (id: string) =>
      (await prisma.monitoredItem.findUniqueOrThrow({ where: { id } })).lastStatus;
    expect(await status(a.id)).toBe('QUEUED');
    expect(await status(b.id)).toBe('QUEUED');
    expect(await status(c.id)).toBe('RUNNING');
  });

  it('does not throw for a deleted item', async () => {
    await expect(markQueued('missing')).resolves.toBeUndefined();
  });
});

describe('locks', () => {
  it('acquire is exclusive and re-entrant; release/extend need the token', async () => {
    const key = `${q.name}:host:a.test`;
    expect(await acquireLock(q.redis, key, 'job-1', 10_000)).toBe(true);
    expect(await acquireLock(q.redis, key, 'job-2', 10_000)).toBe(false);
    expect(await acquireLock(q.redis, key, 'job-1', 10_000)).toBe(true);
    await releaseLock(q.redis, key, 'job-2');
    expect(await q.redis.get(key)).toBe('job-1');
    expect(await extendLock(q.redis, key, 'job-2', 10_000)).toBe(false);
    expect(await extendLock(q.redis, key, 'job-1', 20_000)).toBe(true);
    expect(await q.redis.pttl(key)).toBeGreaterThan(10_000);
    await releaseLock(q.redis, key, 'job-1');
    expect(await q.redis.get(key)).toBeNull();
    expect(await acquireLock(q.redis, key, 'job-2', 10_000)).toBe(true);
  });
});

describe('settleItemStatus', () => {
  const run = (
    itemId: string,
    projectId: string,
    strategy: 'MOBILE' | 'DESKTOP',
    status: 'SUCCESS' | 'ERROR',
    minutesAgo: number,
  ) =>
    prisma.pagespeedRun.create({
      data: {
        itemId,
        projectId,
        strategy,
        triggerType: 'CRON',
        status,
        executedAt: new Date(Date.now() - minutesAgo * 60_000),
      },
    });
  const read = (id: string) => prisma.monitoredItem.findUniqueOrThrow({ where: { id } });

  it('pending > 0 → QUEUED (and touches lastRunAt when asked)', async () => {
    const { item } = await seedItem({ lastStatus: 'RUNNING' });
    await settleItemStatus(item.id, { pending: 2, result: 'SUCCESS', touchLastRunAt: true });
    const after = await read(item.id);
    expect(after.lastStatus).toBe('QUEUED');
    expect(after.lastRunAt).not.toBeNull();
  });

  it('no pending → the given result', async () => {
    const { item } = await seedItem({ lastStatus: 'RUNNING' });
    await settleItemStatus(item.id, { pending: 0, result: 'ERROR', touchLastRunAt: false });
    const after = await read(item.id);
    expect(after.lastStatus).toBe('ERROR');
    expect(after.lastRunAt).toBeNull();
  });

  it('no pending and no result → derived from the latest run of each strategy', async () => {
    const ok = await seedItem({ lastStatus: 'QUEUED' });
    await run(ok.item.id, ok.project.id, 'MOBILE', 'ERROR', 30);
    await run(ok.item.id, ok.project.id, 'MOBILE', 'SUCCESS', 5);
    await run(ok.item.id, ok.project.id, 'DESKTOP', 'SUCCESS', 5);
    await settleItemStatus(ok.item.id, { pending: 0, result: null, touchLastRunAt: false });
    expect((await read(ok.item.id)).lastStatus).toBe('SUCCESS');

    const bad = await seedItem({ lastStatus: 'QUEUED' });
    await run(bad.item.id, bad.project.id, 'MOBILE', 'SUCCESS', 5);
    await run(bad.item.id, bad.project.id, 'DESKTOP', 'ERROR', 5);
    await settleItemStatus(bad.item.id, { pending: 0, result: null, touchLastRunAt: false });
    expect((await read(bad.item.id)).lastStatus).toBe('ERROR');

    const none = await seedItem({ lastStatus: 'QUEUED' });
    await settleItemStatus(none.item.id, { pending: 0, result: null, touchLastRunAt: false });
    expect((await read(none.item.id)).lastStatus).toBeNull();
  });

  it('does not throw for a deleted item', async () => {
    await expect(
      settleItemStatus('missing', { pending: 0, result: 'ERROR', touchLastRunAt: true }),
    ).resolves.toBeUndefined();
  });
});
