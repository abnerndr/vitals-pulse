import type { FastifyPluginAsync, FastifyReply } from 'fastify';
import { z } from 'zod';
import { HttpError } from '../lib/http-error.js';
import { prisma } from '../lib/prisma.js';
import { parseWith } from '../lib/validate.js';
import {
  loadMetricsReport,
  renderMetricsReport,
  reportFilename,
  REPORT_RANGES,
  type ReportRange,
} from '../services/report.js';

const querySchema = z.object({
  range: z.enum(REPORT_RANGES),
});

function sendReport(reply: FastifyReply, html: string, filename: string) {
  return reply
    .header('content-disposition', `attachment; filename="${filename}"`)
    .header('cache-control', 'no-store')
    .type('text/html; charset=utf-8')
    .send(html);
}

export const reportRoutes: FastifyPluginAsync = async (app) => {
  const auth = { preHandler: [app.requireAuth] };

  app.get('/api/projects/:slug/report', auth, async (request, reply) => {
    const { range } = parseWith(querySchema, request.query);
    const slug = (request.params as { slug: string }).slug;
    const project = await prisma.project.findUnique({ where: { slug } });
    if (!project) throw new HttpError(404, 'Projeto não encontrado');
    const report = await loadMetricsReport({
      projectId: project.id,
      projectName: project.name,
      projectSlug: project.slug,
      range: range as ReportRange,
    });
    return sendReport(reply, renderMetricsReport(report), reportFilename(report));
  });

  app.get('/api/items/:id/report', auth, async (request, reply) => {
    const { range } = parseWith(querySchema, request.query);
    const id = (request.params as { id: string }).id;
    const item = await prisma.monitoredItem.findUnique({
      where: { id },
      include: { project: { select: { id: true, name: true, slug: true } } },
    });
    if (!item) throw new HttpError(404, 'Item não encontrado');
    const report = await loadMetricsReport({
      projectId: item.project.id,
      projectName: item.project.name,
      projectSlug: item.project.slug,
      range: range as ReportRange,
      itemId: item.id,
    });
    return sendReport(reply, renderMetricsReport(report), reportFilename(report, item.label));
  });
};
