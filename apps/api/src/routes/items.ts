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
  type ItemLatestRun,
  type ItemResponse,
  type ItemWithRuns,
  type Opportunity,
  type RunResponse,
} from '@vitalspulse/shared';
import type { FastifyPluginAsync } from 'fastify';
import { z } from 'zod';
import { Prisma, type MonitoredItem, type PagespeedRun } from '../generated/prisma/client.js';
import { HttpError } from '../lib/http-error.js';
import { prisma } from '../lib/prisma.js';
import { assertPublicHttpUrl, type LookupFn } from '../lib/ssrf.js';
import { parseWith } from '../lib/validate.js';
import type { Runner } from '../services/pagespeed/runner.js';
import { resolveRange } from '../services/metrics.js';
import { isSchedulable, nextRuns, summarizeCron } from '../services/schedule-summary.js';
import type { CronScheduler } from '../services/scheduler.js';

export interface ItemRoutesOptions {
  runner: Runner;
  scheduler?: CronScheduler | undefined;
  /** DNS lookup override for the SSRF guard (tests). */
  lookup?: LookupFn | undefined;
}

const NOT_FOUND = 'Item não encontrado';

function toItem(i: MonitoredItem): ItemResponse {
  return {
    id: i.id,
    projectId: i.projectId,
    label: i.label,
    url: i.url,
    strategy: i.strategy,
    cronExpression: i.cronExpression,
    scheduleSummary: i.scheduleSummary,
    timezone: i.timezone,
    isActive: i.isActive,
    lastRunAt: i.lastRunAt?.toISOString() ?? null,
    nextRunAt: i.nextRunAt?.toISOString() ?? null,
    lastStatus: i.lastStatus,
    createdAt: i.createdAt.toISOString(),
    updatedAt: i.updatedAt.toISOString(),
  };
}

type LatestRow = Omit<ItemLatestRun, 'executedAt' | 'status'> & {
  itemId: string;
  strategy: 'MOBILE' | 'DESKTOP';
  status: 'SUCCESS' | 'ERROR';
  executedAt: Date;
};

function toLatest(r: LatestRow): ItemLatestRun {
  return {
    status: r.status,
    performanceScore: r.performanceScore,
    accessibilityScore: r.accessibilityScore,
    bestPracticesScore: r.bestPracticesScore,
    seoScore: r.seoScore,
    lcpMs: r.lcpMs,
    inpMs: r.inpMs,
    cls: r.cls,
    executedAt: r.executedAt.toISOString(),
  };
}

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
    inpMs: r.inpMs,
    cls: r.cls,
    fcpMs: r.fcpMs,
    ttfbMs: r.ttfbMs,
    speedIndexMs: r.speedIndexMs,
    tbtMs: r.tbtMs,
    cruxOverallCategory: r.cruxOverallCategory,
    opportunities: Array.isArray(r.opportunitiesJson)
      ? (r.opportunitiesJson as unknown as Opportunity[])
      : null,
    durationMs: r.durationMs,
    executedAt: r.executedAt.toISOString(),
  };
}

/** Attaches the latest run per strategy (most recent, success or error) to each item. */
export async function withLatestRuns(items: MonitoredItem[]): Promise<ItemWithRuns[]> {
  if (items.length === 0) return [];
  // Latest run per (item, strategy), only the columns the list needs (never opportunitiesJson).
  const runs = await prisma.$queryRaw<LatestRow[]>(Prisma.sql`
    SELECT DISTINCT ON ("itemId", strategy)
           "itemId", strategy::text AS strategy, status::text AS status,
           "performanceScore", "accessibilityScore", "bestPracticesScore", "seoScore",
           "lcpMs", "inpMs", cls, "executedAt"
    FROM pagespeed_runs
    WHERE "itemId" IN (${Prisma.join(items.map((i) => i.id))})
    ORDER BY "itemId", strategy, "executedAt" DESC`);
  return items.map((item) => {
    const mine = runs.filter((r) => r.itemId === item.id);
    const pick = (s: 'MOBILE' | 'DESKTOP') => {
      const r = mine.find((x) => x.strategy === s);
      return r ? toLatest(r) : null;
    };
    return { ...toItem(item), latestRuns: { MOBILE: pick('MOBILE'), DESKTOP: pick('DESKTOP') } };
  });
}

/** Validates cron (shared syntax + node-cron) and timezone; throws HttpError 400 when invalid. */
function checkSchedule(expression: string, timezone: string): void {
  if (!isValidCron(expression) || !isSchedulable(expression)) {
    throw new HttpError(400, 'Expressão cron inválida');
  }
  if (!isValidTimezone(timezone)) throw new HttpError(400, 'Fuso horário inválido');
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

  const loadItem = async (id: string) => {
    const item = await prisma.monitoredItem.findUnique({ where: { id } });
    if (!item) throw new HttpError(404, NOT_FOUND);
    return item;
  };

  app.get<{ Params: { slug: string } }>('/api/projects/:slug/items', auth, async (request) => {
    const project = await prisma.project.findUnique({ where: { slug: request.params.slug } });
    if (!project) throw new HttpError(404, 'Projeto não encontrado');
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
      const project = await prisma.project.findUnique({ where: { slug: request.params.slug } });
      if (!project) throw new HttpError(404, 'Projeto não encontrado');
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
    const current = await loadItem(request.params.id);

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
    const item = await loadItem(request.params.id);
    await prisma.monitoredItem.deleteMany({ where: { id: item.id } });
    syncScheduler((sc) => sc.remove(item.id));
    return reply.code(204).send();
  });

  // Manual run: pre-checks (404/400/409) are synchronous; the 15-40s PSI work continues in the
  // background and the web polls the item (lastStatus RUNNING -> SUCCESS/ERROR).
  app.post<{ Params: { id: string } }>('/api/items/:id/run', auth, async (request, reply) => {
    const itemId = request.params.id;
    // 404/400/409 surface here; once begin resolves the lock is held and lastStatus is RUNNING.
    const { done } = await runner.begin(itemId, { trigger: 'MANUAL', userId: request.user.id });
    done.catch((err: unknown) => {
      request.log.error({ err, itemId }, 'manual run failed in background');
    });
    return reply.code(202).send({ status: 'RUNNING' });
  });

  app.get<{ Params: { id: string } }>('/api/items/:id/runs', auth, async (request) => {
    const item = await loadItem(request.params.id);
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
    return { runs: runs.map(toRun) };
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
