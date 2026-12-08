import { readFileSync } from 'node:fs';
import { afterAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { HttpError } from '../src/lib/http-error.js';
import { prisma } from '../src/lib/prisma.js';
import { createPsiClient } from '../src/services/pagespeed/client.js';
import { createRunner } from '../src/services/pagespeed/runner.js';
import { createUser, resetAll } from './support/helpers.js';

const fixture = readFileSync(new URL('./fixtures/psi-mobile.json', import.meta.url), 'utf8');
const publicLookup = async () => [{ address: '93.184.216.34', family: 4 }];

type Responder = (url: URL) => Response | Promise<Response>;

function makeRunner(responder: Responder, maxConcurrency = 2) {
  const urls: URL[] = [];
  const client = createPsiClient({
    apiKey: 'SECRET-KEY-123',
    timeoutMs: 1000,
    fetch: (async (u: string | URL | Request) => {
      const url = new URL(String(u));
      urls.push(url);
      return responder(url);
    }) as typeof fetch,
    sleep: async () => undefined,
    random: () => 0,
    logger: { warn: () => undefined },
  });
  return { runner: createRunner({ client, maxConcurrency, lookup: publicLookup }), urls };
}

async function seedItem(overrides: Record<string, unknown> = {}) {
  const user = await createUser();
  const project = await prisma.project.create({
    data: {
      name: 'P',
      slug: `p-${Math.random().toString(36).slice(2)}`,
      createdById: user.id,
      organizationId: user.organizationId,
    },
  });
  const item = await prisma.monitoredItem.create({
    data: {
      projectId: project.id,
      label: 'Home',
      url: 'https://example.com/',
      strategy: 'BOTH',
      cronExpression: '0 8 * * *',
      scheduleSummary: 'Todo dia às 08:00',
      ...overrides,
    },
  });
  return { user, project, item };
}

beforeEach(resetAll);
afterAll(resetAll);

describe('runner.runItem', () => {
  it('BOTH: stores normalized runs for MOBILE and DESKTOP, updates item and logs usage', async () => {
    const { runner } = makeRunner(() => new Response(fixture, { status: 200 }));
    const { user, project, item } = await seedItem();

    const runs = await runner.runItem(item.id, { trigger: 'MANUAL', userId: user.id });

    expect(runs.map((r) => r.strategy)).toEqual(['MOBILE', 'DESKTOP']);
    const stored = await prisma.pagespeedRun.findMany({
      where: { itemId: item.id },
      orderBy: { strategy: 'asc' },
    });
    expect(stored).toHaveLength(2);
    expect(stored[0]).toMatchObject({
      projectId: project.id,
      triggerType: 'MANUAL',
      status: 'SUCCESS',
      errorMessage: null,
      performanceScore: 67,
      accessibilityScore: 92,
      bestPracticesScore: 100,
      seoScore: 90,
      lcpMs: 3457,
      fcpMs: 1789,
      serverResponseMs: 312,
      speedIndexMs: 4121,
      tbtMs: 390,
      cls: 0.0123456,
      fieldInpMs: 212,
      cruxOverallCategory: 'AVERAGE',
      analyzedUrl: 'https://example.com/',
    });
    expect(stored[0]!.durationMs).toBeGreaterThanOrEqual(0);
    const opps = stored[0]!.opportunitiesJson as { id: string }[];
    expect(opps[0]!.id).toBe('unused-javascript');
    expect(JSON.stringify(stored[0]!.opportunitiesJson).length).toBeLessThan(2500); // no raw payload

    const after = await prisma.monitoredItem.findUniqueOrThrow({ where: { id: item.id } });
    expect(after.lastStatus).toBe('SUCCESS');
    expect(after.lastRunAt).not.toBeNull();

    const logs = await prisma.usageLog.findMany({ orderBy: { actionName: 'asc' } });
    expect(logs.map((l) => l.actionName)).toEqual([
      'runPagespeed:desktop:MANUAL',
      'runPagespeed:mobile:MANUAL',
    ]);
    expect(
      logs.every((l) => l.source === 'PAGESPEED_API' && l.success && l.statusCode === 200),
    ).toBe(true);
    expect(
      logs.every((l) => l.userId === user.id && l.projectId === project.id && l.latencyMs !== null),
    ).toBe(true);
  });

  it('single strategy item only calls that strategy; CRON log name', async () => {
    const { runner, urls } = makeRunner(() => new Response(fixture, { status: 200 }));
    const { item } = await seedItem({ strategy: 'MOBILE' });
    await runner.runItem(item.id, { trigger: 'CRON' });
    expect(urls.map((u) => u.searchParams.get('strategy'))).toEqual(['mobile']);
    const [log] = await prisma.usageLog.findMany();
    expect(log!.actionName).toBe('runPagespeed:mobile:CRON');
    expect(log!.userId).toBeNull();
  });

  it('records ERROR runs (no throw), one usage log per HTTP attempt, no key leak', async () => {
    const { runner } = makeRunner((url) =>
      url.searchParams.get('strategy') === 'mobile'
        ? new Response('{"error":{"message":"bad SECRET-KEY-123"}}', { status: 403 })
        : new Response(fixture, { status: 200 }),
    );
    const { item } = await seedItem();
    const runs = await runner.runItem(item.id, { trigger: 'MANUAL' });

    expect(runs.map((r) => r.status)).toEqual(['ERROR', 'SUCCESS']);
    expect(runs[0]!.errorMessage).toContain('403');
    expect(runs[0]!.errorMessage).not.toContain('SECRET-KEY-123');
    expect(runs[0]!.performanceScore).toBeNull();
    expect(runs[0]!.analyzedUrl).toBe('https://example.com/');
    expect(runs[1]!.analyzedUrl).toBe('https://example.com/');
    expect(
      (await prisma.monitoredItem.findUniqueOrThrow({ where: { id: item.id } })).lastStatus,
    ).toBe('ERROR');
    expect(await prisma.usageLog.count()).toBe(2);
    const failed = await prisma.usageLog.findFirstOrThrow({ where: { success: false } });
    expect(failed).toMatchObject({ statusCode: 403, actionName: 'runPagespeed:mobile:MANUAL' });
  });

  it('logs each retry attempt (429, 429, 200) as its own usage row', async () => {
    let n = 0;
    const { runner } = makeRunner(() =>
      ++n <= 2 ? new Response('{}', { status: 429 }) : new Response(fixture, { status: 200 }),
    );
    const { item } = await seedItem({ strategy: 'DESKTOP' });
    const [run] = await runner.runItem(item.id, { trigger: 'MANUAL' });
    expect(run!.status).toBe('SUCCESS');
    const logs = await prisma.usageLog.findMany({ orderBy: { createdAt: 'asc' } });
    expect(logs.map((l) => [l.statusCode, l.success])).toEqual([
      [429, false],
      [429, false],
      [200, true],
    ]);
  });

  it('network failures are logged with null statusCode and stored as ERROR', async () => {
    const { runner } = makeRunner(() => {
      throw new TypeError('fetch failed');
    });
    const { item } = await seedItem({ strategy: 'MOBILE' });
    const [run] = await runner.runItem(item.id, { trigger: 'CRON' });
    expect(run!.status).toBe('ERROR');
    const logs = await prisma.usageLog.findMany();
    expect(logs).toHaveLength(4);
    expect(logs.every((l) => l.statusCode === null && !l.success)).toBe(true);
  });

  it('rejects private URLs with 400 before any Google call or DB state change', async () => {
    const { runner, urls } = makeRunner(() => new Response(fixture, { status: 200 }));
    for (const url of ['http://localhost:3000', 'http://127.0.0.1', 'http://192.168.0.10/x']) {
      const { item } = await seedItem({ url });
      await expect(runner.runItem(item.id, { trigger: 'MANUAL' })).rejects.toMatchObject({
        statusCode: 400,
      });
      expect(
        (await prisma.monitoredItem.findUniqueOrThrow({ where: { id: item.id } })).lastStatus,
      ).toBeNull();
    }
    expect(urls).toHaveLength(0);
    expect(await prisma.usageLog.count()).toBe(0);
    expect(await prisma.pagespeedRun.count()).toBe(0);
  });

  it('re-checks DNS: hostname resolving to a private IP is rejected', async () => {
    const client = createPsiClient({
      timeoutMs: 1000,
      fetch: (async () => new Response(fixture)) as typeof fetch,
      logger: { warn() {} },
    });
    const runner = createRunner({
      client,
      maxConcurrency: 1,
      lookup: async () => [{ address: '10.0.0.7', family: 4 }],
    });
    const { item } = await seedItem();
    await expect(runner.runItem(item.id, { trigger: 'MANUAL' })).rejects.toMatchObject({
      statusCode: 400,
    });
  });

  describe('CRON pre-check failure leaves a trace', () => {
    const cases: [string, Parameters<typeof createRunner>[0]['lookup'], string][] = [
      [
        'DNS failure',
        async () => {
          throw new Error('ENOTFOUND');
        },
        'Não foi possível resolver o host da URL',
      ],
      [
        'private IP',
        async () => [{ address: '10.0.0.7', family: 4 }],
        'A URL aponta para um endereço privado ou não permitido',
      ],
    ];
    for (const [name, lookup, message] of cases) {
      it(`${name}: ERROR run per strategy, item ERROR, no Google call or usage log`, async () => {
        const urls: URL[] = [];
        const client = createPsiClient({
          timeoutMs: 1000,
          fetch: (async (u: string | URL | Request) => {
            urls.push(new URL(String(u)));
            return new Response(fixture);
          }) as typeof fetch,
          logger: { warn() {} },
        });
        const runner = createRunner({ client, maxConcurrency: 1, lookup });
        const { item } = await seedItem();
        const runs = await runner.runItem(item.id, { trigger: 'CRON' });
        expect(runs.map((r) => r.strategy).sort()).toEqual(['DESKTOP', 'MOBILE']);
        const rows = await prisma.pagespeedRun.findMany({ where: { itemId: item.id } });
        expect(rows).toHaveLength(2);
        expect(
          rows.every(
            (r) =>
              r.status === 'ERROR' &&
              r.triggerType === 'CRON' &&
              r.durationMs === 0 &&
              r.errorMessage === message &&
              r.analyzedUrl === 'https://example.com/',
          ),
        ).toBe(true);
        const row = await prisma.monitoredItem.findUniqueOrThrow({ where: { id: item.id } });
        expect(row.lastStatus).toBe('ERROR');
        expect(row.lastRunAt).not.toBeNull();
        expect(urls).toHaveLength(0);
        expect(await prisma.usageLog.count()).toBe(0);
      });
    }

    it('single-strategy item records one run; MANUAL still throws 400 without state change', async () => {
      const runner = createRunner({
        client: createPsiClient({ timeoutMs: 1000, logger: { warn() {} } }),
        maxConcurrency: 1,
        lookup: async () => [{ address: '10.0.0.7', family: 4 }],
      });
      const { item } = await seedItem({ strategy: 'DESKTOP' });
      await expect(runner.runItem(item.id, { trigger: 'MANUAL' })).rejects.toMatchObject({
        statusCode: 400,
      });
      expect(await prisma.pagespeedRun.count()).toBe(0);
      await runner.runItem(item.id, { trigger: 'CRON' });
      const rows = await prisma.pagespeedRun.findMany();
      expect(rows.map((r) => r.strategy)).toEqual(['DESKTOP']);
    });
  });

  it('404 for unknown item', async () => {
    const { runner } = makeRunner(() => new Response(fixture));
    await expect(runner.runItem('nope', { trigger: 'MANUAL' })).rejects.toMatchObject({
      statusCode: 404,
    });
  });

  it('409 when the same item+strategy is already running; lock released afterwards', async () => {
    let release!: () => void;
    const gate = new Promise<void>((r) => (release = r));
    let calls = 0;
    let markStarted!: () => void;
    const started = new Promise<void>((r) => (markStarted = r));
    const { runner } = makeRunner(async () => {
      calls++;
      markStarted();
      await gate;
      return new Response(fixture, { status: 200 });
    });
    const { item } = await seedItem({ strategy: 'MOBILE' });
    const first = runner.runItem(item.id, { trigger: 'MANUAL' });
    await started; // deterministic: Google call is in flight
    const err = await runner.runItem(item.id, { trigger: 'CRON' }).catch((e) => e);
    expect(err).toBeInstanceOf(HttpError);
    expect(err).toMatchObject({ statusCode: 409, message: 'Execução já em andamento' });
    expect(
      (await prisma.monitoredItem.findUniqueOrThrow({ where: { id: item.id } })).lastStatus,
    ).toBe('RUNNING');
    release();
    await first;
    expect(calls).toBe(1);
    await expect(runner.runItem(item.id, { trigger: 'MANUAL' })).resolves.toHaveLength(1);
  });

  it('limits simultaneous Google calls to maxConcurrency', async () => {
    let active = 0;
    let peak = 0;
    const { runner } = makeRunner(async () => {
      active++;
      peak = Math.max(peak, active);
      await new Promise((r) => setTimeout(r, 40));
      active--;
      return new Response(fixture, { status: 200 });
    }, 2);
    const { project } = await seedItem();
    const extra = await Promise.all(
      [1, 2, 3, 4].map((i) =>
        prisma.monitoredItem.create({
          data: {
            projectId: project.id,
            label: `i${i}`,
            url: `https://example.com/${i}`,
            strategy: 'MOBILE',
            cronExpression: '* * * * *',
            scheduleSummary: 'x',
          },
        }),
      ),
    );
    const results = await Promise.all(
      extra.map((it) => runner.runItem(it.id, { trigger: 'CRON' })),
    );
    expect(results.every((r) => r[0]!.status === 'SUCCESS')).toBe(true);
    expect(peak).toBe(2);
  });

  it('BOTH run conflicts (409) when only one strategy key is held', async () => {
    let release!: () => void;
    const gate = new Promise<void>((r) => (release = r));
    let markStarted!: () => void;
    const started = new Promise<void>((r) => (markStarted = r));
    const { runner } = makeRunner(async () => {
      markStarted();
      await gate;
      return new Response(fixture, { status: 200 });
    });
    const { item } = await seedItem({ strategy: 'BOTH' });
    const first = runner.runItem(item.id, { trigger: 'MANUAL' }); // holds MOBILE (then DESKTOP)
    await started;
    await expect(runner.runItem(item.id, { trigger: 'CRON' })).rejects.toMatchObject({
      statusCode: 409,
    });
    release();
    await first;
  });

  it('does not leave the item RUNNING when the final item update fails', async () => {
    const { runner } = makeRunner(() => new Response(fixture, { status: 200 }));
    const { item } = await seedItem({ strategy: 'MOBILE' });
    const original = prisma.monitoredItem.update.bind(prisma.monitoredItem);
    // (mockRestore breaks Prisma's lazy delegates, so the spy is reset to pass-through instead)
    const spy = vi.spyOn(prisma.monitoredItem, 'update').mockImplementation(((args: {
      data: { lastStatus?: string };
    }) => {
      if (args.data.lastStatus === 'SUCCESS') return Promise.reject(new Error('db down'));
      return (original as (a: unknown) => unknown)(args);
    }) as never);
    await expect(runner.runItem(item.id, { trigger: 'MANUAL' })).rejects.toThrow('db down');
    spy.mockImplementation(original as never);
    const after = await prisma.monitoredItem.findUniqueOrThrow({ where: { id: item.id } });
    expect(after.lastStatus).toBe('ERROR');
  });

  it('a failing usage_logs insert does not fail or downgrade the run', async () => {
    const errors: string[] = [];
    const client = createPsiClient({
      timeoutMs: 1000,
      fetch: (async () => new Response(fixture, { status: 200 })) as typeof fetch,
      sleep: async () => undefined,
      logger: { warn() {} },
    });
    const runner = createRunner({
      client,
      maxConcurrency: 1,
      lookup: publicLookup,
      logger: { error: (m) => void errors.push(m) },
    });
    const { item } = await seedItem({ strategy: 'MOBILE' });
    const originalCreate = prisma.usageLog.create.bind(prisma.usageLog);
    const spy = vi.spyOn(prisma.usageLog, 'create').mockRejectedValue(new Error('insert failed'));
    const [run] = await runner.runItem(item.id, { trigger: 'MANUAL' });
    spy.mockImplementation(originalCreate as never);
    expect(run!.status).toBe('SUCCESS');
    expect(errors[0]).toContain('usage_logs insert failed');
    expect(errors[0]).toContain(item.id);
  });

  it('passes the validated (normalized) URL to the client and logs unexpected errors', async () => {
    const errors: string[] = [];
    const seen: string[] = [];
    const client = {
      run: async (url: string) => {
        seen.push(url);
        throw new Error('boom');
      },
    };
    const runner = createRunner({
      client,
      maxConcurrency: 1,
      lookup: publicLookup,
      logger: { error: (m) => void errors.push(m) },
    });
    const { item } = await seedItem({ strategy: 'MOBILE', url: 'https://EXAMPLE.com' });
    const [run] = await runner.runItem(item.id, { trigger: 'MANUAL' });
    expect(seen).toEqual(['https://example.com/']);
    expect(run!.status).toBe('ERROR');
    expect(errors[0]).toContain('boom');
  });
});
