import type {
  CwvSummaryEntry,
  GetProjectSummaryArgs,
  MetricsAverages,
  MetricsByItem,
  ProjectMetrics,
  ScoreStrategy,
} from '@vitalspulse/shared';
import { prisma } from '../../lib/prisma.js';
import { getProjectMetrics, resolveRange } from '../../services/metrics.js';
import { assertProjectScope, type McpToolContext } from '../context.js';
import { cwvSummary } from '../cwv.js';

/** Everything the summary says about one strategy (Mobile or Desktop, never both mixed). */
export interface StrategySummary {
  runsCount: number;
  /** Lighthouse (lab) averages, with the previous period and the delta. */
  lab: {
    current: MetricsAverages;
    previous: MetricsAverages & { runsCount: number };
    delta: MetricsAverages;
  };
  /** Real-user (CrUX) averages: URL scope when available, else origin scope (never mixed). */
  field: ProjectMetrics['field'];
  /** Core Web Vitals status from field data only; null when there is none (no lab stand-in). */
  coreWebVitals: CwvSummaryEntry[];
  byItem: MetricsByItem[];
}

/** Strategies an MCP `strategy` argument covers: "all" means both, reported separately. */
export const strategiesOf = (strategy: 'mobile' | 'desktop' | 'all'): ScoreStrategy[] =>
  strategy === 'all' ? ['mobile', 'desktop'] : [strategy];

function toStrategySummary(m: ProjectMetrics): StrategySummary {
  return {
    runsCount: m.runsCount,
    lab: { current: m.current, previous: m.previous, delta: m.delta },
    field: m.field,
    coreWebVitals: cwvSummary(m.field.current),
    byItem: m.byItem,
  };
}

/**
 * get_project_summary: per strategy, lab and field averages with the previous-period delta, Core
 * Web Vitals status (field data) and per-item averages, plus item counts.
 */
export async function getProjectSummary(ctx: McpToolContext, args: GetProjectSummaryArgs) {
  assertProjectScope(ctx, args);
  const { id, name, slug } = ctx.project;
  const range = await resolveRange(args.period, args.startDate, args.endDate);
  const strategies = strategiesOf(args.strategy);
  const [metrics, total, active] = await Promise.all([
    Promise.all(strategies.map((strategy) => getProjectMetrics(id, { range, strategy }))),
    prisma.monitoredItem.count({ where: { projectId: id } }),
    prisma.monitoredItem.count({ where: { projectId: id, isActive: true } }),
  ]);
  const byStrategy: { mobile?: StrategySummary; desktop?: StrategySummary } = {};
  strategies.forEach((strategy, i) => {
    byStrategy[strategy] = toStrategySummary(metrics[i]!);
  });
  return {
    project: { name, slug },
    period: args.period,
    strategy: args.strategy,
    range: metrics[0]!.range,
    timezone: range.timezone,
    items: { total, active },
    byStrategy,
  };
}
