import {
  isoDateOnlySchema,
  periodFilterSchema,
  periodSchema,
  scoreStrategySchema,
  type Period,
  type ScoreStrategy,
} from '@vitalspulse/shared';

export const PROJECT_TABS = ['overview', 'items'] as const;
export type ProjectTab = (typeof PROJECT_TABS)[number];

export const DEFAULT_PERIOD: Period = '30d';
/** Scores are per strategy, as in PageSpeed: Mobile by default, never both averaged together. */
export const DEFAULT_STRATEGY: ScoreStrategy = 'mobile';
export const DEFAULT_TAB: ProjectTab = 'overview';

/** Filters sent to GET /api/projects/:slug/metrics (also the React Query key part). */
export interface ProjectFilters {
  period: Period;
  /** YYYY-MM-DD, only when period is custom. */
  startDate?: string;
  endDate?: string;
  strategy: ScoreStrategy;
  itemId?: string;
}

export interface ProjectParams {
  filters: ProjectFilters;
  tab: ProjectTab;
}

const FILTER_KEYS = ['period', 'start', 'end', 'strategy', 'item', 'tab'] as const;

function validDate(raw: string | null): string | undefined {
  const r = isoDateOnlySchema.safeParse(raw);
  return r.success ? r.data : undefined;
}

/** Parses the URL search params; anything invalid falls back to its default. */
export function parseProjectParams(get: (key: string) => string | null): ProjectParams {
  const periodRaw = periodSchema.safeParse(get('period'));
  let period: Period = periodRaw.success ? periodRaw.data : DEFAULT_PERIOD;
  let startDate: string | undefined;
  let endDate: string | undefined;
  if (period === 'custom') {
    const range = periodFilterSchema.safeParse({
      period,
      startDate: validDate(get('start')),
      endDate: validDate(get('end')),
    });
    if (range.success && range.data.startDate && range.data.endDate) {
      startDate = range.data.startDate;
      endDate = range.data.endDate;
    } else {
      period = DEFAULT_PERIOD;
    }
  }
  // Old links with ?strategy=all (or garbage) fall back to Mobile.
  const strategy = scoreStrategySchema.safeParse(get('strategy'));
  const item = get('item')?.trim();
  const tab = get('tab');
  return {
    filters: {
      period,
      ...(startDate && endDate ? { startDate, endDate } : {}),
      strategy: strategy.success ? strategy.data : DEFAULT_STRATEGY,
      ...(item ? { itemId: item } : {}),
    },
    tab: tab === 'items' ? 'items' : DEFAULT_TAB,
  };
}

/** Canonical URL params: defaults are omitted. */
export function toSearchParams({ filters, tab }: ProjectParams): URLSearchParams {
  const params = new URLSearchParams();
  if (filters.period !== DEFAULT_PERIOD) params.set('period', filters.period);
  if (filters.period === 'custom' && filters.startDate && filters.endDate) {
    params.set('start', filters.startDate);
    params.set('end', filters.endDate);
  }
  if (filters.strategy !== DEFAULT_STRATEGY) params.set('strategy', filters.strategy);
  if (filters.itemId) params.set('item', filters.itemId);
  if (tab !== DEFAULT_TAB) params.set('tab', tab);
  return params;
}

/**
 * True when the URL carries a filter value that parsing had to correct (garbage, half-filled
 * custom range, ...). Explicit defaults such as ?period=30d are valid and left alone.
 */
export function needsNormalization(search: URLSearchParams): boolean {
  const parsed = parseProjectParams((k) => search.get(k));
  const canonical = toSearchParams(parsed);
  for (const key of FILTER_KEYS) {
    const raw = search.get(key);
    if (raw === null) continue;
    const want = canonical.get(key);
    if (want === null) {
      // Absent in canonical: ok only when the raw value is the default (or ?item= empty is not ok).
      const isDefault =
        (key === 'period' && raw === DEFAULT_PERIOD) ||
        (key === 'strategy' && raw === DEFAULT_STRATEGY) ||
        (key === 'tab' && raw === DEFAULT_TAB);
      if (!isDefault) return true;
    } else if (want !== raw) {
      return true;
    }
  }
  return false;
}

/** Query-string for the metrics endpoint. */
export function metricsRequestParams(filters: ProjectFilters): Record<string, string> {
  return {
    period: filters.period,
    strategy: filters.strategy,
    ...(filters.period === 'custom' && filters.startDate && filters.endDate
      ? { startDate: filters.startDate, endDate: filters.endDate }
      : {}),
    ...(filters.itemId ? { itemId: filters.itemId } : {}),
  };
}

export const PERIOD_OPTIONS: { value: Exclude<Period, 'custom'>; label: string }[] = [
  { value: '7d', label: '7 dias' },
  { value: '30d', label: '30 dias' },
  { value: '90d', label: '3 meses' },
  { value: '180d', label: '6 meses' },
  { value: '365d', label: '12 meses' },
];

export const STRATEGY_OPTIONS: { value: ScoreStrategy; label: string }[] = [
  { value: 'mobile', label: 'Mobile' },
  { value: 'desktop', label: 'Desktop' },
];

/** Legend of the score gauges: "Média de 12 coletas · Mobile · 30 dias". */
export function gaugesCaption(runsCount: number, strategy: ScoreStrategy, period: Period): string {
  const runs = `${runsCount} ${runsCount === 1 ? 'coleta' : 'coletas'}`;
  const strategyLabel = STRATEGY_OPTIONS.find((o) => o.value === strategy)?.label ?? strategy;
  const periodLabel =
    period === 'custom'
      ? 'período personalizado'
      : (PERIOD_OPTIONS.find((o) => o.value === period)?.label ?? period);
  return `Média de ${runs} · ${strategyLabel} · ${periodLabel}`;
}
