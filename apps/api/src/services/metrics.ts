import type {
  FieldAverages,
  FieldDelta,
  FieldScope,
  MetricsAverages,
  MetricsByItem,
  MetricsGranularity,
  MetricsSeriesPoint,
  Period,
  ProjectMetrics,
  ScoreStrategy,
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

/** [response key, column, rounding digits] of every lab (Lighthouse) average. */
export const LAB_AVG_KEYS = [
  ['performance', 'performanceScore', 1],
  ['accessibility', 'accessibilityScore', 1],
  ['bestPractices', 'bestPracticesScore', 1],
  ['seo', 'seoScore', 1],
  ['lcpMs', 'lcpMs', 0],
  ['cls', 'cls', 4],
  ['fcpMs', 'fcpMs', 0],
  ['tbtMs', 'tbtMs', 0],
  ['speedIndexMs', 'speedIndexMs', 0],
] as const satisfies readonly (readonly [keyof MetricsAverages, string, number])[];

/** [response key, column, rounding digits] of every field (CrUX) average. */
export const FIELD_AVG_KEYS = [
  ['lcpMs', 'fieldLcpMs', 0],
  ['inpMs', 'fieldInpMs', 0],
  ['cls', 'fieldCls', 4],
  ['fcpMs', 'fieldFcpMs', 0],
  ['ttfbMs', 'fieldTtfbMs', 0],
] as const satisfies readonly (readonly [keyof FieldDelta, string, number])[];

export interface MetricsFilter {
  range: ResolvedRange;
  strategy: ScoreStrategy;
  itemId?: string | undefined;
}

const runStrategy = (s: ScoreStrategy): 'MOBILE' | 'DESKTOP' =>
  s === 'mobile' ? 'MOBILE' : 'DESKTOP';

function whereFor(projectId: string, f: MetricsFilter, start: Date, end: Date) {
  return {
    projectId,
    status: 'SUCCESS' as const,
    executedAt: { gte: start, lt: end },
    strategy: runStrategy(f.strategy),
    ...(f.itemId ? { itemId: f.itemId } : {}),
  };
}

/** Lab averages of SUCCESS runs in [start, end): rounded (`out`), unrounded (`raw`) and run count. */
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
      cls: true,
      fcpMs: true,
      tbtMs: true,
      speedIndexMs: true,
    },
  });
  const raw = {} as Record<keyof MetricsAverages, number | null>;
  const out = {} as MetricsAverages;
  for (const [key, col, digits] of LAB_AVG_KEYS) {
    raw[key] = agg._avg[col];
    out[key] = round(agg._avg[col], digits);
  }
  return { out, raw, count: agg._count._all };
}

type FieldRow = {
  scope: FieldScope;
  n: number;
  lcpMs: number | null;
  inpMs: number | null;
  cls: number | null;
  fcpMs: number | null;
  ttfbMs: number | null;
};

/**
 * Field (CrUX) averages of SUCCESS runs in [start, end), never mixing scopes: the URL-scope runs
 * when there is any; otherwise the ORIGIN-scope runs averaged per origin first, so a site with many
 * monitored pages counts once. Runs without a field scope (older ones) are ignored.
 * `count` is the number of runs used.
 */
export async function fieldAverages(
  projectId: string,
  f: MetricsFilter,
  start: Date,
  end: Date,
): Promise<{ out: FieldAverages; raw: FieldDelta; count: number }> {
  const itemFilter = f.itemId ? Prisma.sql`AND r."itemId" = ${f.itemId}` : Prisma.empty;
  const rows = await prisma.$queryRaw<FieldRow[]>(Prisma.sql`
    WITH base AS (
      SELECT r."fieldScope"::text AS scope,
             r."fieldLcpMs", r."fieldInpMs", r."fieldCls", r."fieldFcpMs", r."fieldTtfbMs",
             lower(substring(COALESCE(r."analyzedUrl", i.url) from '^(https?://[^/?#]+)')) AS origin
      FROM pagespeed_runs r
      JOIN monitored_items i ON i.id = r."itemId"
      WHERE r."projectId" = ${projectId}
        AND r.status = 'SUCCESS'
        AND r.strategy = ${runStrategy(f.strategy)}::"RunStrategy"
        AND r."fieldScope" IS NOT NULL
        AND r."executedAt" >= (${start.toISOString()}::timestamptz AT TIME ZONE 'UTC')
        AND r."executedAt" <  (${end.toISOString()}::timestamptz AT TIME ZONE 'UTC')
        ${itemFilter}
    ),
    per_origin AS (
      SELECT origin, count(*) AS n,
             avg("fieldLcpMs") AS lcp, avg("fieldInpMs") AS inp, avg("fieldCls") AS cls,
             avg("fieldFcpMs") AS fcp, avg("fieldTtfbMs") AS ttfb
      FROM base WHERE scope = 'ORIGIN' GROUP BY origin
    )
    SELECT 'URL' AS scope, count(*)::int AS n,
           avg("fieldLcpMs")::float8 AS "lcpMs", avg("fieldInpMs")::float8 AS "inpMs",
           avg("fieldCls")::float8 AS cls, avg("fieldFcpMs")::float8 AS "fcpMs",
           avg("fieldTtfbMs")::float8 AS "ttfbMs"
    FROM base WHERE scope = 'URL'
    UNION ALL
    SELECT 'ORIGIN', COALESCE(sum(n), 0)::int,
           avg(lcp)::float8, avg(inp)::float8, avg(cls)::float8, avg(fcp)::float8, avg(ttfb)::float8
    FROM per_origin`);
  const picked = rows.find((r) => r.scope === 'URL' && r.n > 0) ?? rows.find((r) => r.n > 0);
  const raw = {} as FieldDelta;
  const out = { scope: picked?.scope ?? null } as FieldAverages;
  for (const [key, , digits] of FIELD_AVG_KEYS) {
    raw[key] = picked ? picked[key] : null;
    out[key] = round(raw[key], digits);
  }
  return { out, raw, count: picked?.n ?? 0 };
}

type SeriesRow = {
  bucket: string;
  performance: number | null;
  accessibility: number | null;
  bestPractices: number | null;
  seo: number | null;
  lcpMs: number | null;
  cls: number | null;
};

async function series(
  projectId: string,
  f: MetricsFilter,
  granularity: MetricsGranularity,
): Promise<MetricsSeriesPoint[]> {
  const { start, end } = f.range;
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
           (avg("cls"))::float8 AS cls
    FROM pagespeed_runs
    WHERE "projectId" = ${projectId}
      AND status = 'SUCCESS'
      AND "executedAt" >= (${start.toISOString()}::timestamptz AT TIME ZONE 'UTC')
      AND "executedAt" <  (${end.toISOString()}::timestamptz AT TIME ZONE 'UTC')
      AND strategy = ${runStrategy(f.strategy)}::"RunStrategy"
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
  }));
}

async function byItem(projectId: string, f: MetricsFilter): Promise<MetricsByItem[]> {
  const [groups, items] = await Promise.all([
    prisma.pagespeedRun.groupBy({
      by: ['itemId'],
      where: whereFor(projectId, f, f.range.start, f.range.end),
      _count: { _all: true },
      _avg: { performanceScore: true, lcpMs: true, cls: true, tbtMs: true },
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
        tbtMs: round(g?._avg.tbtMs, 0),
        runsCount: g?._count._all ?? 0,
      };
    })
    .sort((a, b) => a.label.localeCompare(b.label));
}

/**
 * Aggregated metrics of one strategy for a project: lab and field averages (each compared with the
 * previous period), series and per item.
 */
export async function getProjectMetrics(
  projectId: string,
  filter: MetricsFilter,
): Promise<ProjectMetrics> {
  const { range } = filter;
  const granularity = granularityFor(range);
  const [current, previous, fieldCurrent, fieldPrevious, points, items] = await Promise.all([
    averages(projectId, filter, range.start, range.end),
    averages(projectId, filter, range.previousStart, range.previousEnd),
    fieldAverages(projectId, filter, range.start, range.end),
    fieldAverages(projectId, filter, range.previousStart, range.previousEnd),
    series(projectId, filter, granularity),
    byItem(projectId, filter),
  ]);
  const delta = {} as MetricsAverages;
  for (const [key, , digits] of LAB_AVG_KEYS) {
    const c = current.raw[key];
    const p = previous.raw[key];
    delta[key] = c === null || p === null ? null : round(c - p, digits);
  }
  // URL data and origin-wide data describe different things: no delta across scopes.
  const sameScope = fieldCurrent.out.scope === fieldPrevious.out.scope;
  const fieldDelta = {} as FieldDelta;
  for (const [key, , digits] of FIELD_AVG_KEYS) {
    const c = fieldCurrent.raw[key];
    const p = fieldPrevious.raw[key];
    fieldDelta[key] = !sameScope || c === null || p === null ? null : round(c - p, digits);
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
    field: {
      current: fieldCurrent.out,
      previous: { ...fieldPrevious.out, runsCount: fieldPrevious.count },
      delta: fieldDelta,
      runsCount: fieldCurrent.count,
    },
    granularity,
    series: points,
    byItem: items,
  };
}
