import cron from 'node-cron';
import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { HttpError } from '../src/lib/http-error.js';
import { prisma } from '../src/lib/prisma.js';
import { createPsiClient } from '../src/services/pagespeed/client.js';
import { createRunner } from '../src/services/pagespeed/runner.js';
import { createScheduler } from '../src/services/scheduler.js';
import { createUser, resetAll } from './support/helpers.js';

async function seed(overrides: Record<string, unknown> = {}) {
  const user = await createUser();
  const project = await prisma.project.create({
    data: {
      name: 'P',
      slug: `p-${Math.random().toString(36).slice(2)}`,
      createdById: user.id,
      organizationId: user.organizationId,
    },
  });
  return prisma.monitoredItem.create({
    data: {
      projectId: project.id,
      label: 'Home',
      url: 'https://example.com/',
      strategy: 'BOTH',
      cronExpression: '0 8 * * *',
      scheduleSummary: 'Diariamente às 08:00',
      ...overrides,
    },
  });
}

const quiet = { info: () => undefined, error: vi.fn() };
let scheduler: ReturnType<typeof createScheduler>;
let runItem: ReturnType<typeof vi.fn>;

beforeEach(async () => {
  await resetAll();
  runItem = vi.fn().mockResolvedValue([]);
  scheduler = createScheduler({ runItem, logger: quiet });
  quiet.error.mockClear();
});
afterEach(() => scheduler.stopAll());
afterAll(resetAll);

const spec = (id: string, extra = {}) => ({
  id,
  cronExpression: '0 8 * * *',
  timezone: 'America/Sao_Paulo',
  isActive: true,
  ...extra,
});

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

  it('start loads only active items and sets nextRunAt', async () => {
    const active = await seed();
    const paused = await seed({ isActive: false });
    await scheduler.start();
    expect(scheduler.has(active.id)).toBe(true);
    expect(scheduler.has(paused.id)).toBe(false);
    const row = await prisma.monitoredItem.findUniqueOrThrow({ where: { id: active.id } });
    expect(row.nextRunAt!.getTime()).toBeGreaterThan(Date.now());
  });

  it('job runs the item as CRON and refreshes nextRunAt', async () => {
    const item = await seed();
    scheduler.upsert(spec(item.id));
    await scheduler.getJob(item.id)!.execute();
    expect(runItem).toHaveBeenCalledWith(item.id, { trigger: 'CRON' });
    const row = await prisma.monitoredItem.findUniqueOrThrow({ where: { id: item.id } });
    expect(row.nextRunAt).not.toBeNull();
  });

  it('skips on 409 without logging an error', async () => {
    const item = await seed();
    runItem.mockRejectedValue(new HttpError(409, 'Execução já em andamento'));
    scheduler.upsert(spec(item.id));
    await scheduler.getJob(item.id)!.execute();
    expect(quiet.error).not.toHaveBeenCalled();
    expect(scheduler.has(item.id)).toBe(true);
  });

  it('logs unexpected errors and never throws; removes the job on 404', async () => {
    const item = await seed();
    runItem.mockRejectedValueOnce(new Error('boom'));
    scheduler.upsert(spec(item.id));
    await scheduler.getJob(item.id)!.execute();
    expect(quiet.error).toHaveBeenCalled();

    runItem.mockRejectedValueOnce(new HttpError(404, 'Item não encontrado'));
    await scheduler.getJob(item.id)!.execute();
    expect(scheduler.has(item.id)).toBe(false);
  });

  it('a stale job (replaced by upsert while running) does not overwrite nextRunAt', async () => {
    const item = await seed();
    let finishRun!: () => void;
    runItem.mockReturnValueOnce(new Promise<void>((r) => (finishRun = r)));
    scheduler.upsert(spec(item.id));
    const running = scheduler.getJob(item.id)!.execute();
    await vi.waitFor(() => expect(runItem).toHaveBeenCalled());

    scheduler.upsert(spec(item.id, { cronExpression: '0 9 * * *' })); // PATCH replaces the job
    await prisma.monitoredItem.update({ where: { id: item.id }, data: { nextRunAt: null } });
    finishRun();
    await running;
    const row = await prisma.monitoredItem.findUniqueOrThrow({ where: { id: item.id } });
    expect(row.nextRunAt).toBeNull();
  });

  it('a tick whose URL fails the SSRF pre-check records ERROR runs and keeps the job', async () => {
    const item = await seed();
    const runner = createRunner({
      client: createPsiClient({ timeoutMs: 1000, logger: { warn() {} } }),
      maxConcurrency: 1,
      lookup: async () => [{ address: '192.168.1.5', family: 4 }],
    });
    const real = createScheduler({ runItem: runner.runItem, logger: quiet });
    try {
      real.upsert(spec(item.id));
      await real.getJob(item.id)!.execute();
      const runs = await prisma.pagespeedRun.findMany({ where: { itemId: item.id } });
      expect(runs).toHaveLength(2);
      expect(runs.every((r) => r.status === 'ERROR' && r.triggerType === 'CRON')).toBe(true);
      const row = await prisma.monitoredItem.findUniqueOrThrow({ where: { id: item.id } });
      expect(row.lastStatus).toBe('ERROR');
      expect(row.nextRunAt).not.toBeNull();
      expect(quiet.error).not.toHaveBeenCalled();
      expect(real.has(item.id)).toBe(true);
    } finally {
      real.stopAll();
    }
  });
});
