import { statsQuerySchema, type GlobalDashboard } from '@vitalspulse/shared';
import type { FastifyPluginAsync } from 'fastify';
import { prisma } from '../lib/prisma.js';
import { getDayBounds, lastPerformanceByProject, logsPerDay, runsPerDay } from '../lib/stats.js';
import { PSI_DAILY_LIMIT } from '../lib/usage.js';
import { parseWith } from '../lib/validate.js';

export const dashboardRoutes: FastifyPluginAsync = async (app) => {
  app.get('/api/dashboard/global', { preHandler: [app.requireAuth] }, async (request) => {
    const { days } = parseWith(statsQuerySchema, request.query);
    const b = await getDayBounds(days);
    const isAdmin = request.user.role === 'ADMIN';
    const organizationId = isAdmin ? undefined : request.user.organizationId;
    const inOrg = organizationId ? { organizationId } : {};
    const inProject = organizationId ? { project: { organizationId } } : {};
    const inWindow = { gte: b.windowStart };
    const log = (source: 'PAGESPEED_API' | 'MCP_TOOL', since: Date) =>
      prisma.usageLog.count({
        where: { source, createdAt: { gte: since }, ...inProject },
      });

    const [
      projectsCount,
      itemsCount,
      activeItemsCount,
      success,
      error,
      psiToday,
      psiMonth,
      mcpToday,
      mcpMonth,
      runDays,
      mcpDays,
      projects,
      avg,
      activeUsers,
    ] = await Promise.all([
      prisma.project.count({ where: inOrg }),
      prisma.monitoredItem.count({ where: inProject }),
      prisma.monitoredItem.count({ where: { isActive: true, ...inProject } }),
      prisma.pagespeedRun.count({
        where: { status: 'SUCCESS', executedAt: inWindow, ...inProject },
      }),
      prisma.pagespeedRun.count({ where: { status: 'ERROR', executedAt: inWindow, ...inProject } }),
      log('PAGESPEED_API', b.todayStart),
      log('PAGESPEED_API', b.monthStart),
      log('MCP_TOOL', b.todayStart),
      log('MCP_TOOL', b.monthStart),
      runsPerDay(b.dates[0]!, organizationId),
      logsPerDay('MCP_TOOL', b.dates[0]!, organizationId),
      prisma.project.findMany({
        where: inOrg,
        orderBy: { name: 'asc' },
        select: { id: true, slug: true, name: true, _count: { select: { items: true } } },
      }),
      lastPerformanceByProject(),
      isAdmin ? prisma.user.count({ where: { isActive: true } }) : Promise.resolve(0),
    ]);

    const runByDay = new Map(runDays.map((r) => [r.d, r]));
    const mcpByDay = new Map(mcpDays.map((r) => [r.d, r]));

    return {
      projectsCount,
      itemsCount,
      activeItemsCount,
      runs: { total: success + error, success, error },
      psiUsage: { today: psiToday, month: psiMonth, dailyLimit: PSI_DAILY_LIMIT },
      mcpCalls: { today: mcpToday, month: mcpMonth },
      series: b.dates.map((date) => ({
        date,
        runs: runByDay.get(date)?.total ?? 0,
        errors: runByDay.get(date)?.errors ?? 0,
        mcpCalls: mcpByDay.get(date)?.total ?? 0,
      })),
      projects: projects.map((p) => ({
        slug: p.slug,
        name: p.name,
        itemsCount: p._count.items,
        lastPerformanceAvg: avg.get(p.id) ?? null,
      })),
      // R5: user details only for ADMIN.
      ...(isAdmin ? { activeUsers } : {}),
    } satisfies GlobalDashboard;
  });
};
