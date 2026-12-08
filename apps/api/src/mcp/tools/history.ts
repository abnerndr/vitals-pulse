import { pagespeedReportUrl, type GetItemHistoryArgs, type Opportunity } from '@vitalspulse/shared';
import { prisma } from '../../lib/prisma.js';
import { resolveRange } from '../../services/metrics.js';
import { performanceRange } from '../../services/pagespeed/samples.js';
import { assertProjectScope, findProjectItem, type McpToolContext } from '../context.js';

/** Max runs returned in the series (the most recent ones in the range). */
export const HISTORY_LIMIT = 200;

/** Performance scores of the stored samples (null for runs stored before samples existed). */
function sampleScores(samplesJson: unknown): unknown[] | null {
  if (!Array.isArray(samplesJson)) return null;
  return samplesJson.map((s: unknown) =>
    s && typeof s === 'object' ? (s as { performanceScore?: unknown }).performanceScore : null,
  );
}

/**
 * get_item_history_and_diagnostics: chronological run series of one item (to spot when a score
 * dropped), each run with its scores, lab and field metrics kept apart and the sample range, plus
 * the Lighthouse opportunities of the latest SUCCESS run of each requested strategy.
 */
export async function getItemHistoryAndDiagnostics(ctx: McpToolContext, args: GetItemHistoryArgs) {
  assertProjectScope(ctx, args);
  const item = await findProjectItem(ctx, args);
  const range = await resolveRange(args.period, args.startDate, args.endDate);
  const strategies =
    args.strategy === 'all'
      ? (['MOBILE', 'DESKTOP'] as const)
      : ([args.strategy === 'mobile' ? 'MOBILE' : 'DESKTOP'] as const);
  const where = {
    itemId: item.id,
    strategy: { in: [...strategies] },
    executedAt: { gte: range.start, lt: range.end },
  };

  const [runs, totalRunsInRange, latest] = await Promise.all([
    prisma.pagespeedRun.findMany({
      where,
      orderBy: { executedAt: 'desc' },
      take: HISTORY_LIMIT,
      select: {
        executedAt: true,
        scheduledFor: true,
        strategy: true,
        status: true,
        errorMessage: true,
        performanceScore: true,
        accessibilityScore: true,
        bestPracticesScore: true,
        seoScore: true,
        lcpMs: true,
        cls: true,
        fcpMs: true,
        tbtMs: true,
        speedIndexMs: true,
        serverResponseMs: true,
        fieldScope: true,
        fieldLcpMs: true,
        fieldInpMs: true,
        fieldCls: true,
        fieldFcpMs: true,
        fieldTtfbMs: true,
        sampleCount: true,
        samplesJson: true,
        lighthouseVersion: true,
        analyzedUrl: true,
      },
    }),
    prisma.pagespeedRun.count({ where }),
    // Latest successful run per strategy, regardless of the period (most recent diagnostics).
    Promise.all(
      strategies.map((strategy) =>
        prisma.pagespeedRun.findFirst({
          where: { itemId: item.id, strategy, status: 'SUCCESS' },
          orderBy: { executedAt: 'desc' },
          select: {
            id: true,
            strategy: true,
            executedAt: true,
            performanceScore: true,
            opportunitiesJson: true,
          },
        }),
      ),
    ),
  ]);

  return {
    project: { name: ctx.project.name, slug: ctx.project.slug },
    item: { id: item.id, label: item.label, url: item.url },
    period: args.period,
    strategy: args.strategy,
    range: { start: range.start.toISOString(), end: range.end.toISOString() },
    totalRunsInRange,
    truncated: totalRunsInRange > runs.length,
    runs: runs.reverse().map((r) => {
      const range = performanceRange(sampleScores(r.samplesJson));
      return {
        executedAt: r.executedAt.toISOString(),
        /** Cron tick this run belongs to (null for manual and older runs). */
        scheduledFor: r.scheduledFor?.toISOString() ?? null,
        strategy: r.strategy,
        status: r.status,
        errorMessage: r.errorMessage,
        scores: {
          performance: r.performanceScore,
          accessibility: r.accessibilityScore,
          bestPractices: r.bestPracticesScore,
          seo: r.seoScore,
        },
        /** Lighthouse (lab) metrics of the median sample. */
        lab: {
          lcpMs: r.lcpMs,
          cls: r.cls,
          fcpMs: r.fcpMs,
          tbtMs: r.tbtMs,
          speedIndexMs: r.speedIndexMs,
          serverResponseMs: r.serverResponseMs,
        },
        /** Real-user (CrUX, 28 days) metrics; scope URL = this page, ORIGIN = whole site. */
        field: {
          scope: r.fieldScope,
          lcpMs: r.fieldLcpMs,
          inpMs: r.fieldInpMs,
          cls: r.fieldCls,
          fcpMs: r.fieldFcpMs,
          ttfbMs: r.fieldTtfbMs,
        },
        /** Performance range across the samples (the scores are the median one); null if one. */
        samples: range ? { count: r.sampleCount, min: range.min, max: range.max } : null,
        lighthouseVersion: r.lighthouseVersion,
        analyzedUrl: r.analyzedUrl,
        pagespeedUrl: r.analyzedUrl ? pagespeedReportUrl(r.analyzedUrl, r.strategy) : null,
      };
    }),
    latestDiagnostics: latest
      .filter((r) => r !== null)
      .map((r) => ({
        runId: r.id,
        strategy: r.strategy,
        executedAt: r.executedAt.toISOString(),
        performanceScore: r.performanceScore,
        opportunities: Array.isArray(r.opportunitiesJson)
          ? (r.opportunitiesJson as unknown as Opportunity[])
          : null,
      })),
  };
}
