import { metricsQuerySchema } from '@vitalspulse/shared';
import type { FastifyPluginAsync } from 'fastify';
import { findProjectForUser } from '../lib/access.js';
import { HttpError } from '../lib/http-error.js';
import { prisma } from '../lib/prisma.js';
import { parseWith } from '../lib/validate.js';
import { getProjectMetrics, resolveRange } from '../services/metrics.js';

export const metricsRoutes: FastifyPluginAsync = async (app) => {
  app.get<{ Params: { slug: string } }>(
    '/api/projects/:slug/metrics',
    { preHandler: [app.requireAuth] },
    async (request) => {
      const q = parseWith(metricsQuerySchema, request.query);
      const project = await findProjectForUser(request.user, { slug: request.params.slug });
      if (q.itemId) {
        const item = await prisma.monitoredItem.findFirst({
          where: { id: q.itemId, projectId: project.id },
          select: { id: true },
        });
        if (!item) throw new HttpError(400, 'Item não pertence ao projeto');
      }
      const range = await resolveRange(q.period, q.startDate, q.endDate);
      return getProjectMetrics(project.id, { range, strategy: q.strategy, itemId: q.itemId });
    },
  );
};
