import type { FastifyInstance } from 'fastify';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { prisma } from '../src/lib/prisma.js';
import { runPagespeedAction } from '../src/lib/usage.js';
import { createUser, loginCookie, makeApp, resetAll } from './support/helpers.js';

const hoursAgo = (h: number) => new Date(Date.now() - h * 3_600_000);

describe('dashboard/global and usage', () => {
  let app: FastifyInstance;
  let adminCookie: string;
  let memberCookie: string;
  let adminId: string;
  let projectId: string;
  let itemId: string;

  beforeAll(async () => {
    app = await makeApp();
  });
  beforeEach(async () => {
    await resetAll();
    const admin = await createUser({ email: 'admin@example.com', role: 'ADMIN' });
    adminId = admin.id;
    await createUser({ email: 'member@example.com', role: 'MEMBER' });
    await createUser({ email: 'off@example.com', isActive: false });
    adminCookie = await loginCookie(app, 'admin@example.com');
    memberCookie = await loginCookie(app, 'member@example.com');
    const project = await prisma.project.create({
      data: {
        name: 'Site',
        slug: 'site',
        createdById: adminId,
        organizationId: admin.organizationId,
      },
    });
    projectId = project.id;
    const item = await prisma.monitoredItem.create({
      data: {
        projectId,
        label: 'Home',
        url: 'https://example.com',
        cronExpression: '0 8 * * *',
        scheduleSummary: 's',
      },
    });
    itemId = item.id;
    await prisma.monitoredItem.create({
      data: {
        projectId,
        label: 'Paused',
        url: 'https://example.com/p',
        cronExpression: '0 8 * * *',
        scheduleSummary: 's',
        isActive: false,
      },
    });
  });
  afterAll(async () => {
    await resetAll();
    await app.close();
    await prisma.$disconnect();
  });

  const get = (url: string, cookie?: string) =>
    app.inject({ method: 'GET', url, headers: cookie ? { cookie } : {} });

  const addRun = (status: 'SUCCESS' | 'ERROR', executedAt: Date, score: number | null = 90) =>
    prisma.pagespeedRun.create({
      data: {
        itemId,
        projectId,
        strategy: 'MOBILE',
        triggerType: 'CRON',
        status,
        performanceScore: score,
        executedAt,
      },
    });
  const addLog = (
    source: 'PAGESPEED_API' | 'MCP_TOOL',
    actionName: string,
    createdAt: Date,
    extra: { statusCode?: number; success?: boolean; tokenId?: string; projectId?: string } = {},
  ) =>
    prisma.usageLog.create({
      data: { source, actionName, createdAt, success: extra.success ?? true, ...extra },
    });

  it('401 without cookie, 400 on bad days', async () => {
    expect((await get('/api/dashboard/global')).statusCode).toBe(401);
    expect((await get('/api/usage')).statusCode).toBe(401);
    expect((await get('/api/dashboard/global?days=0', adminCookie)).statusCode).toBe(400);
    expect((await get('/api/dashboard/global?days=366', adminCookie)).statusCode).toBe(400);
    expect((await get('/api/usage?days=abc', adminCookie)).statusCode).toBe(400);
  });

  it('actionName builder follows the runPagespeed:<strategy>:<trigger> convention', () => {
    expect(runPagespeedAction('MOBILE', 'CRON')).toBe('runPagespeed:mobile:CRON');
    expect(runPagespeedAction('DESKTOP', 'MANUAL')).toBe('runPagespeed:desktop:MANUAL');
  });

  it('empty state: zero-filled series of `days` entries ending today', async () => {
    const res = await get('/api/dashboard/global?days=7', adminCookie);
    expect(res.statusCode).toBe(200);
    const body = res.json();
    expect(body.series).toHaveLength(7);
    expect(
      body.series.every(
        (s: { runs: number; errors: number; mcpCalls: number }) =>
          s.runs + s.errors + s.mcpCalls === 0,
      ),
    ).toBe(true);
    const dates = body.series.map((s: { date: string }) => s.date);
    expect([...dates].sort()).toEqual(dates);
    expect(new Set(dates).size).toBe(7);
    expect(body.psiUsage.dailyLimit).toBe(25000);
    const defaults = (await get('/api/dashboard/global', adminCookie)).json();
    expect(defaults.series).toHaveLength(30);
  });

  it('aggregates counts, runs in window, usage and series', async () => {
    await addRun('SUCCESS', hoursAgo(1), 80);
    await addRun('SUCCESS', hoursAgo(2), 90);
    await addRun('ERROR', hoursAgo(3), null);
    await addRun('SUCCESS', hoursAgo(24 * 20)); // outside a 7-day window
    const now = new Date();
    await addLog('PAGESPEED_API', 'runPagespeed:mobile:CRON', now);
    await addLog('MCP_TOOL', 'list_project_items', now);
    await addLog('MCP_TOOL', 'list_project_items', hoursAgo(24 * 40)); // before this month

    const res = await get('/api/dashboard/global?days=7', adminCookie);
    const body = res.json();
    expect(body).toMatchObject({
      projectsCount: 1,
      itemsCount: 2,
      activeItemsCount: 1,
      runs: { total: 3, success: 2, error: 1 },
      activeUsers: 2,
      projects: [{ slug: 'site', name: 'Site', itemsCount: 2, lastPerformanceAvg: 80 }],
    });
    expect(body.psiUsage).toMatchObject({ today: 1, month: 1 });
    expect(body.mcpCalls).toEqual({ today: 1, month: 1 });
    const sum = (k: 'runs' | 'errors' | 'mcpCalls') =>
      body.series.reduce((a: number, s: Record<string, number>) => a + (s[k] ?? 0), 0);
    expect(sum('runs')).toBe(3);
    expect(sum('errors')).toBe(1);
    expect(sum('mcpCalls')).toBe(1);
  });

  it('buckets days in America/Sao_Paulo (UTC-3), not UTC', async () => {
    // Pick a run at 02:30 UTC today-or-yesterday: in SP that is 23:30 of the previous day.
    const now = new Date();
    const utcDay = now.toISOString().slice(0, 10);
    const at = new Date(`${utcDay}T02:30:00Z`);
    if (at > now) at.setUTCDate(at.getUTCDate() - 1);
    await addRun('SUCCESS', at);
    const body = (await get('/api/dashboard/global?days=3', adminCookie)).json();
    const spDay = new Date(at.getTime() - 3 * 3_600_000).toISOString().slice(0, 10);
    const bucket = body.series.find((s: { date: string }) => s.date === spDay);
    expect(bucket?.runs).toBe(1);
  });

  it('MEMBER global has no activeUsers but still has counts', async () => {
    const body = (await get('/api/dashboard/global', memberCookie)).json();
    expect(body).not.toHaveProperty('activeUsers');
    expect(body.projectsCount).toBe(1);
  });

  it('today/month counters for PSI and MCP', async () => {
    const now = new Date();
    await addLog('PAGESPEED_API', 'runPagespeed:mobile:CRON', now);
    await addLog('PAGESPEED_API', 'runPagespeed:desktop:MANUAL', now);
    await addLog('MCP_TOOL', 'get_project_summary', now);
    // 40 days ago is always before the current month: counted in neither today nor month.
    await addLog('PAGESPEED_API', 'runPagespeed:mobile:CRON', hoursAgo(24 * 40));
    await addLog('MCP_TOOL', 'get_project_summary', hoursAgo(24 * 40));
    const body = (await get('/api/dashboard/global', adminCookie)).json();
    expect(body.psiUsage).toEqual({ today: 2, month: 2, dailyLimit: 25000 });
    expect(body.mcpCalls).toEqual({ today: 1, month: 1 });
    const today = body.series[body.series.length - 1];
    expect(today.mcpCalls).toBe(1);
  });

  it('GET /api/usage is ADMIN only', async () => {
    expect((await get('/api/usage', memberCookie)).statusCode).toBe(403);
  });

  it('usage aggregates PSI by status, trigger and day plus MCP by tool/project/token', async () => {
    const token = await prisma.secretToken.create({
      data: {
        projectId,
        name: 'Cursor',
        tokenPrefix: 'vps_live_ab',
        tokenHash: 'h'.repeat(64),
        createdById: adminId,
      },
    });
    const now = new Date();
    await addLog('PAGESPEED_API', 'runPagespeed:mobile:CRON', now, { statusCode: 200 });
    await addLog('PAGESPEED_API', 'runPagespeed:desktop:CRON', now, { statusCode: 200 });
    await addLog('PAGESPEED_API', 'runPagespeed:mobile:MANUAL', now, { statusCode: 200 });
    await addLog('PAGESPEED_API', 'runPagespeed:mobile:MANUAL', now, {
      statusCode: 429,
      success: false,
    });
    await addLog('PAGESPEED_API', 'runPagespeed:mobile:CRON', hoursAgo(24 * 40), {
      statusCode: 200,
    });
    await addLog('MCP_TOOL', 'list_project_items', now, { tokenId: token.id, projectId });
    await addLog('MCP_TOOL', 'list_project_items', now, { tokenId: token.id, projectId });
    await addLog('MCP_TOOL', 'get_project_summary', now, { tokenId: token.id, projectId });
    await addLog('MCP_TOOL', 'get_project_summary', now); // no token/project

    const res = await get('/api/usage?days=30', adminCookie);
    expect(res.statusCode).toBe(200);
    const body = res.json();
    expect(body.dailyLimit).toBe(25000);
    expect(body.today).toBe(4);
    expect(body.psi).toMatchObject({
      total: 4,
      success: 3,
      errors: 1,
      rateLimited: 1,
      byTrigger: { CRON: 2, MANUAL: 2 },
    });
    expect(body.psi.byDay).toHaveLength(30);
    const last = body.psi.byDay[29];
    expect(last).toMatchObject({ total: 4, success: 3, errors: 1, rateLimited: 1 });
    expect(body.psi.byDay[0]).toMatchObject({ total: 0 });
    expect(body.mcp.total).toBe(4);
    expect(body.mcp.byTool).toEqual([
      { actionName: 'get_project_summary', count: 2 },
      { actionName: 'list_project_items', count: 2 },
    ]);
    expect(body.mcp.byProject).toEqual([{ projectSlug: 'site', count: 3 }]);
    expect(body.mcp.byToken).toEqual([
      { tokenId: token.id, tokenName: 'Cursor', tokenPrefix: 'vps_live_ab…', count: 3 },
    ]);
  });
});
