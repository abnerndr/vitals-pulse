import { readFileSync } from 'node:fs';
import cron from 'node-cron';
import type { FastifyInstance } from 'fastify';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { buildApp } from '../src/app.js';
import { prisma } from '../src/lib/prisma.js';
import { resolveReportWindow } from '../src/services/report.js';
import { createPsiClient } from '../src/services/pagespeed/client.js';
import { createRunner } from '../src/services/pagespeed/runner.js';
import { createScheduler, sweepStaleRunning } from '../src/services/scheduler.js';
import { createUser, loginCookie, resetAll } from './support/helpers.js';

const fixture = readFileSync(new URL('./fixtures/psi-mobile.json', import.meta.url), 'utf8');
const publicLookup = async (host: string) =>
  host === 'internal.example.com'
    ? [{ address: '10.0.0.5', family: 4 }]
    : [{ address: '93.184.216.34', family: 4 }];

let release: (() => void) | undefined;
let gate: Promise<void> | undefined; // when set, PSI responses wait for release()

const client = createPsiClient({
  apiKey: 'k',
  timeoutMs: 1000,
  fetch: (async () => {
    if (gate) await gate;
    return new Response(fixture, { status: 200 });
  }) as typeof fetch,
  sleep: async () => undefined,
  random: () => 0,
  logger: { warn: () => undefined },
});
const runner = createRunner({ client, maxConcurrency: 2, lookup: publicLookup });

describe('items API', () => {
  let app: FastifyInstance;
  let cookie: string;
  let slug: string;
  const scheduler = createScheduler({
    runItem: (id, o) => runner.runItem(id, o),
    logger: { info: () => undefined, error: () => undefined },
  });

  beforeAll(async () => {
    app = await buildApp({
      logger: false,
      loginRateLimitMax: 1000,
      scheduler,
      runner,
      lookup: publicLookup,
    });
    await app.ready();
  });
  beforeEach(async () => {
    await resetAll();
    const user = await createUser({ email: 'm@example.com', role: 'MEMBER' });
    cookie = await loginCookie(app, 'm@example.com');
    slug = (
      await prisma.project.create({
        data: {
          name: 'P',
          slug: 'proj',
          createdById: user.id,
          organizationId: user.organizationId,
        },
      })
    ).slug;
  });
  afterEach(() => {
    scheduler.stopAll();
    gate = undefined;
  });
  afterAll(async () => {
    await resetAll();
    await app.close();
    await prisma.$disconnect();
  });

  const call = (
    method: 'GET' | 'POST' | 'PATCH' | 'DELETE',
    url: string,
    payload?: Record<string, unknown>,
    c: string | undefined = cookie,
  ) => app.inject({ method, url, headers: c ? { cookie: c } : {}, payload });

  const valid = {
    label: 'Home',
    url: 'https://example.com/',
    strategy: 'BOTH',
    cronExpression: '30 8 * * 1,3,5',
  };
  const create = async (extra: Record<string, unknown> = {}) => {
    const res = await call('POST', `/api/projects/${slug}/items`, { ...valid, ...extra });
    return { res, item: res.json().item };
  };

  it('requires auth on every route', async () => {
    for (const [m, u] of [
      ['GET', `/api/projects/${slug}/items`],
      ['POST', `/api/projects/${slug}/items`],
      ['PATCH', '/api/items/x'],
      ['DELETE', '/api/items/x'],
      ['POST', '/api/items/x/run'],
      ['GET', '/api/items/x/runs'],
      ['GET', '/api/items/x/report?range=day'],
      ['GET', `/api/projects/${slug}/report?range=last-month`],
      ['GET', '/api/cron/preview?expression=0%208%20*%20*%20*'],
    ] as const) {
      expect((await call(m, u, undefined, '')).statusCode).toBe(401);
    }
  });

  describe('create', () => {
    it('creates, computes summary/nextRunAt and schedules immediately', async () => {
      const before = cron.getTasks().size;
      const { res, item } = await create();
      expect(res.statusCode).toBe(201);
      expect(item).toMatchObject({
        label: 'Home',
        timezone: 'America/Sao_Paulo',
        isActive: true,
        scheduleSummary: 'Seg, Qua, Sex às 08:30 (America/Sao_Paulo)',
        latestRuns: { MOBILE: null, DESKTOP: null },
      });
      expect(Date.parse(item.nextRunAt)).toBeGreaterThan(Date.now());
      expect(scheduler.has(item.id)).toBe(true);
      expect(cron.getTasks().size).toBe(before + 1);
    });

    it('inactive item is stored but not scheduled, nextRunAt null', async () => {
      const { item } = await create({ isActive: false });
      expect(scheduler.has(item.id)).toBe(false);
      expect(item.nextRunAt).toBeNull();
    });

    it('400 on private URL (SSRF), including DNS-resolved private host', async () => {
      expect((await create({ url: 'http://127.0.0.1/' })).res.statusCode).toBe(400);
      expect((await create({ url: 'https://internal.example.com/' })).res.statusCode).toBe(400);
      expect(await prisma.monitoredItem.count()).toBe(0);
      expect(scheduler.size).toBe(0);
    });

    it('400 when consecutive runs are less than 15 minutes apart', async () => {
      for (const cronExpression of ['* * * * *', '*/5 * * * *', '0,10 * * * *']) {
        const { res } = await create({ cronExpression });
        expect(res.statusCode).toBe(400);
        expect(res.json().error).toBe('O intervalo mínimo entre execuções é de 15 minutos');
      }
      expect((await create({ cronExpression: '*/15 * * * *' })).res.statusCode).toBe(201);
    });

    it('400 on invalid cron or timezone; 404 on unknown project', async () => {
      expect((await create({ cronExpression: '99 * * * *' })).res.statusCode).toBe(400);
      expect((await create({ cronExpression: 'not cron' })).res.statusCode).toBe(400);
      expect((await create({ timezone: 'Mars/Base' })).res.statusCode).toBe(400);
      expect((await call('POST', '/api/projects/nope/items', valid)).statusCode).toBe(404);
    });
  });

  describe('list', () => {
    it('returns items with the latest run per strategy', async () => {
      const { item } = await create();
      const base = {
        itemId: item.id,
        projectId: item.projectId,
        triggerType: 'CRON' as const,
      };
      await prisma.pagespeedRun.createMany({
        data: [
          {
            ...base,
            strategy: 'MOBILE',
            status: 'SUCCESS',
            performanceScore: 50,
            executedAt: new Date('2026-01-01'),
          },
          {
            ...base,
            strategy: 'MOBILE',
            status: 'SUCCESS',
            performanceScore: 80,
            executedAt: new Date('2026-01-02'),
          },
          {
            ...base,
            strategy: 'DESKTOP',
            status: 'ERROR',
            errorMessage: 'x',
            executedAt: new Date('2026-01-02'),
          },
        ],
      });
      const res = await call('GET', `/api/projects/${slug}/items`);
      expect(res.statusCode).toBe(200);
      const [it] = res.json().items;
      expect(it.latestRuns.MOBILE).toMatchObject({ status: 'SUCCESS', performanceScore: 80 });
      expect(it.latestRuns.DESKTOP).toMatchObject({ status: 'ERROR', performanceScore: null });
      expect((await call('GET', '/api/projects/nope/items')).statusCode).toBe(404);
    });
  });

  describe('update / delete', () => {
    it('editing the cron reschedules and refreshes the summary', async () => {
      const { item } = await create();
      const res = await call('PATCH', `/api/items/${item.id}`, { cronExpression: '0 */6 * * *' });
      expect(res.statusCode).toBe(200);
      expect(res.json().item.scheduleSummary).toBe('A cada 6 horas');
      expect(scheduler.size).toBe(1);
      expect(scheduler.getJob(item.id)!.getPattern()).toBe('0 */6 * * *');
    });

    it('pausing removes the job and clears nextRunAt; resuming schedules again', async () => {
      const { item } = await create();
      const paused = await call('PATCH', `/api/items/${item.id}`, { isActive: false });
      expect(paused.json().item.nextRunAt).toBeNull();
      expect(scheduler.has(item.id)).toBe(false);
      const resumed = await call('PATCH', `/api/items/${item.id}`, { isActive: true });
      expect(resumed.json().item.nextRunAt).not.toBeNull();
      expect(scheduler.has(item.id)).toBe(true);
    });

    it('400 on invalid cron / SSRF url / empty body; 404 unknown', async () => {
      const { item } = await create();
      const tooFast = await call('PATCH', `/api/items/${item.id}`, {
        cronExpression: '*/10 * * * *',
      });
      expect(tooFast.statusCode).toBe(400);
      expect(tooFast.json().error).toContain('15 minutos');
      expect(
        (await call('PATCH', `/api/items/${item.id}`, { cronExpression: '99 * * * *' })).statusCode,
      ).toBe(400);
      expect(
        (await call('PATCH', `/api/items/${item.id}`, { url: 'http://localhost/' })).statusCode,
      ).toBe(400);
      expect((await call('PATCH', `/api/items/${item.id}`, {})).statusCode).toBe(400);
      expect((await call('PATCH', '/api/items/nope', { label: 'x' })).statusCode).toBe(404);
      expect(scheduler.getJob(item.id)!.getPattern()).toBe('30 8 * * 1,3,5');
    });

    it('delete removes the job and the row (runs cascade)', async () => {
      const { item } = await create();
      expect((await call('DELETE', `/api/items/${item.id}`)).statusCode).toBe(204);
      expect(scheduler.has(item.id)).toBe(false);
      expect(await prisma.monitoredItem.count()).toBe(0);
      expect((await call('DELETE', `/api/items/${item.id}`)).statusCode).toBe(404);
    });
  });

  describe('manual run', () => {
    it('202 RUNNING immediately, 409 while running, then completes in background', async () => {
      const { item } = await create();
      gate = new Promise<void>((r) => (release = r));
      const first = await call('POST', `/api/items/${item.id}/run`);
      expect(first.statusCode).toBe(202);
      expect(first.json()).toEqual({ status: 'RUNNING' });

      // lock held and RUNNING persisted by the time the 202 arrives (no polling needed)
      const row = await prisma.monitoredItem.findUniqueOrThrow({ where: { id: item.id } });
      expect(row.lastStatus).toBe('RUNNING');
      expect((await call('POST', `/api/items/${item.id}/run`)).statusCode).toBe(409);

      release!();
      await vi.waitFor(async () => {
        const row = await prisma.monitoredItem.findUniqueOrThrow({ where: { id: item.id } });
        expect(row.lastStatus).toBe('SUCCESS');
      });
      expect(await prisma.pagespeedRun.count({ where: { itemId: item.id } })).toBe(2);
    });

    it('two concurrent POST /run: exactly one 202 and one 409', async () => {
      const { item } = await create();
      gate = new Promise<void>((r) => (release = r));
      const [a, b] = await Promise.all([
        call('POST', `/api/items/${item.id}/run`),
        call('POST', `/api/items/${item.id}/run`),
      ]);
      expect([a.statusCode, b.statusCode].sort()).toEqual([202, 409]);
      release!();
      await vi.waitFor(async () => {
        const row = await prisma.monitoredItem.findUniqueOrThrow({ where: { id: item.id } });
        expect(row.lastStatus).toBe('SUCCESS');
      });
    });

    it('404 unknown item; 400 when the stored URL became private', async () => {
      expect((await call('POST', '/api/items/nope/run')).statusCode).toBe(404);
      const { item } = await create();
      await prisma.monitoredItem.update({
        where: { id: item.id },
        data: { url: 'http://10.0.0.1/' },
      });
      expect((await call('POST', `/api/items/${item.id}/run`)).statusCode).toBe(400);
    });
  });

  describe('project deletion', () => {
    it('removes the cron jobs of the deleted project items', async () => {
      const { item } = await create();
      const { item: other } = await create({ label: 'B' });
      expect(scheduler.size).toBe(2);
      expect((await call('DELETE', `/api/projects/${slug}`)).statusCode).toBe(204);
      expect(scheduler.has(item.id)).toBe(false);
      expect(scheduler.has(other.id)).toBe(false);
    });
  });

  describe('runs history', () => {
    it('lists newest first with opportunities, filters by strategy/period and caps limit', async () => {
      const { item } = await create();
      const base = {
        itemId: item.id,
        projectId: item.projectId,
        triggerType: 'MANUAL' as const,
        status: 'SUCCESS' as const,
      };
      const now = Date.now();
      await prisma.pagespeedRun.createMany({
        data: [
          {
            ...base,
            strategy: 'MOBILE',
            performanceScore: 1,
            executedAt: new Date(now - 3 * 86400e3),
            opportunitiesJson: [{ id: 'a', title: 'T' }],
          },
          {
            ...base,
            strategy: 'DESKTOP',
            performanceScore: 2,
            executedAt: new Date(now - 2 * 86400e3),
          },
          {
            ...base,
            strategy: 'MOBILE',
            performanceScore: 3,
            executedAt: new Date(now - 1 * 86400e3),
          },
          {
            ...base,
            strategy: 'MOBILE',
            performanceScore: 4,
            executedAt: new Date(now - 40 * 86400e3),
          },
        ],
      });
      const all = (await call('GET', `/api/items/${item.id}/runs`)).json().runs;
      expect(all.map((r: { performanceScore: number }) => r.performanceScore)).toEqual([3, 2, 1]); // 30d default
      expect(all[2].opportunities).toEqual([{ id: 'a', title: 'T' }]);
      expect(all[0].opportunities).toBeNull();

      const mobile = (
        await call('GET', `/api/items/${item.id}/runs?strategy=mobile&period=90d`)
      ).json().runs;
      expect(mobile).toHaveLength(3);
      expect((await call('GET', `/api/items/${item.id}/runs?limit=1`)).json().runs).toHaveLength(1);
      expect((await call('GET', `/api/items/${item.id}/runs?limit=201`)).statusCode).toBe(400);
      expect((await call('GET', '/api/items/nope/runs')).statusCode).toBe(404);
    });
  });

  describe('metrics report', () => {
    it('downloads the day and the previous month as HTML, with the PageSpeed link', async () => {
      const { item } = await create({ label: 'Home <x>' });
      const today = await resolveReportWindow('day');
      const lastMonth = await resolveReportWindow('last-month');
      const mid = (start: Date, end: Date) => new Date((start.getTime() + end.getTime()) / 2);
      const base = {
        itemId: item.id,
        projectId: item.projectId,
        triggerType: 'MANUAL' as const,
      };
      await prisma.pagespeedRun.create({
        data: {
          ...base,
          strategy: 'MOBILE',
          status: 'SUCCESS',
          analyzedUrl: 'https://example.com/hoje',
          performanceScore: 80,
          opportunitiesJson: [{ id: 'unused-javascript', title: 'JS <script>' }],
          executedAt: mid(today.start, today.end),
        },
      });
      await prisma.pagespeedRun.create({
        data: {
          ...base,
          strategy: 'DESKTOP',
          triggerType: 'CRON',
          status: 'ERROR',
          errorMessage: 'falhou',
          analyzedUrl: 'https://example.com/mes',
          executedAt: mid(lastMonth.start, lastMonth.end),
        },
      });

      const day = await call('GET', `/api/items/${item.id}/report?range=day`);
      expect(day.statusCode).toBe(200);
      expect(String(day.headers['content-type'])).toContain('text/html');
      expect(String(day.headers['content-disposition'])).toContain('dia.html');
      expect(day.body).toContain('https://pagespeed.web.dev/analysis');
      expect(day.body).toContain('example.com%2Fhoje');
      expect(day.body).toContain('form_factor=mobile');
      expect(day.body).not.toContain('example.com%2Fmes');
      expect(day.body).toContain('JS &lt;script&gt;');
      expect(day.body).toContain('Home &lt;x&gt;');
      expect(day.body).not.toContain('<script>');

      const month = await call('GET', `/api/projects/${slug}/report?range=last-month`);
      expect(month.statusCode).toBe(200);
      expect(String(month.headers['content-disposition'])).toContain('ultimo-mes.html');
      expect(month.body).toContain('example.com%2Fmes');
      expect(month.body).toContain('form_factor=desktop');
      expect(month.body).not.toContain('example.com%2Fhoje');
      expect(month.body).toContain('falhou');

      expect((await call('GET', `/api/items/${item.id}/report`)).statusCode).toBe(400);
      expect((await call('GET', '/api/items/nope/report?range=day')).statusCode).toBe(404);
      expect((await call('GET', '/api/projects/nope/report?range=last-month')).statusCode).toBe(
        404,
      );
    });
  });

  describe('cron preview', () => {
    const preview = (expression: string, timezone?: string) =>
      call(
        'GET',
        `/api/cron/preview?expression=${encodeURIComponent(expression)}${timezone ? `&timezone=${encodeURIComponent(timezone)}` : ''}`,
      );

    it('returns summary and 3 upcoming ISO runs', async () => {
      const res = await preview('30 8 * * 1,3,5');
      expect(res.statusCode).toBe(200);
      const body = res.json();
      expect(body.valid).toBe(true);
      expect(body.summary).toBe('Seg, Qua, Sex às 08:30 (America/Sao_Paulo)');
      expect(body.nextRuns).toHaveLength(3);
      expect(new Date(body.nextRuns[0]).toISOString()).toBe(body.nextRuns[0]);
    });

    it('rejects schedules with runs less than 15 minutes apart (valid:false)', async () => {
      const res = await preview('*/5 * * * *');
      expect(res.statusCode).toBe(400);
      expect(res.json()).toEqual({
        valid: false,
        error: 'O intervalo mínimo entre execuções é de 15 minutos',
      });
      expect((await preview('*/15 * * * *')).statusCode).toBe(200);
    });

    it('honours the timezone and rejects invalid input with 400 + message', async () => {
      const utc = (await preview('0 8 * * *', 'UTC')).json();
      expect(utc.nextRuns[0].slice(11, 16)).toBe('08:00');
      const bad = await preview('99 * * * *');
      expect(bad.statusCode).toBe(400);
      expect(bad.json()).toMatchObject({ valid: false, error: expect.any(String) });
      expect((await preview('0 8 * * *', 'Mars/Base')).statusCode).toBe(400);
      expect((await call('GET', '/api/cron/preview')).statusCode).toBe(400);
    });
  });
});

describe('sweepStaleRunning', () => {
  beforeEach(resetAll);
  afterAll(resetAll);
  it('turns RUNNING items into ERROR and leaves others', async () => {
    const user = await createUser();
    const project = await prisma.project.create({
      data: { name: 'P', slug: 'sw', createdById: user.id, organizationId: user.organizationId },
    });
    const mk = (lastStatus: 'RUNNING' | 'SUCCESS') =>
      prisma.monitoredItem.create({
        data: {
          projectId: project.id,
          label: 'x',
          url: 'https://example.com',
          cronExpression: '0 8 * * *',
          scheduleSummary: 's',
          lastStatus,
        },
      });
    const a = await mk('RUNNING');
    const b = await mk('SUCCESS');
    const before = Date.now();
    expect(await sweepStaleRunning()).toBe(1);
    const swept = await prisma.monitoredItem.findUniqueOrThrow({ where: { id: a.id } });
    expect(swept.lastStatus).toBe('ERROR');
    expect(swept.lastRunAt!.getTime()).toBeGreaterThanOrEqual(before);
    const untouched = await prisma.monitoredItem.findUniqueOrThrow({ where: { id: b.id } });
    expect(untouched.lastStatus).toBe('SUCCESS');
    expect(untouched.lastRunAt).toBeNull();
  });
});
