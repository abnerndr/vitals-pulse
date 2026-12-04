import { Prisma } from '../generated/prisma/client.js';
import { prisma } from './prisma.js';

export const STATS_TIMEZONE = 'America/Sao_Paulo';

export interface DayBounds {
  /** Local (America/Sao_Paulo) calendar days of the window, oldest first, YYYY-MM-DD. */
  dates: string[];
  /** Instant of today's local midnight / first local day of the window / first of the local month. */
  todayStart: Date;
  windowStart: Date;
  monthStart: Date;
}

/** Day boundaries are computed by Postgres (AT TIME ZONE) so DST/offset rules are never hand-rolled. */
export async function getDayBounds(days: number): Promise<DayBounds> {
  const rows = await prisma.$queryRaw<
    { today: string; start: string; today_ts: Date; start_ts: Date; month_ts: Date }[]
  >(Prisma.sql`
    WITH l AS (SELECT (now() AT TIME ZONE ${STATS_TIMEZONE}::text)::date AS d)
    SELECT
      to_char(d, 'YYYY-MM-DD') AS today,
      to_char(d - (${days}::int - 1), 'YYYY-MM-DD') AS start,
      d::timestamp AT TIME ZONE ${STATS_TIMEZONE}::text AS today_ts,
      (d - (${days}::int - 1))::timestamp AT TIME ZONE ${STATS_TIMEZONE}::text AS start_ts,
      date_trunc('month', d)::timestamp AT TIME ZONE ${STATS_TIMEZONE}::text AS month_ts
    FROM l`);
  const r = rows[0]!;
  const dates: string[] = [];
  const cursor = new Date(`${r.start}T00:00:00Z`);
  for (let i = 0; i < days; i++) {
    dates.push(cursor.toISOString().slice(0, 10));
    cursor.setUTCDate(cursor.getUTCDate() + 1);
  }
  return { dates, todayStart: r.today_ts, windowStart: r.start_ts, monthStart: r.month_ts };
}

/**
 * Per-local-day counts for a table. Prisma stores timestamps as UTC `timestamp(3)` without zone,
 * hence the double AT TIME ZONE. Every value is a bound parameter. The extra
 * `col >= startDate - 1 day` predicate is a sargable prefilter (index on the raw column); the
 * exact local-date filter then trims the margin.
 */
export type DayRow = { d: string; total: number; ok: number; errors: number; limited: number };

function orgRuns(organizationId?: string) {
  return organizationId
    ? Prisma.sql`AND "projectId" IN (SELECT id FROM projects WHERE "organizationId" = ${organizationId})`
    : Prisma.empty;
}

export async function runsPerDay(startDate: string, organizationId?: string): Promise<DayRow[]> {
  return prisma.$queryRaw<DayRow[]>(Prisma.sql`
    SELECT to_char((("executedAt" AT TIME ZONE 'UTC') AT TIME ZONE ${STATS_TIMEZONE}::text)::date, 'YYYY-MM-DD') AS d,
           count(*)::int AS total,
           (count(*) FILTER (WHERE status = 'SUCCESS'))::int AS ok,
           (count(*) FILTER (WHERE status = 'ERROR'))::int AS errors,
           0 AS limited
    FROM pagespeed_runs
    WHERE "executedAt" >= (${startDate}::date - 1)::timestamp
      AND (("executedAt" AT TIME ZONE 'UTC') AT TIME ZONE ${STATS_TIMEZONE}::text)::date >= ${startDate}::date
      ${orgRuns(organizationId)}
    GROUP BY 1`);
}

export async function logsPerDay(
  source: 'PAGESPEED_API' | 'MCP_TOOL',
  startDate: string,
  organizationId?: string,
): Promise<DayRow[]> {
  const org = organizationId
    ? Prisma.sql`AND "projectId" IN (SELECT id FROM projects WHERE "organizationId" = ${organizationId})`
    : Prisma.empty;
  return prisma.$queryRaw<DayRow[]>(Prisma.sql`
    SELECT to_char((("createdAt" AT TIME ZONE 'UTC') AT TIME ZONE ${STATS_TIMEZONE}::text)::date, 'YYYY-MM-DD') AS d,
           count(*)::int AS total,
           (count(*) FILTER (WHERE success))::int AS ok,
           (count(*) FILTER (WHERE NOT success))::int AS errors,
           (count(*) FILTER (WHERE "statusCode" = 429))::int AS limited
    FROM usage_logs
    WHERE source = ${source}::"UsageSource"
      AND "createdAt" >= (${startDate}::date - 1)::timestamp
      AND (("createdAt" AT TIME ZONE 'UTC') AT TIME ZONE ${STATS_TIMEZONE}::text)::date >= ${startDate}::date
      ${org}
    GROUP BY 1`);
}

/**
 * Mean performance score per project: one score per item, taken from its latest SUCCESS run of
 * each strategy; MOBILE wins when present (Lighthouse's conservative score), DESKTOP is the
 * fallback. (A plain "latest run" would always be DESKTOP for BOTH items, which run MOBILE first.)
 */
export async function lastPerformanceByProject(projectId?: string): Promise<Map<string, number>> {
  const scope = projectId ? Prisma.sql`AND "projectId" = ${projectId}` : Prisma.empty;
  const rows = await prisma.$queryRaw<{ projectId: string; avg: number }[]>(Prisma.sql`
    SELECT "projectId", ROUND(AVG("performanceScore"))::int AS avg
    FROM (
      SELECT DISTINCT ON ("itemId") "projectId", "performanceScore"
      FROM (
        SELECT DISTINCT ON ("itemId", strategy) "itemId", "projectId", strategy, "performanceScore"
        FROM pagespeed_runs
        WHERE status = 'SUCCESS' AND "performanceScore" IS NOT NULL ${scope}
        ORDER BY "itemId", strategy, "executedAt" DESC
      ) per_strategy
      ORDER BY "itemId", (strategy::text = 'MOBILE') DESC
    ) preferred
    GROUP BY "projectId"`);
  return new Map(rows.map((r) => [r.projectId, r.avg]));
}
