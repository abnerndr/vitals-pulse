import type { CompareArgs, MetricsAverages } from '@vitalspulse/shared';
import {
  averages,
  LAB_AVG_KEYS,
  resolveRange,
  type ResolvedRange,
} from '../../services/metrics.js';
import { assertProjectScope, findProjectItem, ToolError, type McpToolContext } from '../context.js';
import { HIGHER_IS_BETTER, METRIC_LABELS, WEB_VITAL_ORDER, type WebVital } from '../cwv.js';

type Key = keyof MetricsAverages;
type Raw = Record<Key, number | null>;

const diff = (a: number | null, b: number | null, digits: number): number | null =>
  a === null || b === null ? null : Number((b - a).toFixed(digits));

/** Positive when `delta` (to - from) is an improvement for this metric. */
const improvement = (key: Key, delta: number) => (HIGHER_IS_BETTER.has(key) ? delta : -delta);

const isWebVital = (label: string): label is WebVital =>
  (WEB_VITAL_ORDER as string[]).includes(label);

/**
 * compare_strategies_or_periods:
 * - mode "strategies": Mobile vs Desktop averages of one item over the period;
 * - mode "periods": baseline vs current date ranges (project-wide, or one item) with the list of
 *   metrics that regressed (scores: lower is worse; CWV/timings: higher is worse).
 */
export async function compareStrategiesOrPeriods(ctx: McpToolContext, args: CompareArgs) {
  assertProjectScope(ctx, args);
  const project = { name: ctx.project.name, slug: ctx.project.slug };
  const pid = ctx.project.id;

  if (args.mode === 'strategies') {
    const item = await findProjectItem(ctx, args);
    const range = await resolveRange(args.period, args.startDate, args.endDate);
    const at = (strategy: 'mobile' | 'desktop') =>
      averages(pid, { range, strategy, itemId: item.id }, range.start, range.end);
    const [mobile, desktop] = await Promise.all([at('mobile'), at('desktop')]);
    const metrics = LAB_AVG_KEYS.map(([key, , digits]) => {
      const difference = diff(mobile.raw[key], desktop.raw[key], digits);
      const score = difference === null ? null : improvement(key, difference);
      return {
        key,
        metric: METRIC_LABELS[key],
        mobile: mobile.out[key],
        desktop: desktop.out[key],
        /** desktop - mobile */
        difference,
        better:
          score === null
            ? null
            : score > 0
              ? ('desktop' as const)
              : score < 0
                ? ('mobile' as const)
                : ('equal' as const),
      };
    });
    return {
      mode: 'strategies' as const,
      project,
      item: { id: item.id, label: item.label, url: item.url },
      period: args.period,
      range: { start: range.start.toISOString(), end: range.end.toISOString() },
      mobile: { ...mobile.out, runsCount: mobile.count },
      desktop: { ...desktop.out, runsCount: desktop.count },
      metrics,
    };
  }

  // mode "periods": the shared schema already requires both ranges (defensive re-check).
  const { baseline: b, current: c } = args;
  if (!b || !c) throw new ToolError(400, 'Informe baseline e current no modo periods.');
  const item =
    args.itemId !== undefined || args.url !== undefined ? await findProjectItem(ctx, args) : null;
  const [baselineRange, currentRange] = await Promise.all([
    resolveRange('custom', b.startDate, b.endDate),
    resolveRange('custom', c.startDate, c.endDate),
  ]);
  const at = (range: ResolvedRange) =>
    averages(
      pid,
      // Scores are per strategy; Task 12 splits "all" into Mobile and Desktop.
      { range, strategy: args.strategy === 'all' ? 'mobile' : args.strategy, itemId: item?.id },
      range.start,
      range.end,
    );
  const [baseline, current] = await Promise.all([at(baselineRange), at(currentRange)]);
  const metrics = LAB_AVG_KEYS.map(([key, , digits]) => {
    const delta = diff((baseline.raw as Raw)[key], (current.raw as Raw)[key], digits);
    const score = delta === null ? null : improvement(key, delta);
    return {
      key,
      metric: METRIC_LABELS[key],
      baseline: baseline.out[key],
      current: current.out[key],
      /** current - baseline */
      delta,
      trend:
        score === null
          ? null
          : score > 0
            ? ('improved' as const)
            : score < 0
              ? ('regressed' as const)
              : ('unchanged' as const),
    };
  });
  const regressed = metrics.filter((m) => m.trend === 'regressed');
  const regressedWebVitals = WEB_VITAL_ORDER.filter((v) => regressed.some((m) => m.metric === v));
  // Web Vitals first (LCP, INP, CLS, FCP, TTFB), then the other regressed metrics.
  const regressions = [
    ...regressedWebVitals.map((v) => regressed.find((m) => m.metric === v)!),
    ...regressed.filter((m) => !isWebVital(m.metric)),
  ];
  const range = (r: ResolvedRange) => ({ start: r.start.toISOString(), end: r.end.toISOString() });
  return {
    mode: 'periods' as const,
    project,
    item: item ? { id: item.id, label: item.label, url: item.url } : null,
    strategy: args.strategy,
    baseline: { range: range(baselineRange), ...baseline.out, runsCount: baseline.count },
    current: { range: range(currentRange), ...current.out, runsCount: current.count },
    metrics,
    regressions,
    regressedWebVitals,
  };
}
