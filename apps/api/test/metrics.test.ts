import type { FastifyInstance } from 'fastify';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { prisma } from '../src/lib/prisma.js';
import { granularityFor, resolveRange } from '../src/services/metrics.js';
import { createUser, loginCookie, makeApp, resetAll } from './support/helpers.js';

const DAY = 86400e3;
const daysAgo = (n: number) => new Date(Date.now() - n * DAY);

describe('resolveRange / granularity', () => {
  it('presets cover N local days ending tomorrow-midnight, with an equal previous period', async () => {
    const r = await resolveRange('7d');
    expect(r.end.getTime()).toBeGreaterThan(Date.now());
    expect(r.end.getTime() - Date.now()).toBeLessThanOrEqual(DAY + 3600e3);
    expect(Math.round((r.end.getTime() - r.start.getTime()) / DAY)).toBe(7);
    expect(r.previousEnd).toEqual(r.start);
    expect(Math.round((r.start.getTime() - r.previousStart.getTime()) / DAY)).toBe(7);
  });

  it('custom date-only range is local-midnight based, end inclusive', async () => {
    const r = await resolveRange('custom', '2026-03-01', '2026-03-10');
    expect(r.start.toISOString()).toBe('2026-03-01T03:00:00.000Z'); // BRT = UTC-3
    expect(r.end.toISOString()).toBe('2026-03-11T03:00:00.000Z');
    expect(r.previousEnd).toEqual(r.start);
    expect(r.previousStart.toISOString()).toBe('2026-02-19T03:00:00.000Z'); // 10 days before
  });

  it('granularity: day <=31d, week <=180d, month beyond', async () => {
    expect(granularityFor(await resolveRange('7d'))).toBe('day');
    expect(granularityFor(await resolveRange('30d'))).toBe('day');
    expect(granularityFor(await resolveRange('90d'))).toBe('week');
    expect(granularityFor(await resolveRange('180d'))).toBe('week');
    expect(granularityFor(await resolveRange('365d'))).toBe('month');
  });
});

describe('GET /api/projects/:slug/metrics', () => {
  let app: FastifyInstance;
  let cookie: string;
  let projectId: string;
  let itemA: string;
  let itemB: string;

  beforeAll(async () => {
    app = await makeApp();
  });
  beforeEach(async () => {
    await resetAll();
    const user = await createUser({ email: 'm@example.com' });
    cookie = await loginCookie(app, 'm@example.com');
    const project = await prisma.project.create({
      data: { name: 'P', slug: 'proj', createdById: user.id, organizationId: user.organizationId },
    });
    projectId = project.id;
    const mk = (label: string, url: string) =>
      prisma.monitoredItem.create({
        data: { projectId, label, url, cronExpression: '0 8 * * *', scheduleSummary: 's' },
      });
    itemA = (await mk('A', 'https://a.example.com')).id;
    itemB = (await mk('B', 'https://b.example.com')).id;
  });
  afterAll(async () => {
    await resetAll();
    await app.close();
    await prisma.$disconnect();
  });

  const run = (
    itemId: string,
    strategy: 'MOBILE' | 'DESKTOP',
    perf: number | null,
    executedAt: Date,
    extra: Record<string, unknown> = {},
  ) =>
    prisma.pagespeedRun.create({
      data: {
        itemId,
        projectId,
        strategy,
        triggerType: 'CRON',
        status: perf === null ? 'ERROR' : 'SUCCESS',
        performanceScore: perf,
        executedAt,
        ...extra,
      },
    });
  const get = (qs = '', c: string | undefined = cookie) =>
    app.inject({
      method: 'GET',
      url: `/api/projects/proj/metrics${qs}`,
      headers: c ? { cookie: c } : {},
    });

  it('401 / 404 / 400 guards', async () => {
    expect((await get('', '')).statusCode).toBe(401);
    expect(
      (await app.inject({ method: 'GET', url: '/api/projects/nope/metrics', headers: { cookie } }))
        .statusCode,
    ).toBe(404);
    expect((await get('?period=bogus')).statusCode).toBe(400);
    expect((await get('?period=custom')).statusCode).toBe(400);
    expect((await get('?itemId=unknown')).statusCode).toBe(400);
    // item of another project
    const owner = await prisma.user.findFirstOrThrow();
    const other = await prisma.project.create({
      data: {
        name: 'O',
        slug: 'other',
        createdById: owner.id,
        organizationId: owner.organizationId,
      },
    });
    const foreign = await prisma.monitoredItem.create({
      data: {
        projectId: other.id,
        label: 'F',
        url: 'https://f.example.com',
        cronExpression: '0 8 * * *',
        scheduleSummary: 's',
      },
    });
    expect((await get(`?itemId=${foreign.id}`)).statusCode).toBe(400);
  });

  it('empty project: nulls, zero runs, empty series', async () => {
    const body = (await get()).json();
    expect(body.runsCount).toBe(0);
    expect(body.current.performance).toBeNull();
    expect(body.delta.performance).toBeNull();
    expect(body.series).toEqual([]);
    expect(body.byItem.map((i: { itemId: string; runsCount: number }) => i.runsCount)).toEqual([
      0, 0,
    ]);
  });

  it('averages SUCCESS runs only, computes delta vs previous period', async () => {
    // current 7d window
    await run(itemA, 'MOBILE', 60, daysAgo(1), { lcpMs: 2000, cls: 0.1, fieldInpMs: 200 });
    await run(itemA, 'MOBILE', 80, daysAgo(2), { lcpMs: 3000, cls: 0.3, fieldInpMs: 400 });
    await run(itemA, 'MOBILE', null, daysAgo(2)); // ERROR ignored
    // previous 7d window (7-14 days ago)
    await run(itemA, 'MOBILE', 50, daysAgo(9), { lcpMs: 4000 });
    // outside both
    await run(itemA, 'MOBILE', 10, daysAgo(30));

    const body = (await get('?period=7d')).json();
    expect(body.runsCount).toBe(2);
    expect(body.current.performance).toBe(70);
    expect(body.current.lcpMs).toBe(2500);
    expect(body.current.cls).toBe(0.2);
    expect(body.current).not.toHaveProperty('inpMs'); // field data lives under `field`
    expect(body.previous.performance).toBe(50);
    expect(body.previous.runsCount).toBe(1);
    expect(body.delta.performance).toBe(20);
    expect(body.delta.lcpMs).toBe(-1500);
    expect(body.delta.cls).toBeNull(); // previous has no cls
    expect(body.granularity).toBe('day');
    expect(body.series).toHaveLength(2);
    expect(body.series[0].bucket < body.series[1].bucket).toBe(true);
    expect(body.series.map((s: { performance: number }) => s.performance)).toEqual([80, 60]);
  });

  it('never mixes strategies: "all" is treated as mobile', async () => {
    await run(itemA, 'MOBILE', 40, daysAgo(1), { tbtMs: 100 });
    await run(itemA, 'DESKTOP', 90, daysAgo(1), { tbtMs: 900 });
    await run(itemB, 'MOBILE', 70, daysAgo(1), { tbtMs: 300 });

    expect((await get('?strategy=mobile')).json().current.performance).toBe(55);
    expect((await get('?strategy=all')).json().current.performance).toBe(55);
    expect((await get('?strategy=desktop')).json().current.performance).toBe(90);
    const one = (await get(`?strategy=all&itemId=${itemA}`)).json();
    expect(one.current.performance).toBe(40);
    expect(one.runsCount).toBe(1);
    expect(one.byItem).toHaveLength(1);
    expect(one.series.map((p: { performance: number }) => p.performance)).toEqual([40]);

    const all = (await get()).json();
    const byLabel = Object.fromEntries(
      all.byItem.map((i: { label: string }) => [i.label, i]),
    ) as Record<string, { performance: number; tbtMs: number; runsCount: number }>;
    expect(byLabel.A).toMatchObject({ performance: 40, tbtMs: 100, runsCount: 1 });
    expect(byLabel.B).toMatchObject({ performance: 70, tbtMs: 300, runsCount: 1 });
    expect(byLabel.A).not.toHaveProperty('inpMs');
    const desktop = (await get('?strategy=desktop')).json();
    expect(desktop.byItem.find((i: { label: string }) => i.label === 'A').tbtMs).toBe(900);
  });

  describe('field (CrUX) averages', () => {
    it('uses only URL-scope runs when there are any', async () => {
      await run(itemA, 'MOBILE', 50, daysAgo(1), { fieldScope: 'URL', fieldLcpMs: 2000 });
      await run(itemA, 'MOBILE', 50, daysAgo(2), {
        fieldScope: 'URL',
        fieldLcpMs: 3000,
        fieldCls: 0.12,
      });
      await run(itemB, 'MOBILE', 50, daysAgo(1), { fieldScope: 'ORIGIN', fieldLcpMs: 9000 });
      await run(itemA, 'DESKTOP', 50, daysAgo(1), { fieldScope: 'URL', fieldLcpMs: 100 });

      const body = (await get('?period=7d')).json();
      expect(body.field.current).toEqual({
        scope: 'URL',
        lcpMs: 2500,
        inpMs: null,
        cls: 0.12,
        fcpMs: null,
        ttfbMs: null,
      });
      expect(body.field.runsCount).toBe(2);
    });

    it('without URL-scope runs, averages per origin and counts each origin once', async () => {
      await run(itemA, 'MOBILE', 50, daysAgo(1), {
        fieldScope: 'ORIGIN',
        fieldLcpMs: 4000,
        analyzedUrl: 'https://a.test/x',
      });
      await run(itemA, 'MOBILE', 50, daysAgo(2), {
        fieldScope: 'ORIGIN',
        fieldLcpMs: 4000,
        analyzedUrl: 'https://a.test/x',
      });
      await run(itemB, 'MOBILE', 50, daysAgo(1), {
        fieldScope: 'ORIGIN',
        fieldLcpMs: 4000,
        analyzedUrl: 'https://a.test/y',
      });
      await run(itemB, 'MOBILE', 50, daysAgo(2), {
        fieldScope: 'ORIGIN',
        fieldLcpMs: 2000,
        analyzedUrl: 'https://b.test/',
      });

      const body = (await get('?period=7d')).json();
      expect(body.field.current).toMatchObject({ scope: 'ORIGIN', lcpMs: 3000 });
      expect(body.field.runsCount).toBe(4);
    });

    it('ignores older runs without a field scope', async () => {
      await run(itemA, 'MOBILE', 50, daysAgo(1), { fieldInpMs: 300, fieldLcpMs: 2000 });
      const body = (await get('?period=7d')).json();
      expect(body.field.current).toEqual({
        scope: null,
        lcpMs: null,
        inpMs: null,
        cls: null,
        fcpMs: null,
        ttfbMs: null,
      });
      expect(body.field.runsCount).toBe(0);
      expect(body.field.delta.lcpMs).toBeNull();
    });

    it('delta is current - previous; null when a side is missing or the scopes differ', async () => {
      await run(itemA, 'MOBILE', 50, daysAgo(1), {
        fieldScope: 'URL',
        fieldLcpMs: 2000,
        fieldInpMs: 150,
      });
      await run(itemA, 'MOBILE', 50, daysAgo(9), {
        fieldScope: 'URL',
        fieldLcpMs: 2600,
        fieldInpMs: null,
      });
      const body = (await get('?period=7d')).json();
      expect(body.field.delta.lcpMs).toBe(-600);
      expect(body.field.delta.inpMs).toBeNull();
      expect(body.field.previous).toMatchObject({ scope: 'URL', lcpMs: 2600, runsCount: 1 });

      // Origin-wide data is not comparable with URL data.
      await prisma.pagespeedRun.updateMany({
        where: { executedAt: { lt: daysAgo(8) } },
        data: { fieldScope: 'ORIGIN' },
      });
      const mixed = (await get('?period=7d')).json();
      expect(mixed.field.previous.scope).toBe('ORIGIN');
      expect(mixed.field.delta).toEqual({
        lcpMs: null,
        inpMs: null,
        cls: null,
        fcpMs: null,
        ttfbMs: null,
      });
    });
  });

  it('groups by week for 90d and by month for 365d (America/Sao_Paulo buckets)', async () => {
    await run(itemA, 'MOBILE', 50, daysAgo(10));
    await run(itemA, 'MOBILE', 70, daysAgo(11));
    await run(itemA, 'MOBILE', 90, daysAgo(80));

    const w = (await get('?period=90d')).json();
    expect(w.granularity).toBe('week');
    expect(w.series.length).toBeGreaterThanOrEqual(2);
    for (const s of w.series) {
      expect(new Date(`${s.bucket}T00:00:00Z`).getUTCDay()).toBe(1); // Monday
    }

    const m = (await get('?period=365d')).json();
    expect(m.granularity).toBe('month');
    for (const s of m.series) expect(s.bucket.endsWith('-01')).toBe(true);
  });

  it('day bucket uses local time: 02:30 UTC belongs to the previous BRT day', async () => {
    const instant = new Date('2026-03-10T02:30:00Z'); // 2026-03-09 23:30 BRT
    await run(itemA, 'MOBILE', 77, instant);
    const body = (await get('?period=custom&startDate=2026-03-01&endDate=2026-03-31')).json();
    expect(body.series).toEqual([
      expect.objectContaining({ bucket: '2026-03-09', performance: 77 }),
    ]);
  });
});
