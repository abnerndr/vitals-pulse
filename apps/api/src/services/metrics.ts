import type {
  MetricsAverages,
  MetricsByItem,
  MetricsGranularity,
  MetricsSeriesPoint,
  MetricsStrategy,
  Period,
  ProjectMetrics,
} from '@vitalspulse/shared';
import { Prisma } from '../generated/prisma/client.js';
import { HttpError } from '../lib/http-error.js';
import { prisma } from '../lib/prisma.js';
import { STATS_TIMEZONE } from '../lib/stats.js';

export interface ResolvedRange {
  /** Inclusive start, exclusive end. */
  start: Date;
  end: Date;
  previousStart: Date;
  previousEnd: Date;
  timezone: string;
}

const PRESET_DAYS: Record<Exclude<Period, 'custom'>, number> = {
  '7d': 7,
  '30d': 30,
  '90d': 90,
  '180d': 180,
  '365d': 365,
};
const DAY_MS = 24 * 60 * 60 * 1000;
const DATE_ONLY = /^\d{4}-\d{2}-\d{2}$/;

/** Local-midnight instant of `offsetDays` days from the given local date (Postgres handles DST). */
async function localMidnight(dateOrNow: string | 'now', offsetDays: number, tz: string) {
  const rows = await prisma.$queryRaw<{ ts: Date }[]>(Prisma.sql`
    SELECT ((CASE WHEN ${dateOrNow}::text = 'now'
                  THEN (now() AT TIME ZONE ${tz}::text)::date
                  ELSE ${dateOrNow}::text::date END) + ${offsetDays}::int)::timestamp
           AT TIME ZONE ${tz}::text AS ts`);
  return rows[0]!.ts;
}

/**
 * Resolves the filter to [start, end) plus the equally long period right before it.
 * Presets cover N local calendar days ending today (inclusive). Custom accepts YYYY-MM-DD
 * (whole local days, end inclusive) or full ISO datetimes.
 */
export async function resolveRange(
  period: Period,
  startDate?: string,
  endDate?: string,
  tz: string = STATS_TIMEZONE,
): Promise<ResolvedRange> {
  if (period !== 'custom') {
    const days = PRESET_DAYS[period];
    const [start, end, previousStart] = await Promise.all([
      localMidnight('now', -(days - 1), tz),
      localMidnight('now', 1, tz),
      localMidnight('now', -(2 * days - 1), tz),
    ]);
    return { start, end, previousStart, previousEnd: start, timezone: tz };
  }
  if (!startDate || !endDate) throw new HttpError(400, 'startDate e endDate são obrigatórios');
  const start = DATE_ONLY.test(startDate)
    ? await localMidnight(startDate, 0, tz)
    : new Date(startDate);
  const end = DATE_ONLY.test(endDate) ? await localMidnight(endDate, 1, tz) : new Date(endDate);
  if (!(end.getTime() > start.getTime())) throw new HttpError(400, 'Intervalo inválido');
  return {
    start,
    end,
    previousStart: new Date(start.getTime() - (end.getTime() - start.getTime())),
    previousEnd: start,
    timezone: tz,
  };
}

export function granularityFor(range: Pick<ResolvedRange, 'start' | 'end'>): MetricsGranularity {
  const days = Math.round((range.end.getTime() - range.start.getTime()) / DAY_MS);
  if (days <= 31) return 'day';
  if (days <= 180) return 'week';
  return 'month';
}

const round = (v: number | null | undefined, digits: number): number | null =>
  v === null || v === undefined ? null : Number(v.toFixed(digits));

/** [response key, column, rounding digits] of every averaged metric. */
export const AVG_KEYS = [
  ['performance', 'performanceScore', 1],
  ['accessibility', 'accessibilityScore', 1],
  ['bestPractices', 'bestPracticesScore', 1],
  ['seo', 'seoScore', 1],
  ['lcpMs', 'lcpMs', 0],
  ['inpMs', 'fieldInpMs', 0],
  ['cls', 'cls', 4],
  ['fcpMs', 'fcpMs', 0],
  ['ttfbMs', 'serverResponseMs', 0],
  ['tbtMs', 'tbtMs', 0],
  ['speedIndexMs', 'speedIndexMs', 0],
] as const satisfies readonly (readonly [keyof MetricsAverages, string, number])[];

export interface MetricsFilter {
  range: ResolvedRange;
  strategy: MetricsStrategy;
  itemId?: string | undefined;
}

function whereFor(projectId: string, f: MetricsFilter, start: Date, end: Date) {
  return {
    projectId,
    status: 'SUCCESS' as const,
    executedAt: { gte: start, lt: end },
    ...(f.strategy === 'all'
      ? {}
      : { strategy: f.strategy === 'mobile' ? ('MOBILE' as const) : ('DESKTOP' as const) }),
    ...(f.itemId ? { itemId: f.itemId } : {}),
  };
}

/** SUCCESS-run averages in [start, end): rounded (`out`), unrounded (`raw`) and run count. */
export async function averages(projectId: string, f: MetricsFilter, start: Date, end: Date) {
  const agg = await prisma.pagespeedRun.aggregate({
    where: whereFor(projectId, f, start, end),
    _count: { _all: true },
    _avg: {
      performanceScore: true,
      accessibilityScore: true,
      bestPracticesScore: true,
      seoScore: true,
      lcpMs: true,
      fieldInpMs: true,
      cls: true,
      fcpMs: true,
      serverResponseMs: true,
      tbtMs: true,
      speedIndexMs: true,
    },
  });
  const raw = {} as Record<keyof MetricsAverages, number | null>;
  const out = {} as MetricsAverages;
  for (const [key, col, digits] of AVG_KEYS) {
    raw[key] = agg._avg[col];
    out[key] = round(agg._avg[col], digits);
  }
  return { out, raw, count: agg._count._all };
}

type SeriesRow = {
  bucket: string;
  performance: number | null;
  accessibility: number | null;
  bestPractices: number | null;
  seo: number | null;
  lcpMs: number | null;
  cls: number | null;
  inpMs: number | null;
};

async function series(
  projectId: string,
  f: MetricsFilter,
  granularity: MetricsGranularity,
): Promise<MetricsSeriesPoint[]> {
  const { start, end } = f.range;
  const strategyFilter =
    f.strategy === 'all'
      ? Prisma.empty
      : Prisma.sql`AND strategy = ${f.strategy === 'mobile' ? 'MOBILE' : 'DESKTOP'}::"RunStrategy"`;
  const itemFilter = f.itemId ? Prisma.sql`AND "itemId" = ${f.itemId}` : Prisma.empty;
  // Prisma stores UTC `timestamp(3)` (no zone): convert to local wall-clock before bucketing.
  const rows = await prisma.$queryRaw<SeriesRow[]>(Prisma.sql`
    SELECT to_char(date_trunc(${granularity}::text,
             ("executedAt" AT TIME ZONE 'UTC') AT TIME ZONE ${f.range.timezone}::text), 'YYYY-MM-DD') AS bucket,
           (avg("performanceScore"))::float8 AS performance,
           (avg("accessibilityScore"))::float8 AS accessibility,
           (avg("bestPracticesScore"))::float8 AS "bestPractices",
           (avg("seoScore"))::float8 AS seo,
           (avg("lcpMs"))::float8 AS "lcpMs",
           (avg("cls"))::float8 AS cls,
           (avg("fieldInpMs"))::float8 AS "inpMs"
    FROM pagespeed_runs
    WHERE "projectId" = ${projectId}
      AND status = 'SUCCESS'
      AND "executedAt" >= (${start.toISOString()}::timestamptz AT TIME ZONE 'UTC')
      AND "executedAt" <  (${end.toISOString()}::timestamptz AT TIME ZONE 'UTC')
      ${strategyFilter}
      ${itemFilter}
    GROUP BY 1
    ORDER BY 1`);
  return rows.map((r) => ({
    bucket: r.bucket,
    performance: round(r.performance, 1),
    accessibility: round(r.accessibility, 1),
    bestPractices: round(r.bestPractices, 1),
    seo: round(r.seo, 1),
    lcpMs: round(r.lcpMs, 0),
    cls: round(r.cls, 4),
    inpMs: round(r.inpMs, 0),
  }));
}

async function byItem(projectId: string, f: MetricsFilter): Promise<MetricsByItem[]> {
  const [groups, items] = await Promise.all([
    prisma.pagespeedRun.groupBy({
      by: ['itemId'],
      where: whereFor(projectId, f, f.range.start, f.range.end),
      _count: { _all: true },
      _avg: { performanceScore: true, lcpMs: true, cls: true, fieldInpMs: true },
    }),
    prisma.monitoredItem.findMany({
      where: { projectId, ...(f.itemId ? { id: f.itemId } : {}) },
      select: { id: true, label: true, url: true },
    }),
  ]);
  const stats = new Map(groups.map((g) => [g.itemId, g]));
  return items
    .map((it) => {
      const g = stats.get(it.id);
      return {
        itemId: it.id,
        label: it.label,
        url: it.url,
        performance: round(g?._avg.performanceScore, 1),
        lcpMs: round(g?._avg.lcpMs, 0),
        cls: round(g?._avg.cls, 4),
        inpMs: round(g?._avg.fieldInpMs, 0),
        runsCount: g?._count._all ?? 0,
      };
    })
    .sort((a, b) => a.label.localeCompare(b.label));
}

/** Aggregated metrics for a project (averages, comparison with previous period, series, per item). */
export async function getProjectMetrics(
  projectId: string,
  filter: MetricsFilter,
): Promise<ProjectMetrics> {
  const { range } = filter;
  const granularity = granularityFor(range);
  const [current, previous, points, items] = await Promise.all([
    averages(projectId, filter, range.start, range.end),
    averages(projectId, filter, range.previousStart, range.previousEnd),
    series(projectId, filter, granularity),
    byItem(projectId, filter),
  ]);
  const delta = {} as MetricsAverages;
  for (const [key, , digits] of AVG_KEYS) {
    const c = current.raw[key];
    const p = previous.raw[key];
    delta[key] = c === null || p === null ? null : round(c - p, digits);
  }
  return {
    range: {
      start: range.start.toISOString(),
      end: range.end.toISOString(),
      previousStart: range.previousStart.toISOString(),
      previousEnd: range.previousEnd.toISOString(),
    },
    current: current.out,
    previous: { ...previous.out, runsCount: previous.count },
    delta,
    runsCount: current.count,
    granularity,
    series: points,
    byItem: items,
  };
}
