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
} from '@vitalspulse/shared';
import type { FastifyPluginAsync } from 'fastify';
import { z } from 'zod';
import type { PagespeedRun } from '../generated/prisma/client.js';
import { findProjectForUser, isPlatformAdmin } from '../lib/access.js';
import { HttpError } from '../lib/http-error.js';
import { prisma } from '../lib/prisma.js';
import { assertPublicHttpUrl, type LookupFn } from '../lib/ssrf.js';
import { parseWith } from '../lib/validate.js';
import type { AuthUser } from '../plugins/auth.js';
import type { Runner } from '../services/pagespeed/runner.js';
import { withLatestRuns } from '../services/items.js';
import { resolveRange } from '../services/metrics.js';
import {
  isSchedulable,
  meetsMinInterval,
  nextRuns,
  summarizeCron,
} from '../services/schedule-summary.js';
import type { CronScheduler } from '../services/scheduler.js';

export interface ItemRoutesOptions {
  runner: Runner;
  scheduler?: CronScheduler | undefined;
  /** DNS lookup override for the SSRF guard (tests). */
  lookup?: LookupFn | undefined;
}

const NOT_FOUND = 'Item não encontrado';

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
    opportunities: Array.isArray(r.opportunitiesJson)
      ? (r.opportunitiesJson as unknown as Opportunity[])
      : null,
    durationMs: r.durationMs,
    analyzedUrl: r.analyzedUrl,
    pagespeedUrl: r.analyzedUrl ? pagespeedReportUrl(r.analyzedUrl, r.strategy) : null,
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
  const { runner, scheduler, lookup } = opts;
  // The DB write is already committed: a scheduler failure must not turn it into a 500.
  const syncScheduler = (fn: (s: CronScheduler) => void) => {
    if (!scheduler) return;
    try {
      fn(scheduler);
    } catch (err) {
      app.log.error({ err }, 'cron scheduler sync failed');
    }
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
    return { items: await withLatestRuns(items) };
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
      const [full] = await withLatestRuns([item]);
      return reply.code(201).send({ item: full });
    },
  );

  app.patch<{ Params: { id: string } }>('/api/items/:id', auth, async (request) => {
    const patch = parseWith(updateItemSchema, request.body);
    const current = await loadItem(request.params.id, request.user);

    const cronExpression = patch.cronExpression ?? current.cronExpression;
    const timezone = patch.timezone ?? current.timezone;
    const isActive = patch.isActive ?? current.isActive;
    const scheduleChanged = patch.cronExpression !== undefined || patch.timezone !== undefined;
    if (scheduleChanged) checkSchedule(cronExpression, timezone);
    if (patch.url !== undefined) await assertPublicHttpUrl(patch.url, { lookup });

    const item = await prisma.monitoredItem.update({
      where: { id: current.id },
      data: {
        ...patch,
        ...(scheduleChanged ? { scheduleSummary: summarizeCron(cronExpression, timezone) } : {}),
        nextRunAt: isActive ? (nextRuns(cronExpression, timezone, 1)[0] ?? null) : null,
      },
    });
    syncScheduler((sc) => sc.upsert(item));
    const [full] = await withLatestRuns([item]);
    return { item: full };
  });

  app.delete<{ Params: { id: string } }>('/api/items/:id', auth, async (request, reply) => {
    const item = await loadItem(request.params.id, request.user);
    await prisma.monitoredItem.deleteMany({ where: { id: item.id } });
    syncScheduler((sc) => sc.remove(item.id));
    return reply.code(204).send();
  });

  // Manual run: pre-checks (404/400/409) are synchronous; the 15-40s PSI work continues in the
  // background and the web polls the item (lastStatus RUNNING -> SUCCESS/ERROR).
  app.post<{ Params: { id: string } }>('/api/items/:id/run', auth, async (request, reply) => {
    const itemId = request.params.id;
    await loadItem(itemId, request.user);
    // 404/400/409 surface here; once begin resolves the lock is held and lastStatus is RUNNING.
    const { done } = await runner.begin(itemId, { trigger: 'MANUAL', userId: request.user.id });
    done.catch((err: unknown) => {
      request.log.error({ err, itemId }, 'manual run failed in background');
    });
    return reply.code(202).send({ status: 'RUNNING' } satisfies ManualRunResponse);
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
