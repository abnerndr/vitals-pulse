import type { GetProjectSummaryArgs } from '@vitalspulse/shared';
import { prisma } from '../../lib/prisma.js';
import { getProjectMetrics, resolveRange } from '../../services/metrics.js';
import { assertProjectScope, type McpToolContext } from '../context.js';
import { cwvSummary } from '../cwv.js';

/** get_project_summary: period averages, previous-period delta, CWV status and item counts. */
export async function getProjectSummary(ctx: McpToolContext, args: GetProjectSummaryArgs) {
  assertProjectScope(ctx, args);
  const { id, name, slug } = ctx.project;
  const range = await resolveRange(args.period, args.startDate, args.endDate);
  const [metrics, total, active] = await Promise.all([
    // Scores are per strategy; Task 12 splits "all" into Mobile and Desktop.
    getProjectMetrics(id, { range, strategy: args.strategy === 'all' ? 'mobile' : args.strategy }),
    prisma.monitoredItem.count({ where: { projectId: id } }),
    prisma.monitoredItem.count({ where: { projectId: id, isActive: true } }),
  ]);
  return {
    project: { name, slug },
    period: args.period,
    strategy: args.strategy,
    range: metrics.range,
    timezone: range.timezone,
    runsCount: metrics.runsCount,
    current: metrics.current,
    previous: metrics.previous,
    delta: metrics.delta,
    coreWebVitals: cwvSummary(metrics.field.current),
    items: { total, active },
    byItem: metrics.byItem,
  };
}
