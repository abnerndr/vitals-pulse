import type { Worker } from 'bullmq';
import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { prisma } from '../src/lib/prisma.js';
import { PsiError, type PsiClient } from '../src/services/pagespeed/client.js';
import { createCollector } from '../src/services/pagespeed/collector.js';
import { parsePsiResponse, type PsiApiResponse } from '../src/services/pagespeed/parse.js';
import { acquireLock, releaseLock } from '../src/services/queue/locks.js';
import { createCollectProcessor, type ProcessorDeps } from '../src/services/queue/processor.js';
import {
  cronJobId,
  hostLineKey,
  hostLockKey,
  manualKey,
  pendingKey,
  type CollectJobData,
  type CollectQueue,
} from '../src/services/queue/queue.js';
import { startCollectWorker } from '../src/services/queue/worker.js';
import { resetAll, seedItem } from './support/helpers.js';
import { destroyTestQueue, makeTestQueue, TEST_REDIS_URL } from './support/queue.js';

const publicLookup = async () => [{ address: '93.184.216.34', family: 4 }];
const logger = { info: vi.fn(), warn: vi.fn(), error: vi.fn() };

let fetchCounter = 0;
const psiResponse = (score = 0.6): PsiApiResponse => ({
  lighthouseResult: {
    fetchTime: new Date(Date.UTC(2026, 11, 8, 10, 0, 0, ++fetchCounter)).toISOString(),
    finalUrl: 'https://example.com/',
    categories: { performance: { score } },
    audits: { 'largest-contentful-paint': { numericValue: 2000 + fetchCounter } },
  },
});

interface Call {
  url: string;
  strategy: string;
  start: number;
  end: number;
}

/** Fake PSI: records each call's interval; `fail(call#)` may return a PsiError to throw. */
function fakeClient(opts: { delayMs?: number; fail?: (n: number) => PsiError | null } = {}) {
  const calls: Call[] = [];
  const client: PsiClient = {
    async run(url, strategy, onAttempt) {
      const n = calls.length + 1;
      const call: Call = { url, strategy, start: Date.now(), end: 0 };
      calls.push(call);
      await new Promise((r) => setTimeout(r, opts.delayMs ?? 5));
      call.end = Date.now();
      const err = opts.fail?.(n) ?? null;
      await onAttempt?.({ statusCode: err ? err.statusCode : 200, success: !err, latencyMs: 1 });
      if (err) throw err;
      return psiResponse();
    },
  };
  return { client, calls };
}

let q: CollectQueue;
let worker: Worker<CollectJobData> | undefined;

async function startWorker(
  client: PsiClient,
  extra: Partial<ProcessorDeps> & { concurrency?: number; samplesPerRun?: number } = {},
) {
  const { concurrency = 4, samplesPerRun = 3, ...deps } = extra;
  const processor = createCollectProcessor({
    redis: q.redis,
    queue: q.queue,
    queueName: q.name,
    collector: createCollector({ client, samplesPerRun, sleep: async () => undefined }),
    lookup: publicLookup,
    logger,
    lockRetryDelayMs: () => 30,
    ...deps,
  });
  const started = startCollectWorker({
    redisUrl: TEST_REDIS_URL,
    queueName: q.name,
    concurrency,
    processor,
    deps: { redis: q.redis, queueName: q.name, logger },
  });
  worker = started;
  await started.waitUntilReady();
  return started;
}

async function waitFor(check: () => Promise<boolean>, timeoutMs = 15_000): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (await check()) return;
    await new Promise((r) => setTimeout(r, 25));
  }
  throw new Error('waitFor: timed out');
}

/** Waits until nothing is waiting, delayed or running. */
const waitIdle = () =>
  waitFor(
    async () =>
      (await q.queue.getJobCountByTypes('waiting', 'prioritized', 'delayed', 'active')) === 0,
  );

const runsOf = (itemId: string) =>
  prisma.pagespeedRun.findMany({ where: { itemId }, orderBy: { executedAt: 'asc' } });

const overlaps = (a: Call, b: Call) => a.start < b.end && b.start < a.end;

beforeEach(async () => {
  await resetAll();
  q = await makeTestQueue();
  fetchCounter = 0;
});
afterEach(async () => {
  await worker?.close();
  worker = undefined;
  await destroyTestQueue(q);
});
afterAll(async () => {
  await resetAll();
  await prisma.$disconnect();
});

describe('collect worker', () => {
  it('collects BOTH strategies with 3 samples and stores the median of each', async () => {
    const { item } = await seedItem();
    await q.enqueueCron(item.id, new Date('2026-12-08T08:00:00.000Z'));
    await startWorker(fakeClient().client);
    await waitIdle();
    const runs = await runsOf(item.id);
    expect(runs.map((r) => [r.strategy, r.status, r.sampleCount])).toEqual(
      expect.arrayContaining([
        ['MOBILE', 'SUCCESS', 3],
        ['DESKTOP', 'SUCCESS', 3],
      ]),
    );
    expect(runs).toHaveLength(2);
    expect(runs.every((r) => r.scheduledFor?.toISOString() === '2026-12-08T08:00:00.000Z')).toBe(
      true,
    );
    const after = await prisma.monitoredItem.findUniqueOrThrow({ where: { id: item.id } });
    expect(after.lastStatus).toBe('SUCCESS');
    expect(after.lastRunAt).not.toBeNull();
    expect(await q.redis.zcard(pendingKey(q.name, item.id))).toBe(0);
    expect(await prisma.usageLog.count({ where: { projectId: item.projectId } })).toBe(6);
  });

  it('never runs two items of the same host at the same time', async () => {
    const a = (await seedItem({ url: 'https://a.test/x', strategy: 'MOBILE' })).item;
    const b = (await seedItem({ url: 'https://a.test/y', strategy: 'MOBILE' })).item;
    await q.enqueueCron(a.id, new Date('2026-12-08T08:00:00.000Z'));
    await q.enqueueCron(b.id, new Date('2026-12-08T08:00:00.000Z'));
    const fake = fakeClient({ delayMs: 30 });
    await startWorker(fake.client, { concurrency: 4, samplesPerRun: 2 });
    await waitIdle();
    expect(fake.calls).toHaveLength(4);
    const byA = fake.calls.filter((c) => c.url.includes('/x'));
    const byB = fake.calls.filter((c) => c.url.includes('/y'));
    for (const x of byA) for (const y of byB) expect(overlaps(x, y)).toBe(false);
  });

  it('runs different hosts in parallel', async () => {
    const a = (await seedItem({ url: 'https://a.test/', strategy: 'MOBILE' })).item;
    const b = (await seedItem({ url: 'https://b.test/', strategy: 'MOBILE' })).item;
    await q.enqueueCron(a.id, new Date('2026-12-08T08:00:00.000Z'));
    await q.enqueueCron(b.id, new Date('2026-12-08T08:00:00.000Z'));
    const fake = fakeClient({ delayMs: 150 });
    await startWorker(fake.client, { concurrency: 4, samplesPerRun: 1 });
    await waitIdle();
    const [x, y] = fake.calls;
    expect(x && y && overlaps(x, y)).toBe(true);
  });

  it('runs the jobs of one item in scheduledFor order', async () => {
    const { item } = await seedItem({ strategy: 'MOBILE' });
    await q.enqueueCron(item.id, new Date('2026-12-08T08:15:00.000Z'));
    await q.enqueueCron(item.id, new Date('2026-12-08T08:00:00.000Z'));
    await startWorker(fakeClient().client, { samplesPerRun: 1 });
    await waitIdle();
    const runs = await runsOf(item.id);
    expect(runs.map((r) => r.scheduledFor?.toISOString())).toEqual([
      '2026-12-08T08:00:00.000Z',
      '2026-12-08T08:15:00.000Z',
    ]);
  });

  it('a manual run goes ahead of the item pending ticks', async () => {
    const { item, user } = await seedItem({ strategy: 'MOBILE' });
    await q.enqueueCron(item.id, new Date('2026-12-08T08:00:00.000Z'));
    await q.enqueueCron(item.id, new Date('2026-12-08T08:15:00.000Z'));
    await q.enqueueManual(item.id, user.id);
    await startWorker(fakeClient().client, { samplesPerRun: 1 });
    await waitIdle();
    const runs = await runsOf(item.id);
    expect(runs.map((r) => r.triggerType)).toEqual(['MANUAL', 'CRON', 'CRON']);
    expect(await q.redis.get(manualKey(q.name, item.id))).toBeNull();
  });

  it('the site goes to the manual run first, then to the oldest tick, handed off at once', async () => {
    const at = (url: string) => seedItem({ url: `https://h.test/${url}`, strategy: 'MOBILE' });
    const x = (await at('x')).item;
    const a = (await at('a')).item;
    const b = (await at('b')).item;
    const { item: c, user } = await at('c');
    const fake = fakeClient({ delayMs: 1000 });
    await q.enqueueCron(x.id, new Date('2026-12-08T08:00:00.000Z'));
    // Long retry delay: only the hand-off on release can make the line move in time.
    await startWorker(fake.client, { samplesPerRun: 1, lockRetryDelayMs: () => 10_000 });
    await waitFor(async () => fake.calls.length === 1); // x holds the site
    await q.enqueueCron(a.id, new Date('2026-12-08T08:00:00.000Z'));
    await q.enqueueCron(b.id, new Date('2026-12-08T07:45:00.000Z'));
    await q.enqueueManual(c.id, user.id);
    await waitFor(async () => (await q.queue.getJobCountByTypes('delayed')) === 3);
    await waitIdle();
    expect(fake.calls.map((call) => new URL(call.url).pathname)).toEqual(['/x', '/c', '/b', '/a']);
  });

  it('a job that left the queue never blocks the line of its site', async () => {
    const { item } = await seedItem({ strategy: 'MOBILE' });
    await q.redis.zadd(hostLineKey(q.name, 'example.com'), 0, 'ghost-job');
    await q.enqueueCron(item.id, new Date('2026-12-08T08:00:00.000Z'));
    await startWorker(fakeClient().client, { samplesPerRun: 1 });
    await waitIdle();
    expect(await runsOf(item.id)).toHaveLength(1);
    expect(await q.redis.zcard(hostLineKey(q.name, 'example.com'))).toBe(0);
  });

  it('a busy host lock delays the job without consuming an attempt', async () => {
    const { item } = await seedItem({ strategy: 'MOBILE' });
    const lock = hostLockKey(q.name, 'example.com');
    await acquireLock(q.redis, lock, 'someone-else', 60_000);
    await q.enqueueCron(item.id, new Date('2026-12-08T08:00:00.000Z'));
    const jobId = cronJobId(item.id, new Date('2026-12-08T08:00:00.000Z'));
    await startWorker(fakeClient().client, { samplesPerRun: 1, lockRetryDelayMs: () => 50 });
    await waitFor(async () => (await q.queue.getJobState(jobId)) === 'delayed');
    expect((await q.queue.getJob(jobId))!.attemptsMade).toBe(0);
    await releaseLock(q.redis, lock, 'someone-else');
    await waitIdle();
    expect(await runsOf(item.id)).toHaveLength(1);
    expect((await q.queue.getJob(jobId))!.attemptsMade).toBe(1); // the completion itself
  });

  it('resumes from saved progress without repeating PSI calls', async () => {
    const { item } = await seedItem();
    const saved = [parsePsiResponse(psiResponse()), parsePsiResponse(psiResponse())];
    const data: CollectJobData = {
      itemId: item.id,
      trigger: 'CRON',
      userId: null,
      scheduledFor: '2026-12-08T08:00:00.000Z',
      progress: {
        MOBILE: { samples: [], failedSlots: 0, lastError: null, runId: 'already-stored' },
        DESKTOP: { samples: saved, failedSlots: 0, lastError: null },
      },
    };
    await q.queue.add('collect', data, { jobId: 'resume-job', priority: 10 });
    const fake = fakeClient();
    await startWorker(fake.client, { samplesPerRun: 3 });
    await waitIdle();
    expect(fake.calls.map((c) => c.strategy)).toEqual(['DESKTOP']);
    const runs = await runsOf(item.id);
    expect(runs.map((r) => [r.strategy, r.sampleCount])).toEqual([['DESKTOP', 3]]);
  });

  it('a transient PSI error retries the job, which then completes', async () => {
    const { item } = await seedItem({ strategy: 'MOBILE' });
    await q.enqueueCron(item.id, new Date('2026-12-08T08:00:00.000Z'));
    const fake = fakeClient({
      fail: (n) => (n === 1 ? new PsiError('Google PageSpeed retornou HTTP 429', 429) : null),
    });
    await startWorker(fake.client, { samplesPerRun: 1 });
    await waitIdle();
    const jobId = cronJobId(item.id, new Date('2026-12-08T08:00:00.000Z'));
    const job = await q.queue.getJob(jobId);
    expect(await job!.getState()).toBe('completed');
    expect(job!.attemptsMade).toBe(2); // one failed attempt + the completion
    expect(fake.calls).toHaveLength(2);
    const runs = await runsOf(item.id);
    expect(runs.map((r) => r.status)).toEqual(['SUCCESS']);
  });

  it('transient until the last attempt stores an ERROR run', async () => {
    const { item } = await seedItem({ strategy: 'MOBILE' });
    await q.enqueueCron(item.id, new Date('2026-12-08T08:00:00.000Z'));
    const fake = fakeClient({
      fail: () => new PsiError('Google PageSpeed retornou HTTP 429', 429),
    });
    await startWorker(fake.client, { samplesPerRun: 1 });
    await waitIdle();
    const runs = await runsOf(item.id);
    expect(runs).toHaveLength(1);
    expect(runs[0]).toMatchObject({ status: 'ERROR' });
    expect(runs[0]!.errorMessage).toContain('HTTP 429');
    expect(fake.calls).toHaveLength(3);
    const after = await prisma.monitoredItem.findUniqueOrThrow({ where: { id: item.id } });
    expect(after.lastStatus).toBe('ERROR');
  });

  it('deleted item: the job ends without runs; inactive item: cron dropped, manual runs', async () => {
    const gone = (await seedItem({ strategy: 'MOBILE' })).item;
    await q.enqueueCron(gone.id, new Date('2026-12-08T08:00:00.000Z'));
    await prisma.monitoredItem.delete({ where: { id: gone.id } });

    const off = await seedItem({ strategy: 'MOBILE', isActive: false, url: 'https://off.test/' });
    await q.enqueueCron(off.item.id, new Date('2026-12-08T08:00:00.000Z'));

    await startWorker(fakeClient().client, { samplesPerRun: 1 });
    await waitIdle();
    expect(await prisma.pagespeedRun.count()).toBe(0);
    expect(await q.redis.zcard(pendingKey(q.name, gone.id))).toBe(0);
    expect(await q.redis.zcard(pendingKey(q.name, off.item.id))).toBe(0);

    await q.enqueueManual(off.item.id, off.user.id);
    await waitIdle();
    const runs = await runsOf(off.item.id);
    expect(runs.map((r) => r.triggerType)).toEqual(['MANUAL']);
  });

  it('a private URL stores an ERROR run without calling PSI', async () => {
    const { item } = await seedItem();
    await q.enqueueCron(item.id, new Date('2026-12-08T08:00:00.000Z'));
    const fake = fakeClient();
    await startWorker(fake.client, {
      lookup: async () => [{ address: '10.0.0.1', family: 4 }],
    });
    await waitIdle();
    expect(fake.calls).toHaveLength(0);
    const runs = await runsOf(item.id);
    expect(runs).toHaveLength(2);
    for (const r of runs) {
      expect(r).toMatchObject({
        status: 'ERROR',
        errorMessage: 'A URL aponta para um endereço privado ou não permitido',
      });
    }
    const after = await prisma.monitoredItem.findUniqueOrThrow({ where: { id: item.id } });
    expect(after.lastStatus).toBe('ERROR');
  });

  it('a final internal failure marks the item ERROR and cleans the queue state', async () => {
    await destroyTestQueue(q);
    q = await makeTestQueue({ attempts: 1 });
    const { item, user } = await seedItem({ strategy: 'MOBILE' });
    await q.enqueueManual(item.id, user.id);
    const broken: PsiClient = {
      run: async () => {
        throw new TypeError('bug');
      },
    };
    await startWorker(broken, { samplesPerRun: 1 });
    await waitIdle();
    await waitFor(async () => {
      const it = await prisma.monitoredItem.findUniqueOrThrow({ where: { id: item.id } });
      return it.lastStatus === 'ERROR';
    });
    expect(await q.redis.zcard(pendingKey(q.name, item.id))).toBe(0);
    expect(await q.redis.get(manualKey(q.name, item.id))).toBeNull();
  });
});
