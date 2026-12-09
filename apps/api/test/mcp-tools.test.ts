import {
  compareArgsSchema,
  getItemHistoryArgsSchema,
  getProjectSummaryArgsSchema,
  listProjectItemsArgsSchema,
} from '@vitalspulse/shared';
import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { prisma } from '../src/lib/prisma.js';
import {
  assertProjectScope,
  normalizeProjectName,
  ToolError,
  type McpToolContext,
} from '../src/mcp/context.js';
import { cwvStatus } from '../src/mcp/cwv.js';
import { compareStrategiesOrPeriods } from '../src/mcp/tools/compare.js';
import { getItemHistoryAndDiagnostics } from '../src/mcp/tools/history.js';
import { listProjectItems } from '../src/mcp/tools/items.js';
import { getProjectSummary } from '../src/mcp/tools/summary.js';
import { createUser, resetAll } from './support/helpers.js';

const DAY = 86400e3;
const daysAgo = (n: number) => new Date(Date.now() - n * DAY);
/** YYYY-MM-DD of `n` days ago in the stats timezone (America/Sao_Paulo). */
const localDate = (n: number) =>
  new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Sao_Paulo' }).format(daysAgo(n));

const MISMATCH = "Este token só tem acesso ao projeto 'Loja Virtual São Paulo' (loja-sp).";
const OPPS = [{ id: 'render-blocking-resources', title: 'Elimine recursos', savingsMs: 820 }];

let ctx: McpToolContext;
let itemA: string;
let itemB: string;
let foreignItem: string;

beforeEach(async () => {
  await resetAll();
  const user = await createUser();
  const project = await prisma.project.create({
    data: {
      name: 'Loja Virtual São Paulo',
      slug: 'loja-sp',
      createdById: user.id,
      organizationId: user.organizationId,
    },
  });
  const other = await prisma.project.create({
    data: {
      name: 'Outro',
      slug: 'outro',
      createdById: user.id,
      organizationId: user.organizationId,
    },
  });
  ctx = { tokenId: 'tok', project: { id: project.id, name: project.name, slug: project.slug } };
  const mk = (projectId: string, label: string, url: string, isActive = true) =>
    prisma.monitoredItem.create({
      data: {
        projectId,
        label,
        url,
        isActive,
        cronExpression: '0 8 * * *',
        scheduleSummary: 'Todos os dias às 08:00',
        nextRunAt: isActive ? new Date('2030-01-01T11:00:00Z') : null,
      },
    });
  itemA = (await mk(project.id, 'Home', 'https://a.example.com/')).id;
  itemB = (await mk(project.id, 'Blog', 'https://b.example.com/blog', false)).id;
  foreignItem = (await mk(other.id, 'Foreign', 'https://foreign.example.com/')).id;

  const run = (
    itemId: string,
    projectId: string,
    strategy: 'MOBILE' | 'DESKTOP',
    executedAt: Date,
    data: Record<string, unknown>,
  ) =>
    prisma.pagespeedRun.create({
      data: {
        itemId,
        projectId,
        strategy,
        triggerType: 'CRON',
        status: 'SUCCESS',
        executedAt,
        ...data,
      },
    });
  await run(itemA, project.id, 'MOBILE', daysAgo(2), {
    performanceScore: 80,
    accessibilityScore: 95,
    bestPracticesScore: 100,
    seoScore: 90,
    lcpMs: 2000,
    fieldInpMs: 150,
    fieldLcpMs: 2400,
    fieldCls: 0.05,
    fieldFcpMs: 1500,
    fieldTtfbMs: 700,
    fieldScope: 'URL',
    cls: 0.05,
    fcpMs: 1500,
    serverResponseMs: 600,
    tbtMs: 100,
    opportunitiesJson: OPPS,
  });
  await run(itemA, project.id, 'DESKTOP', daysAgo(3), {
    performanceScore: 90,
    lcpMs: 3000,
    fieldInpMs: 300,
    cls: 0.2,
    fcpMs: 2000,
    serverResponseMs: 1000,
    opportunitiesJson: [],
  });
  await run(itemA, project.id, 'DESKTOP', daysAgo(1), { status: 'ERROR', errorMessage: 'boom' });
  // Previous period (and the "baseline" window of the periods comparison).
  await run(itemA, project.id, 'MOBILE', daysAgo(40), {
    performanceScore: 70,
    lcpMs: 1800,
    fieldInpMs: 100,
    cls: 0.3,
    fcpMs: 1500,
    serverResponseMs: 900,
  });
  // Another project's data must never leak.
  await run(foreignItem, other.id, 'MOBILE', daysAgo(2), { performanceScore: 10, lcpMs: 9000 });
});

afterAll(async () => {
  await resetAll();
  await prisma.$disconnect();
});

describe('project scope', () => {
  it('normalizes names (case, accents, spaces)', () => {
    expect(normalizeProjectName('  Loja   Virtual SÃO paulo ')).toBe('loja virtual sao paulo');
  });

  it('accepts no scope, the exact slug or the normalized name', () => {
    expect(() => assertProjectScope(ctx, {})).not.toThrow();
    expect(() => assertProjectScope(ctx, { projectSlug: 'loja-sp' })).not.toThrow();
    expect(() => assertProjectScope(ctx, { projectName: 'loja virtual sao  PAULO' })).not.toThrow();
    expect(() => assertProjectScope(ctx, { projectName: 'loja-sp' })).not.toThrow();
    expect(() => assertProjectScope(ctx, { projectSlug: ' Loja-SP ' })).not.toThrow();
    // NFD-decomposed input (combining marks) matches too
    expect(() =>
      assertProjectScope(ctx, { projectName: 'Loja Virtual Sa\u0303o Paulo' }),
    ).not.toThrow();
  });

  it('rejects another project with 403 and a message naming only the token project', () => {
    for (const args of [
      { projectName: 'Outro' },
      { projectSlug: 'outro' },
      { projectSlug: 'loja_sp' },
    ]) {
      try {
        assertProjectScope(ctx, args);
        expect.unreachable();
      } catch (err) {
        expect(err).toBeInstanceOf(ToolError);
        expect((err as ToolError).statusCode).toBe(403);
        expect((err as ToolError).message).toBe(MISMATCH);
      }
    }
  });

  it('every tool enforces the scope', async () => {
    const bad = { projectName: 'Outro' };
    await expect(getProjectSummary(ctx, getProjectSummaryArgsSchema.parse(bad))).rejects.toThrow(
      MISMATCH,
    );
    await expect(listProjectItems(ctx, listProjectItemsArgsSchema.parse(bad))).rejects.toThrow(
      MISMATCH,
    );
    await expect(
      getItemHistoryAndDiagnostics(ctx, getItemHistoryArgsSchema.parse({ ...bad, itemId: itemA })),
    ).rejects.toThrow(MISMATCH);
    await expect(
      compareStrategiesOrPeriods(
        ctx,
        compareArgsSchema.parse({ ...bad, mode: 'strategies', itemId: itemA }),
      ),
    ).rejects.toThrow(MISMATCH);
  });
});

describe('cwvStatus thresholds', () => {
  it('classifies good / needs-improvement / poor and keeps null', () => {
    expect(cwvStatus('LCP', 2500)).toBe('good');
    expect(cwvStatus('LCP', 2501)).toBe('needs-improvement');
    expect(cwvStatus('LCP', 4001)).toBe('poor');
    expect(cwvStatus('INP', 200)).toBe('good');
    expect(cwvStatus('INP', 500)).toBe('needs-improvement');
    expect(cwvStatus('INP', 501)).toBe('poor');
    expect(cwvStatus('CLS', 0.1)).toBe('good');
    expect(cwvStatus('CLS', 0.25)).toBe('needs-improvement');
    expect(cwvStatus('CLS', 0.26)).toBe('poor');
    expect(cwvStatus('FCP', 1800)).toBe('good');
    expect(cwvStatus('FCP', 3000)).toBe('needs-improvement');
    expect(cwvStatus('FCP', 3001)).toBe('poor');
    expect(cwvStatus('TTFB', 800)).toBe('good');
    expect(cwvStatus('TTFB', 1800)).toBe('needs-improvement');
    expect(cwvStatus('TTFB', 1801)).toBe('poor');
    expect(cwvStatus('LCP', null)).toBeNull();
  });
});

describe('get_project_summary', () => {
  it('"all" returns Mobile and Desktop separately, never averaged together', async () => {
    const r = await getProjectSummary(
      ctx,
      getProjectSummaryArgsSchema.parse({ projectName: 'loja virtual sao paulo' }),
    );
    expect(r.project).toEqual({ name: 'Loja Virtual São Paulo', slug: 'loja-sp' });
    expect(r.period).toBe('30d');
    expect(r.strategy).toBe('all');
    expect(r).not.toHaveProperty('current');
    expect(r.items).toEqual({ total: 2, active: 1 });
    const { mobile, desktop } = r.byStrategy;
    expect(mobile!.runsCount).toBe(1);
    expect(mobile!.lab.current.performance).toBe(80);
    expect(mobile!.lab.current.accessibility).toBe(95);
    expect(mobile!.lab.previous).toMatchObject({ performance: 70, runsCount: 1 });
    expect(mobile!.lab.delta.performance).toBe(10);
    expect(desktop!.runsCount).toBe(1); // ERROR run and other project excluded
    expect(desktop!.lab.current.performance).toBe(90);
    expect(desktop!.lab.previous.runsCount).toBe(0);
    expect(mobile!.byItem.map((i) => [i.label, i.performance, i.runsCount])).toEqual([
      ['Blog', null, 0],
      ['Home', 80, 1],
    ]);
  });

  it('coreWebVitals come from field (CrUX) data only, never from lab values', async () => {
    const r = await getProjectSummary(ctx, getProjectSummaryArgsSchema.parse({}));
    const { mobile, desktop } = r.byStrategy;
    expect(mobile!.field.current.scope).toBe('URL');
    expect(mobile!.coreWebVitals).toEqual([
      { metric: 'LCP', value: 2400, unit: 'ms', status: 'good', good: 2500, poor: 4000 },
      { metric: 'INP', value: 150, unit: 'ms', status: 'good', good: 200, poor: 500 },
      { metric: 'CLS', value: 0.05, unit: '', status: 'good', good: 0.1, poor: 0.25 },
      { metric: 'FCP', value: 1500, unit: 'ms', status: 'good', good: 1800, poor: 3000 },
      { metric: 'TTFB', value: 700, unit: 'ms', status: 'good', good: 800, poor: 1800 },
    ]);
    // Desktop has a lab LCP of 3000 ms but no field data: the CWV entry stays empty.
    expect(desktop!.lab.current.lcpMs).toBe(3000);
    expect(desktop!.field.current.scope).toBeNull();
    expect(desktop!.coreWebVitals[0]).toMatchObject({ metric: 'LCP', value: null, status: null });
  });

  it('filters by strategy and keeps nulls when there is no data', async () => {
    const mobileOnly = await getProjectSummary(
      ctx,
      getProjectSummaryArgsSchema.parse({ strategy: 'mobile' }),
    );
    expect(Object.keys(mobileOnly.byStrategy)).toEqual(['mobile']);
    expect(mobileOnly.byStrategy.mobile!.lab.current.performance).toBe(80);
    const empty = await getProjectSummary(
      ctx,
      getProjectSummaryArgsSchema.parse({
        period: 'custom',
        startDate: '2020-01-01',
        endDate: '2020-01-31',
        strategy: 'desktop',
      }),
    );
    const d = empty.byStrategy.desktop!;
    expect(d.runsCount).toBe(0);
    expect(d.lab.current.performance).toBeNull();
    expect(d.lab.delta.performance).toBeNull();
    expect(d.coreWebVitals[0]).toMatchObject({ metric: 'LCP', value: null, status: null });
  });
});

describe('list_project_items', () => {
  it('lists every item with schedule fields and the latest run per strategy', async () => {
    const r = await listProjectItems(
      ctx,
      listProjectItemsArgsSchema.parse({ projectSlug: 'loja-sp' }),
    );
    expect(r.items).toHaveLength(2);
    const [a, b] = r.items;
    expect(a).toMatchObject({
      id: itemA,
      label: 'Home',
      url: 'https://a.example.com/',
      strategy: 'BOTH',
      isActive: true,
      cronExpression: '0 8 * * *',
      scheduleSummary: 'Todos os dias às 08:00',
      timezone: 'America/Sao_Paulo',
      nextRunAt: '2030-01-01T11:00:00.000Z',
    });
    // Lab and field kept apart; the field block carries its CrUX scope.
    expect(a!.latest.mobile).toMatchObject({
      status: 'SUCCESS',
      scores: { performance: 80, accessibility: 95, bestPractices: 100, seo: 90 },
      lab: { lcpMs: 2000, cls: 0.05, fcpMs: 1500, tbtMs: 100 },
      field: { scope: 'URL', lcpMs: 2400, inpMs: 150, cls: 0.05, fcpMs: 1500, ttfbMs: 700 },
      samples: null,
    });
    expect(a!.latest.desktop).toMatchObject({
      status: 'ERROR',
      scores: { performance: null },
      field: { scope: null },
    });
    expect(b).toMatchObject({ id: itemB, isActive: false, nextRunAt: null });
    expect(b!.latest).toEqual({ mobile: null, desktop: null });
  });
});

describe('get_item_history_and_diagnostics', () => {
  it('returns the chronological series and the latest successful diagnostics', async () => {
    const r = await getItemHistoryAndDiagnostics(
      ctx,
      getItemHistoryArgsSchema.parse({ itemId: itemA }),
    );
    expect(r.item).toMatchObject({ id: itemA, label: 'Home', url: 'https://a.example.com/' });
    expect(r.totalRunsInRange).toBe(3);
    expect(r.truncated).toBe(false);
    expect(r.runs.map((x) => [x.strategy, x.status, x.scores.performance])).toEqual([
      ['DESKTOP', 'SUCCESS', 90],
      ['MOBILE', 'SUCCESS', 80],
      ['DESKTOP', 'ERROR', null],
    ]);
    expect(Object.keys(r.runs[0]!).sort()).toEqual(
      [
        'executedAt',
        'scheduledFor',
        'strategy',
        'status',
        'errorMessage',
        'scores',
        'lab',
        'field',
        'samples',
        'lighthouseVersion',
        'analyzedUrl',
        'pagespeedUrl',
      ].sort(),
    );
    expect(r.runs[1]).toMatchObject({
      scores: { performance: 80, accessibility: 95, bestPractices: 100, seo: 90 },
      lab: { lcpMs: 2000, cls: 0.05, fcpMs: 1500, tbtMs: 100, serverResponseMs: 600 },
      field: { scope: 'URL', lcpMs: 2400, inpMs: 150, cls: 0.05, fcpMs: 1500, ttfbMs: 700 },
      samples: null,
    });
    expect(r.latestDiagnostics).toEqual([
      expect.objectContaining({ strategy: 'MOBILE', performanceScore: 80, opportunities: OPPS }),
      expect.objectContaining({ strategy: 'DESKTOP', performanceScore: 90, opportunities: [] }),
    ]);
  });

  it('exposes the sample range, Lighthouse version and the cron tick of each run', async () => {
    const sample = (performanceScore: number) => ({
      performanceScore,
      accessibilityScore: null,
      bestPracticesScore: null,
      seoScore: null,
      lcpMs: null,
      fcpMs: null,
      tbtMs: null,
      cls: null,
      speedIndexMs: null,
      fetchTime: null,
    });
    const scheduledFor = new Date(Date.now() - DAY);
    await prisma.pagespeedRun.create({
      data: {
        itemId: itemB,
        projectId: ctx.project.id,
        strategy: 'MOBILE',
        triggerType: 'CRON',
        status: 'SUCCESS',
        performanceScore: 62,
        sampleCount: 3,
        samplesJson: [sample(58), sample(62), sample(67)],
        lighthouseVersion: '12.6.0',
        scheduledFor,
        executedAt: new Date(scheduledFor.getTime() + 60_000),
      },
    });
    const r = await getItemHistoryAndDiagnostics(
      ctx,
      getItemHistoryArgsSchema.parse({ itemId: itemB }),
    );
    expect(r.runs[0]).toMatchObject({
      samples: { count: 3, min: 58, max: 67 },
      lighthouseVersion: '12.6.0',
      scheduledFor: scheduledFor.toISOString(),
      field: { scope: null, lcpMs: null, inpMs: null },
    });
  });

  it('finds the item by url (trailing-slash tolerant) and filters by strategy', async () => {
    const r = await getItemHistoryAndDiagnostics(
      ctx,
      getItemHistoryArgsSchema.parse({ url: 'https://a.example.com', strategy: 'mobile' }),
    );
    expect(r.item.id).toBe(itemA);
    expect(r.runs.map((x) => x.strategy)).toEqual(['MOBILE']);
    expect(r.latestDiagnostics.map((d) => d.strategy)).toEqual(['MOBILE']);
  });

  it('rejects items outside the token project without revealing them', async () => {
    for (const args of [
      { itemId: foreignItem },
      { url: 'https://foreign.example.com/' },
      { itemId: 'nope' },
    ]) {
      const p = getItemHistoryAndDiagnostics(ctx, getItemHistoryArgsSchema.parse(args));
      await expect(p).rejects.toBeInstanceOf(ToolError);
      await expect(p).rejects.toMatchObject({
        statusCode: 404,
        message: 'Item não encontrado neste projeto.',
      });
    }
  });

  it('caps the series to the 200 most recent runs, chronological', async () => {
    const base = Date.now() - 10 * DAY;
    await prisma.pagespeedRun.createMany({
      data: Array.from({ length: 205 }, (_, i) => ({
        itemId: itemB,
        projectId: ctx.project.id,
        strategy: 'MOBILE' as const,
        triggerType: 'CRON' as const,
        status: 'SUCCESS' as const,
        performanceScore: i % 100,
        executedAt: new Date(base + i * 60_000),
      })),
    });
    const r = await getItemHistoryAndDiagnostics(
      ctx,
      getItemHistoryArgsSchema.parse({ itemId: itemB }),
    );
    expect(r.totalRunsInRange).toBe(205);
    expect(r.truncated).toBe(true);
    expect(r.runs).toHaveLength(200);
    expect(r.runs[0]!.executedAt).toBe(new Date(base + 5 * 60_000).toISOString());
    expect(r.runs[199]!.executedAt).toBe(new Date(base + 204 * 60_000).toISOString());
  });
});

describe('compare_strategies_or_periods', () => {
  it('strategies: mobile vs desktop lab and field averages with per-metric difference', async () => {
    const r = await compareStrategiesOrPeriods(
      ctx,
      compareArgsSchema.parse({ mode: 'strategies', itemId: itemA }),
    );
    if (r.mode !== 'strategies') throw new Error('wrong mode');
    expect(r.item.id).toBe(itemA);
    expect(r.mobile.runsCount).toBe(1);
    expect(r.desktop.runsCount).toBe(1);
    expect(r.mobile.lab.performance).toBe(80);
    expect(r.mobile.field.scope).toBe('URL');
    const lab = (k: string) => r.metrics.find((m) => m.kind === 'lab' && m.key === k)!;
    const field = (k: string) => r.metrics.find((m) => m.kind === 'field' && m.key === k)!;
    expect(lab('performance')).toMatchObject({
      mobile: 80,
      desktop: 90,
      difference: 10,
      better: 'desktop',
    });
    expect(lab('lcpMs')).toMatchObject({
      metric: 'LCP',
      mobile: 2000,
      desktop: 3000,
      difference: 1000,
      better: 'mobile',
    });
    expect(lab('accessibility')).toMatchObject({
      mobile: 95,
      desktop: null,
      difference: null,
      better: null,
    });
    // Desktop has no field data: nothing to compare (never filled in from lab values).
    expect(field('inpMs')).toMatchObject({
      metric: 'INP',
      mobile: 150,
      desktop: null,
      difference: null,
      better: null,
    });
  });

  it('periods (project-wide): per strategy, with Web Vitals regressions from field data', async () => {
    // Field INP of Mobile went from 150 ms (baseline) to 400 ms (current).
    await prisma.pagespeedRun.updateMany({
      where: { strategy: 'MOBILE', executedAt: { lt: daysAgo(30) }, projectId: ctx.project.id },
      data: { fieldScope: 'URL', fieldInpMs: 150, fieldLcpMs: 2400 },
    });
    await prisma.pagespeedRun.updateMany({
      where: { strategy: 'MOBILE', executedAt: { gt: daysAgo(5) }, projectId: ctx.project.id },
      data: { fieldInpMs: 400 },
    });
    const r = await compareStrategiesOrPeriods(
      ctx,
      compareArgsSchema.parse({
        mode: 'periods',
        baseline: { startDate: localDate(45), endDate: localDate(35) },
        current: { startDate: localDate(5), endDate: localDate(0) },
      }),
    );
    if (r.mode !== 'periods') throw new Error('wrong mode');
    expect(r.item).toBeNull();
    expect(r.strategy).toBe('all');
    const mobile = r.byStrategy.mobile!;
    expect(mobile.baseline.runsCount).toBe(1);
    expect(mobile.current.runsCount).toBe(1);
    const by = (kind: 'lab' | 'field', k: string) =>
      mobile.metrics.find((m) => m.kind === kind && m.key === k)!;
    expect(by('lab', 'performance')).toMatchObject({
      baseline: 70,
      current: 80,
      delta: 10,
      trend: 'improved',
    });
    expect(by('lab', 'lcpMs')).toMatchObject({
      baseline: 1800,
      current: 2000,
      delta: 200,
      trend: 'regressed',
    });
    expect(by('lab', 'cls')).toMatchObject({ baseline: 0.3, current: 0.05, trend: 'improved' });
    expect(by('field', 'inpMs')).toMatchObject({
      baseline: 150,
      current: 400,
      delta: 250,
      trend: 'regressed',
    });
    expect(by('field', 'lcpMs')).toMatchObject({ baseline: 2400, current: 2400, delta: 0 });
    // Lab LCP got worse too, but Core Web Vitals regressions only look at real-user data.
    expect(mobile.regressedWebVitals).toEqual(['INP']);
    expect(mobile.regressions.map((m) => [m.kind, m.metric])).toEqual([
      ['field', 'INP'],
      ['lab', 'LCP'],
    ]);
    const desktop = r.byStrategy.desktop!;
    expect(desktop.baseline.runsCount).toBe(0);
    expect(desktop.current.runsCount).toBe(1);
    expect(desktop.regressedWebVitals).toEqual([]);
  });

  it('periods scoped to an item with no data keeps nulls and no regressions', async () => {
    const r = await compareStrategiesOrPeriods(
      ctx,
      compareArgsSchema.parse({
        mode: 'periods',
        url: 'https://b.example.com/blog',
        baseline: { startDate: localDate(45), endDate: localDate(35) },
        current: { startDate: localDate(5), endDate: localDate(0) },
      }),
    );
    if (r.mode !== 'periods') throw new Error('wrong mode');
    expect(r.item?.id).toBe(itemB);
    for (const side of [r.byStrategy.mobile!, r.byStrategy.desktop!]) {
      expect(side.current.runsCount).toBe(0);
      expect(side.regressions).toEqual([]);
      expect(side.metrics.every((m) => m.delta === null)).toBe(true);
    }
  });

  it('rejects a foreign item', async () => {
    await expect(
      compareStrategiesOrPeriods(
        ctx,
        compareArgsSchema.parse({ mode: 'strategies', itemId: foreignItem }),
      ),
    ).rejects.toMatchObject({ statusCode: 404 });
  });
});
