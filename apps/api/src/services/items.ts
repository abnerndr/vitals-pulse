import type { ItemLatestRun, ItemResponse, ItemWithRuns } from '@vitalspulse/shared';
import { Prisma, type MonitoredItem } from '../generated/prisma/client.js';
import { prisma } from '../lib/prisma.js';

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
    fieldInpMs: r.fieldInpMs,
    cls: r.cls,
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
           "lcpMs", "fieldInpMs", cls, "executedAt"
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
