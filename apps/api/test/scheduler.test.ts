import cron from 'node-cron';
import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { prisma } from '../src/lib/prisma.js';
import { createScheduler } from '../src/services/scheduler.js';
import { resetAll, seedItem } from './support/helpers.js';

const quiet = { info: () => undefined, error: vi.fn() };
let scheduler: ReturnType<typeof createScheduler>;
let enqueue: ReturnType<typeof vi.fn<(itemId: string, scheduledFor: Date) => Promise<void>>>;

beforeEach(async () => {
  await resetAll();
  enqueue = vi.fn(async () => undefined);
  scheduler = createScheduler({ enqueue, logger: quiet });
  quiet.error.mockClear();
});
afterEach(() => scheduler.stopAll());
afterAll(async () => {
  await resetAll();
  await prisma.$disconnect();
});

const spec = (id: string, extra = {}) => ({
  id,
  cronExpression: '0 8 * * *',
  timezone: 'America/Sao_Paulo',
  isActive: true,
  ...extra,
});

const read = (id: string) => prisma.monitoredItem.findUniqueOrThrow({ where: { id } });

describe('CronScheduler', () => {
  it('upsert registers a real node-cron job; remove/inactive destroys it', () => {
    const before = cron.getTasks().size;
    scheduler.upsert(spec('a'));
    expect(scheduler.has('a')).toBe(true);
    expect(cron.getTasks().size).toBe(before + 1);

    scheduler.upsert(spec('a', { cronExpression: '0 9 * * *' })); // reschedule, not duplicate
    expect(scheduler.size).toBe(1);
    expect(cron.getTasks().size).toBe(before + 1);
    expect(scheduler.getJob('a')!.getPattern()).toBe('0 9 * * *');

    scheduler.upsert(spec('a', { isActive: false }));
    expect(scheduler.has('a')).toBe(false);
    expect(cron.getTasks().size).toBe(before);

    scheduler.upsert(spec('b'));
    scheduler.remove('b');
    expect(scheduler.size).toBe(0);
    expect(cron.getTasks().size).toBe(before);
  });

  it('stopAll removes every job', () => {
    scheduler.upsert(spec('a'));
    scheduler.upsert(spec('b'));
    scheduler.stopAll();
    expect(scheduler.size).toBe(0);
  });

  it('a tick enqueues the item for that minute, then refreshes nextRunAt', async () => {
    const { item } = await seedItem();
    scheduler.upsert(spec(item.id));
    const before = Date.now();
    await scheduler.getJob(item.id)!.execute();
    expect(enqueue).toHaveBeenCalledTimes(1);
    const [id, tick] = enqueue.mock.calls[0]!;
    expect(id).toBe(item.id);
    expect(tick.getUTCSeconds()).toBe(0);
    expect(tick.getUTCMilliseconds()).toBe(0);
    expect(Math.abs(tick.getTime() - before)).toBeLessThan(61_000);
    const row = await read(item.id);
    expect(row.nextRunAt!.getTime()).toBeGreaterThan(Date.now());
  });

  it('nextRunAt is updated only after the enqueue resolves', async () => {
    const { item } = await seedItem();
    let finish!: () => void;
    enqueue.mockReturnValueOnce(new Promise<void>((r) => (finish = r)));
    scheduler.upsert(spec(item.id));
    const running = scheduler.getJob(item.id)!.execute();
    await vi.waitFor(() => expect(enqueue).toHaveBeenCalled());
    expect((await read(item.id)).nextRunAt).toBeNull();
    finish();
    await running;
    expect((await read(item.id)).nextRunAt).not.toBeNull();
  });

  it('a failed enqueue keeps nextRunAt and logs the error (reconciliation recovers the tick)', async () => {
    const past = new Date(Date.now() - 60_000);
    const { item } = await seedItem({ nextRunAt: past });
    enqueue.mockRejectedValueOnce(new Error('Redis indisponível'));
    scheduler.upsert(spec(item.id));
    await scheduler.getJob(item.id)!.execute();
    expect(quiet.error).toHaveBeenCalled();
    expect((await read(item.id)).nextRunAt!.getTime()).toBe(past.getTime());
    expect(scheduler.has(item.id)).toBe(true);
  });

  it('a successful tick keeps an earlier missed tick in nextRunAt (reconciliation recovers it)', async () => {
    // Redis was down at the 15-min-old tick; the next live tick succeeds before any reconcile pass.
    const missed = new Date(Date.now() - 15 * 60_000);
    const { item } = await seedItem({ nextRunAt: missed });
    scheduler.upsert(spec(item.id));
    await scheduler.getJob(item.id)!.execute();
    expect(enqueue).toHaveBeenCalledTimes(1);
    expect((await read(item.id)).nextRunAt!.getTime()).toBe(missed.getTime());
  });

  it('a stale job (replaced by upsert while running) does not overwrite nextRunAt', async () => {
    const { item } = await seedItem();
    let finish!: () => void;
    enqueue.mockReturnValueOnce(new Promise<void>((r) => (finish = r)));
    scheduler.upsert(spec(item.id));
    const running = scheduler.getJob(item.id)!.execute();
    await vi.waitFor(() => expect(enqueue).toHaveBeenCalled());
    scheduler.upsert(spec(item.id, { cronExpression: '0 9 * * *' })); // PATCH replaces the job
    finish();
    await running;
    expect((await read(item.id)).nextRunAt).toBeNull();
  });

  it('start schedules active items, fills a null nextRunAt and keeps a past one', async () => {
    const fresh = (await seedItem()).item;
    const past = new Date(Date.now() - 3_600_000);
    const behind = (await seedItem({ nextRunAt: past })).item;
    const paused = (await seedItem({ isActive: false })).item;
    await scheduler.start();
    expect(scheduler.has(fresh.id)).toBe(true);
    expect(scheduler.has(behind.id)).toBe(true);
    expect(scheduler.has(paused.id)).toBe(false);
    expect((await read(fresh.id)).nextRunAt!.getTime()).toBeGreaterThan(Date.now());
    expect((await read(behind.id)).nextRunAt!.getTime()).toBe(past.getTime());
    expect(enqueue).not.toHaveBeenCalled();
  });
});
