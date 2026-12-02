import { statsQuerySchema, type UsageResponse } from '@vitalspulse/shared';
import type { FastifyPluginAsync } from 'fastify';
import { prisma } from '../lib/prisma.js';
import { getDayBounds, logsPerDay } from '../lib/stats.js';
import { PSI_DAILY_LIMIT } from '../lib/usage.js';
import { parseWith } from '../lib/validate.js';
import { requireRole } from '../plugins/auth.js';

export const usageRoutes: FastifyPluginAsync = async (app) => {
  app.get(
    '/api/usage',
    { preHandler: [app.requireAuth, requireRole('ADMIN')] },
    async (request) => {
      const { days } = parseWith(statsQuerySchema, request.query);
      const b = await getDayBounds(days);
      const inWindow = { gte: b.windowStart };
      const psiWhere = { source: 'PAGESPEED_API' as const, createdAt: inWindow };
      const mcpWhere = { source: 'MCP_TOOL' as const, createdAt: inWindow };

      const [psiDays, psiToday, psiNames, mcpTotal, byTool, byProject, byToken] = await Promise.all(
        [
          logsPerDay('PAGESPEED_API', b.dates[0]!),
          prisma.usageLog.count({
            where: { source: 'PAGESPEED_API', createdAt: { gte: b.todayStart } },
          }),
          // actionName = runPagespeed:<strategy>:<trigger> (see lib/usage.ts)
          prisma.usageLog.groupBy({ by: ['actionName'], where: psiWhere, _count: { _all: true } }),
          prisma.usageLog.count({ where: mcpWhere }),
          prisma.usageLog.groupBy({
            by: ['actionName'],
            where: mcpWhere,
            _count: { _all: true },
            orderBy: [{ _count: { actionName: 'desc' } }, { actionName: 'asc' }],
          }),
          prisma.usageLog.groupBy({
            by: ['projectId'],
            where: { ...mcpWhere, projectId: { not: null } },
            _count: { _all: true },
            orderBy: { _count: { projectId: 'desc' } },
          }),
          prisma.usageLog.groupBy({
            by: ['tokenId'],
            where: { ...mcpWhere, tokenId: { not: null } },
            _count: { _all: true },
            orderBy: { _count: { tokenId: 'desc' } },
          }),
        ],
      );

      const projects = await prisma.project.findMany({
        where: { id: { in: byProject.map((r) => r.projectId!) } },
        select: { id: true, slug: true },
      });
      const tokens = await prisma.secretToken.findMany({
        where: { id: { in: byToken.map((r) => r.tokenId!) } },
        select: { id: true, name: true, tokenPrefix: true },
      });
      const slugById = new Map(projects.map((p) => [p.id, p.slug]));
      const tokenById = new Map(tokens.map((t) => [t.id, t]));

      const byTrigger = { CRON: 0, MANUAL: 0 };
      for (const row of psiNames) {
        const trigger = row.actionName.split(':')[2];
        if (trigger === 'CRON' || trigger === 'MANUAL') byTrigger[trigger] += row._count._all;
      }
      const dayMap = new Map(psiDays.map((r) => [r.d, r]));
      const sum = (k: 'total' | 'ok' | 'errors' | 'limited') =>
        psiDays.reduce((a, r) => a + r[k], 0);

      return {
        psi: {
          total: sum('total'),
          success: sum('ok'),
          errors: sum('errors'),
          rateLimited: sum('limited'),
          byTrigger,
          byDay: b.dates.map((date) => {
            const r = dayMap.get(date);
            return {
              date,
              total: r?.total ?? 0,
              success: r?.ok ?? 0,
              errors: r?.errors ?? 0,
              rateLimited: r?.limited ?? 0,
            };
          }),
        },
        mcp: {
          total: mcpTotal,
          byTool: byTool.map((r) => ({ actionName: r.actionName, count: r._count._all })),
          byProject: byProject.flatMap((r) => {
            const projectSlug = slugById.get(r.projectId!);
            return projectSlug ? [{ projectSlug, count: r._count._all }] : [];
          }),
          byToken: byToken.flatMap((r) => {
            const t = tokenById.get(r.tokenId!);
            return t
              ? [
                  {
                    tokenId: t.id,
                    tokenName: t.name,
                    tokenPrefix: `${t.tokenPrefix}…`, // masked like GET /api/tokens
                    count: r._count._all,
                  },
                ]
              : [];
          }),
        },
        dailyLimit: PSI_DAILY_LIMIT,
        today: psiToday,
      } satisfies UsageResponse;
    },
  );
};
