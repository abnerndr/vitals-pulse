import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { prisma } from '../src/lib/prisma.js';
import { pendingKey, type CollectQueue } from '../src/services/queue/queue.js';
import { HOST_BACKLOG_WARN, reconcile } from '../src/services/queue/reconcile.js';
import { resetAll, seedItem } from './support/helpers.js';
import { destroyTestQueue, makeTestQueue } from './support/queue.js';

const logger = { info: vi.fn(), warn: vi.fn(), error: vi.fn() };
let q: CollectQueue;

beforeEach(async () => {
  await resetAll();
  q = await makeTestQueue();
  logger.warn.mockClear();
});
afterEach(() => destroyTestQueue(q));
afterAll(async () => {
  await resetAll();
  await prisma.$disconnect();
});

const QUARTER = 15 * 60_000;
// Real "now" floored to the quarter hour, so an every-15-minutes schedule has a tick right there.
const quarterNow = () => new Date(Math.floor(Date.now() / QUARTER) * QUARTER);
const cronJobs = async () =>
  (await q.queue.getJobs(['waiting', 'prioritized', 'delayed'])).filter((j) =>
    j.id!.startsWith('cron-'),
  );

describe('reconcile', () => {
  it('enqueues every missed tick and moves nextRunAt to the future; a second pass adds none', async () => {
    const last = quarterNow();
    const missedFrom = new Date(last.getTime() - 4 * QUARTER); // 1 h ago
    const { item } = await seedItem({ cronExpression: '*/15 * * * *', nextRunAt: missedFrom });
    const first = await reconcile({ queue: q, logger });
    expect(first.enqueuedTicks).toBe(5);
    const jobs = await cronJobs();
    expect(jobs.map((j) => j.data.scheduledFor).sort()).toEqual(
      [0, 1, 2, 3, 4].map((i) => new Date(missedFrom.getTime() + i * QUARTER).toISOString()),
    );
    const after = await prisma.monitoredItem.findUniqueOrThrow({ where: { id: item.id } });
    expect(after.nextRunAt!.getTime()).toBeGreaterThan(Date.now());

    // Even forcing nextRunAt back, the same ticks are never duplicated.
    await prisma.monitoredItem.update({ where: { id: item.id }, data: { nextRunAt: missedFrom } });
    await reconcile({ queue: q, logger });
    expect(await cronJobs()).toHaveLength(5);
  });

  it('ignores inactive items and items whose nextRunAt is within the grace period', async () => {
    await seedItem({
      cronExpression: '*/15 * * * *',
      isActive: false,
      nextRunAt: new Date(Date.now() - 3_600_000),
    });
    await seedItem({
      cronExpression: '*/15 * * * *',
      nextRunAt: new Date(Date.now() - 60_000), // < 2 min ago: the live clock's turn
    });
    const r = await reconcile({ queue: q, logger });
    expect(r.enqueuedTicks).toBe(0);
  });

  it('prunes pending members whose job no longer exists', async () => {
    const { item } = await seedItem();
    await q.redis.zadd(pendingKey(q.name, item.id), 0, 'ghost-job');
    const r = await reconcile({ queue: q, logger });
    expect(r.prunedPending).toBe(1);
    expect(await q.redis.zcard(pendingKey(q.name, item.id))).toBe(0);
  });

  it('turns QUEUED/RUNNING items with nothing in the queue into ERROR', async () => {
    const queued = (await seedItem({ lastStatus: 'QUEUED' })).item;
    const running = (await seedItem({ lastStatus: 'RUNNING' })).item;
    const waiting = (await seedItem({ lastStatus: 'SUCCESS' })).item;
    await q.enqueueCron(waiting.id, quarterNow()); // QUEUED with a job
    const r = await reconcile({ queue: q, logger });
    expect(r.clearedItems).toBe(2);
    const read = (id: string) => prisma.monitoredItem.findUniqueOrThrow({ where: { id } });
    expect((await read(queued.id)).lastStatus).toBe('ERROR');
    expect((await read(queued.id)).lastRunAt).not.toBeNull();
    expect((await read(running.id)).lastStatus).toBe('ERROR');
    expect((await read(waiting.id)).lastStatus).toBe('QUEUED');
  });

  it('warns when a host has more than 20 jobs waiting', async () => {
    const { item } = await seedItem({ url: 'https://busy.test/' });
    for (let i = 0; i <= HOST_BACKLOG_WARN; i++) {
      await q.enqueueCron(item.id, new Date(Date.UTC(2026, 11, 8, 0, i)));
    }
    await reconcile({ queue: q, logger });
    expect(logger.warn).toHaveBeenCalledWith(expect.stringContaining('busy.test'));
  });
});
