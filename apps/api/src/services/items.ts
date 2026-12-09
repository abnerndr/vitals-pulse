import type { ItemLatestRun, ItemResponse, ItemWithRuns } from '@vitalspulse/shared';
import { Prisma, type MonitoredItem } from '../generated/prisma/client.js';
import { prisma } from '../lib/prisma.js';
import { performanceRange } from './pagespeed/samples.js';

function toItem(i: MonitoredItem, pending: number): ItemResponse {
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
    // The running job is still in the pending set until it finishes: do not count it as waiting.
    queuedCount: Math.max(0, pending - (i.lastStatus === 'RUNNING' ? 1 : 0)),
    createdAt: i.createdAt.toISOString(),
    updatedAt: i.updatedAt.toISOString(),
  };
}

type LatestRow = Omit<
  ItemLatestRun,
  'executedAt' | 'status' | 'performanceRange' | 'scheduledFor'
> & {
  itemId: string;
  strategy: 'MOBILE' | 'DESKTOP';
  status: 'SUCCESS' | 'ERROR';
  /** Only the performance score of each sample (extracted in SQL, never the whole JSON). */
  sampleScores: unknown;
  scheduledFor: Date | null;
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
    cls: r.cls,
    fcpMs: r.fcpMs,
    tbtMs: r.tbtMs,
    speedIndexMs: r.speedIndexMs,
    fieldScope: r.fieldScope,
    fieldLcpMs: r.fieldLcpMs,
    fieldInpMs: r.fieldInpMs,
    fieldCls: r.fieldCls,
    fieldFcpMs: r.fieldFcpMs,
    fieldTtfbMs: r.fieldTtfbMs,
    sampleCount: r.sampleCount,
    performanceRange: performanceRange(r.sampleScores),
    scheduledFor: r.scheduledFor?.toISOString() ?? null,
    executedAt: r.executedAt.toISOString(),
  };
}

/**
 * Attaches the latest run per strategy (most recent, success or error) to each item.
 * `pending` holds each item's pending-set size from the collect queue (missing = 0).
 */
export async function withLatestRuns(
  items: MonitoredItem[],
  pending: Map<string, number> = new Map(),
): Promise<ItemWithRuns[]> {
  if (items.length === 0) return [];
  // Latest run per (item, strategy), only the columns the list needs (never opportunitiesJson).
  const runs = await prisma.$queryRaw<LatestRow[]>(Prisma.sql`
    SELECT DISTINCT ON ("itemId", strategy)
           "itemId", strategy::text AS strategy, status::text AS status,
           "performanceScore", "accessibilityScore", "bestPracticesScore", "seoScore",
           "lcpMs", cls, "fcpMs", "tbtMs", "speedIndexMs",
           "fieldScope"::text AS "fieldScope", "fieldLcpMs", "fieldInpMs", "fieldCls",
           "fieldFcpMs", "fieldTtfbMs", "sampleCount", "scheduledFor", "executedAt",
           CASE WHEN jsonb_typeof("samplesJson") = 'array'
                THEN (SELECT jsonb_agg(s -> 'performanceScore') FROM jsonb_array_elements("samplesJson") s)
           END AS "sampleScores"
    FROM pagespeed_runs
    WHERE "itemId" IN (${Prisma.join(items.map((i) => i.id))})
    ORDER BY "itemId", strategy, "executedAt" DESC`);
  return items.map((item) => {
    const mine = runs.filter((r) => r.itemId === item.id);
    const pick = (s: 'MOBILE' | 'DESKTOP') => {
      const r = mine.find((x) => x.strategy === s);
      return r ? toLatest(r) : null;
    };
    return {
      ...toItem(item, pending.get(item.id) ?? 0),
      latestRuns: { MOBILE: pick('MOBILE'), DESKTOP: pick('DESKTOP') },
    };
  });
}
