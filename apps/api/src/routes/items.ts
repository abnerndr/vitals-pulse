import {
  createItemSchema,
  cronPreviewQuerySchema,
  DEFAULT_TIMEZONE,
  isValidCron,
  isValidTimezone,
  metricsStrategySchema,
  periodFields,
  periodSchema,
  refineCustomPeriod,
  updateItemSchema,
  type CronPreview,
  type ItemRunsResponse,
  type ManualRunResponse,
  pagespeedReportUrl,
  type Opportunity,
  type RunResponse,
  type RunSample,
} from '@vitalspulse/shared';
import type { FastifyPluginAsync } from 'fastify';
import { z } from 'zod';
import type { MonitoredItem, PagespeedRun } from '../generated/prisma/client.js';
import { findProjectForUser, isPlatformAdmin } from '../lib/access.js';
import { HttpError } from '../lib/http-error.js';
import { prisma } from '../lib/prisma.js';
import { assertPublicHttpUrl, type LookupFn } from '../lib/ssrf.js';
import { parseWith } from '../lib/validate.js';
import type { AuthUser } from '../plugins/auth.js';
import { withLatestRuns } from '../services/items.js';
import { resolveRange } from '../services/metrics.js';
import {
  isSchedulable,
  meetsMinInterval,
  nextRuns,
  summarizeCron,
} from '../services/schedule-summary.js';
import type { CollectQueue } from '../services/queue/queue.js';
import type { CronScheduler } from '../services/scheduler.js';

export interface ItemRoutesOptions {
  /** Collect queue for "Rodar agora" and the queued counts; without it manual runs answer 503. */
  queue?: CollectQueue | undefined;
  scheduler?: CronScheduler | undefined;
  /** DNS lookup override for the SSRF guard (tests). */
  lookup?: LookupFn | undefined;
}

const NOT_FOUND = 'Item não encontrado';
const QUEUE_UNAVAILABLE = 'Fila indisponível, tente novamente em instantes';

const jsonArray = <T>(v: unknown): T[] | null => (Array.isArray(v) ? (v as T[]) : null);

function toRun(r: PagespeedRun): RunResponse {
  return {
    id: r.id,
    itemId: r.itemId,
    projectId: r.projectId,
    strategy: r.strategy,
    triggerType: r.triggerType,
    status: r.status,
    errorMessage: r.errorMessage,
    performanceScore: r.performanceScore,
    accessibilityScore: r.accessibilityScore,
    bestPracticesScore: r.bestPracticesScore,
    seoScore: r.seoScore,
    lcpMs: r.lcpMs,
    fieldInpMs: r.fieldInpMs,
    cls: r.cls,
    fcpMs: r.fcpMs,
    serverResponseMs: r.serverResponseMs,
    speedIndexMs: r.speedIndexMs,
    tbtMs: r.tbtMs,
    cruxOverallCategory: r.cruxOverallCategory,
    opportunities: jsonArray<Opportunity>(r.opportunitiesJson),
    durationMs: r.durationMs,
    analyzedUrl: r.analyzedUrl,
    pagespeedUrl: r.analyzedUrl ? pagespeedReportUrl(r.analyzedUrl, r.strategy) : null,
    fieldLcpMs: r.fieldLcpMs,
    fieldCls: r.fieldCls,
    fieldFcpMs: r.fieldFcpMs,
    fieldTtfbMs: r.fieldTtfbMs,
    fieldScope: r.fieldScope,
    scheduledFor: r.scheduledFor?.toISOString() ?? null,
    sampleCount: r.sampleCount,
    samples: jsonArray<RunSample>(r.samplesJson),
    lighthouseVersion: r.lighthouseVersion,
    fetchTime: r.fetchTime?.toISOString() ?? null,
    runWarnings: jsonArray<string>(r.runWarnings),
    executedAt: r.executedAt.toISOString(),
  };
}

/** Validates cron (shared syntax + node-cron), timezone and the 15-minute minimum interval; throws HttpError 400 when invalid. */
function checkSchedule(expression: string, timezone: string): void {
  if (!isValidCron(expression) || !isSchedulable(expression)) {
    throw new HttpError(400, 'Expressão cron inválida');
  }
  if (!isValidTimezone(timezone)) throw new HttpError(400, 'Fuso horário inválido');
  if (!meetsMinInterval(expression, timezone)) {
    throw new HttpError(400, 'O intervalo mínimo entre execuções é de 15 minutos');
  }
}

const runsQuerySchema = z
  .object({
    ...periodFields,
    period: periodSchema.default('30d'),
    strategy: metricsStrategySchema.default('all'),
    limit: z.coerce.number().int().min(1).max(200).default(50),
  })
  .superRefine(refineCustomPeriod);

export const itemRoutes: FastifyPluginAsync<ItemRoutesOptions> = async (app, opts) => {
  const { queue, scheduler, lookup } = opts;
  // The DB write is already committed: a scheduler failure must not turn it into a 500.
  const syncScheduler = (fn: (s: CronScheduler) => void) => {
    if (!scheduler) return;
    try {
      fn(scheduler);
    } catch (err) {
      app.log.error({ err }, 'cron scheduler sync failed');
    }
  };
  // Queue counts are decoration: while Redis is down the list still answers (counts 0).
  const withRuns = async (items: MonitoredItem[]) => {
    let pending: Map<string, number> | undefined;
    if (queue && items.length > 0) {
      try {
        pending = await queue.pendingCounts(items.map((i) => i.id));
      } catch (err) {
        app.log.warn({ err }, 'queue counts unavailable');
      }
    }
    return withLatestRuns(items, pending);
  };
  // Any authenticated user (ADMIN and MEMBER) may manage items (spec §3.4).
  const auth = { preHandler: [app.requireAuth] };

  const loadItem = async (id: string, user: AuthUser) => {
    const item = await prisma.monitoredItem.findFirst({
      where: {
        id,
        ...(isPlatformAdmin(user) ? {} : { project: { organizationId: user.organizationId } }),
      },
    });
    if (!item) throw new HttpError(404, NOT_FOUND);
    return item;
  };

  app.get<{ Params: { slug: string } }>('/api/projects/:slug/items', auth, async (request) => {
    const project = await findProjectForUser(request.user, { slug: request.params.slug });
    const items = await prisma.monitoredItem.findMany({
      where: { projectId: project.id },
      orderBy: { createdAt: 'asc' },
    });
    return { items: await withRuns(items) };
  });

  app.post<{ Params: { slug: string } }>(
    '/api/projects/:slug/items',
    auth,
    async (request, reply) => {
      const input = parseWith(createItemSchema, request.body);
      const project = await findProjectForUser(request.user, { slug: request.params.slug });
      checkSchedule(input.cronExpression, input.timezone);
      await assertPublicHttpUrl(input.url, { lookup });

      const item = await prisma.monitoredItem.create({
        data: {
          projectId: project.id,
          label: input.label,
          url: input.url,
          strategy: input.strategy,
          cronExpression: input.cronExpression,
          timezone: input.timezone,
          isActive: input.isActive,
          scheduleSummary: summarizeCron(input.cronExpression, input.timezone),
          nextRunAt: input.isActive
            ? (nextRuns(input.cronExpression, input.timezone, 1)[0] ?? null)
            : null,
        },
      });
      syncScheduler((sc) => sc.upsert(item));
      const [full] = await withRuns([item]);
      return reply.code(201).send({ item: full });
    },
  );

  app.patch<{ Params: { id: string } }>('/api/items/:id', auth, async (request) => {
    const patch = parseWith(updateItemSchema, request.body);
    const current = await loadItem(request.params.id, request.user);

    const cronExpression = patch.cronExpression ?? current.cronExpression;
    const timezone = patch.timezone ?? current.timezone;
    const isActive = patch.isActive ?? current.isActive;
    // Compared by value: the web form sends the unchanged schedule on every edit.
    const scheduleChanged =
      (patch.cronExpression !== undefined && patch.cronExpression !== current.cronExpression) ||
      (patch.timezone !== undefined && patch.timezone !== current.timezone);
    if (scheduleChanged) checkSchedule(cronExpression, timezone);
    if (patch.url !== undefined) await assertPublicHttpUrl(patch.url, { lookup });

    const item = await prisma.monitoredItem.update({
      where: { id: current.id },
      data: {
        ...patch,
        ...(scheduleChanged ? { scheduleSummary: summarizeCron(cronExpression, timezone) } : {}),
        // A past nextRunAt marks ticks missed during an outage (reconcile enqueues them): only a new
        // schedule or a pause/resume resets it.
        ...(scheduleChanged || isActive !== current.isActive
          ? { nextRunAt: isActive ? (nextRuns(cronExpression, timezone, 1)[0] ?? null) : null }
          : {}),
      },
    });
    syncScheduler((sc) => sc.upsert(item));
    const [full] = await withRuns([item]);
    return { item: full };
  });

  app.delete<{ Params: { id: string } }>('/api/items/:id', auth, async (request, reply) => {
    const item = await loadItem(request.params.id, request.user);
    await prisma.monitoredItem.deleteMany({ where: { id: item.id } });
    syncScheduler((sc) => sc.remove(item.id));
    return reply.code(204).send();
  });

  // Manual run: 404/400 are synchronous; the collection itself goes through the queue (one per
  // site at a time) and the web polls the item (QUEUED -> RUNNING -> SUCCESS/ERROR). Repeated
  // clicks while one is waiting reuse it (still 202).
  app.post<{ Params: { id: string } }>('/api/items/:id/run', auth, async (request, reply) => {
    const item = await loadItem(request.params.id, request.user);
    await assertPublicHttpUrl(item.url, { lookup });
    if (!queue) throw new HttpError(503, QUEUE_UNAVAILABLE);
    try {
      await queue.enqueueManual(item.id, request.user.id);
    } catch (err) {
      request.log.error({ err, itemId: item.id }, 'manual run enqueue failed');
      throw new HttpError(503, QUEUE_UNAVAILABLE);
    }
    return reply.code(202).send({ status: 'QUEUED' } satisfies ManualRunResponse);
  });

  app.get<{ Params: { id: string } }>('/api/items/:id/runs', auth, async (request) => {
    const item = await loadItem(request.params.id, request.user);
    const q = parseWith(runsQuerySchema, request.query);
    const range = await resolveRange(q.period, q.startDate, q.endDate);
    const runs = await prisma.pagespeedRun.findMany({
      where: {
        itemId: item.id,
        executedAt: { gte: range.start, lt: range.end },
        ...(q.strategy === 'all'
          ? {}
          : { strategy: q.strategy === 'mobile' ? 'MOBILE' : 'DESKTOP' }),
      },
      orderBy: { executedAt: 'desc' },
      take: q.limit,
    });
    return { runs: runs.map(toRun) } satisfies ItemRunsResponse;
  });

  // Used by the web cron builder: live preview and "modo avançado" backend validation.
  app.get('/api/cron/preview', auth, async (request): Promise<CronPreview> => {
    const { expression, timezone } = parseWith(cronPreviewQuerySchema, request.query);
    const tz = timezone || DEFAULT_TIMEZONE;
    try {
      checkSchedule(expression, tz);
    } catch (err) {
      if (err instanceof HttpError) {
        throw new HttpError(400, err.message, { valid: false });
      }
      throw err;
    }
    return {
      valid: true,
      summary: summarizeCron(expression, tz),
      nextRuns: nextRuns(expression, tz, 3).map((d) => d.toISOString()),
    };
  });
};
