import type {
  CompareArgs,
  FieldAverages,
  FieldDelta,
  MetricsAverages,
  ScoreStrategy,
} from '@vitalspulse/shared';
import {
  averages,
  FIELD_AVG_KEYS,
  fieldAverages,
  LAB_AVG_KEYS,
  resolveRange,
  type ResolvedRange,
} from '../../services/metrics.js';
import { assertProjectScope, findProjectItem, ToolError, type McpToolContext } from '../context.js';
import {
  CWV_THRESHOLDS,
  HIGHER_IS_BETTER,
  METRIC_LABELS,
  WEB_VITAL_ORDER,
  type WebVital,
} from '../cwv.js';
import { strategiesOf } from './summary.js';

type Kind = 'lab' | 'field';
type LabKey = keyof MetricsAverages;
type FieldKey = keyof FieldDelta;

/** Web Vital name of each field key (lcpMs -> LCP, inpMs -> INP, ...). */
const FIELD_LABEL = Object.fromEntries(
  WEB_VITAL_ORDER.map((v) => [CWV_THRESHOLDS[v].key, v]),
) as Record<FieldKey, WebVital>;

const diff = (a: number | null, b: number | null, digits: number): number | null =>
  a === null || b === null ? null : Number((b - a).toFixed(digits));

/** Positive when `delta` (to - from) is an improvement. Field metrics are all lower-is-better. */
const improvement = (kind: Kind, key: string, delta: number) =>
  kind === 'lab' && HIGHER_IS_BETTER.has(key as LabKey) ? delta : -delta;

/** Lab and field values of one side, unrounded (`raw`) and rounded (`out`). */
interface Side {
  lab: { out: MetricsAverages; raw: Record<LabKey, number | null>; count: number };
  field: { out: FieldAverages; raw: FieldDelta; count: number };
}

async function sideOf(
  projectId: string,
  range: ResolvedRange,
  strategy: ScoreStrategy,
  itemId: string | undefined,
): Promise<Side> {
  const filter = { range, strategy, itemId };
  const [lab, field] = await Promise.all([
    averages(projectId, filter, range.start, range.end),
    fieldAverages(projectId, filter, range.start, range.end),
  ]);
  return { lab, field };
}

/**
 * Every lab and field metric of two sides, with `a -> b` difference. Field values of different
 * scopes (URL vs origin) are not comparable: their difference stays null.
 */
function pairs(a: Side, b: Side) {
  const sameScope = a.field.out.scope === b.field.out.scope;
  const lab = LAB_AVG_KEYS.map(([key, , digits]) => ({
    key,
    kind: 'lab' as const,
    metric: METRIC_LABELS[key],
    a: a.lab.out[key],
    b: b.lab.out[key],
    difference: diff(a.lab.raw[key], b.lab.raw[key], digits),
  }));
  const field = FIELD_AVG_KEYS.map(([key, , digits]) => ({
    key,
    kind: 'field' as const,
    metric: FIELD_LABEL[key],
    a: a.field.out[key],
    b: b.field.out[key],
    difference: sameScope ? diff(a.field.raw[key], b.field.raw[key], digits) : null,
  }));
  return [...lab, ...field];
}

const fieldSummary = (side: Side) => ({ ...side.field.out, runsCount: side.field.count });

/**
 * compare_strategies_or_periods:
 * - mode "strategies": Mobile vs Desktop lab and field averages of one item over the period;
 * - mode "periods": baseline vs current date ranges (project-wide, or one item), per strategy,
 *   with the metrics that regressed (scores: lower is worse; timings and CLS: higher is worse).
 *   Core Web Vitals regressions use field (CrUX) data only.
 */
export async function compareStrategiesOrPeriods(ctx: McpToolContext, args: CompareArgs) {
  assertProjectScope(ctx, args);
  const project = { name: ctx.project.name, slug: ctx.project.slug };
  const pid = ctx.project.id;

  if (args.mode === 'strategies') {
    const item = await findProjectItem(ctx, args);
    const range = await resolveRange(args.period, args.startDate, args.endDate);
    const [mobile, desktop] = await Promise.all([
      sideOf(pid, range, 'mobile', item.id),
      sideOf(pid, range, 'desktop', item.id),
    ]);
    const metrics = pairs(mobile, desktop).map(({ a, b, difference, ...m }) => {
      const score = difference === null ? null : improvement(m.kind, m.key, difference);
      return {
        ...m,
        mobile: a,
        desktop: b,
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
    const sideSummary = (side: Side) => ({
      runsCount: side.lab.count,
      lab: side.lab.out,
      field: fieldSummary(side),
    });
    return {
      mode: 'strategies' as const,
      project,
      item: { id: item.id, label: item.label, url: item.url },
      period: args.period,
      range: { start: range.start.toISOString(), end: range.end.toISOString() },
      mobile: sideSummary(mobile),
      desktop: sideSummary(desktop),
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
  const range = (r: ResolvedRange) => ({ start: r.start.toISOString(), end: r.end.toISOString() });

  const comparePeriods = async (strategy: ScoreStrategy) => {
    const [baseline, current] = await Promise.all([
      sideOf(pid, baselineRange, strategy, item?.id),
      sideOf(pid, currentRange, strategy, item?.id),
    ]);
    const metrics = pairs(baseline, current).map(({ a, b, difference, ...m }) => {
      const score = difference === null ? null : improvement(m.kind, m.key, difference);
      return {
        ...m,
        baseline: a,
        current: b,
        /** current - baseline */
        delta: difference,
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
    const fieldRegressed = regressed.filter((m) => m.kind === 'field');
    // Core Web Vitals, as Google defines them, come from real users (CrUX).
    const regressedWebVitals = WEB_VITAL_ORDER.filter((v) =>
      fieldRegressed.some((m) => m.metric === v),
    );
    // Field Web Vitals first (LCP, INP, CLS, FCP, TTFB), then the regressed lab metrics.
    const regressions = [
      ...regressedWebVitals.map((v) => fieldRegressed.find((m) => m.metric === v)!),
      ...regressed.filter((m) => m.kind === 'lab'),
    ];
    const sideSummary = (side: Side, r: ResolvedRange) => ({
      range: range(r),
      runsCount: side.lab.count,
      lab: side.lab.out,
      field: fieldSummary(side),
    });
    return {
      baseline: sideSummary(baseline, baselineRange),
      current: sideSummary(current, currentRange),
      metrics,
      regressions,
      regressedWebVitals,
    };
  };

  const strategies = strategiesOf(args.strategy);
  const results = await Promise.all(strategies.map(comparePeriods));
  const byStrategy: {
    mobile?: Awaited<ReturnType<typeof comparePeriods>>;
    desktop?: Awaited<ReturnType<typeof comparePeriods>>;
  } = {};
  strategies.forEach((strategy, i) => {
    byStrategy[strategy] = results[i]!;
  });
  return {
    mode: 'periods' as const,
    project,
    item: item ? { id: item.id, label: item.label, url: item.url } : null,
    strategy: args.strategy,
    byStrategy,
  };
}
