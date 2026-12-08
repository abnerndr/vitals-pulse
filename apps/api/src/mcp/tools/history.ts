import { pagespeedReportUrl, type GetItemHistoryArgs, type Opportunity } from '@vitalspulse/shared';
import { prisma } from '../../lib/prisma.js';
import { resolveRange } from '../../services/metrics.js';
import { assertProjectScope, findProjectItem, type McpToolContext } from '../context.js';

/** Max runs returned in the series (the most recent ones in the range). */
export const HISTORY_LIMIT = 200;

/**
 * get_item_history_and_diagnostics: chronological run series of one item (to spot when a score
 * dropped) + Lighthouse opportunities of the latest SUCCESS run of each requested strategy.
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
        strategy: true,
        status: true,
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
    runs: runs.reverse().map((r) => ({
      ...r,
      executedAt: r.executedAt.toISOString(),
      pagespeedUrl: r.analyzedUrl ? pagespeedReportUrl(r.analyzedUrl, r.strategy) : null,
    })),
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
