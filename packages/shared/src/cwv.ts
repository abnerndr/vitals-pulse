import type { MetricsAverages } from './items-metrics.js';

export type WebVital = 'LCP' | 'INP' | 'CLS' | 'FCP' | 'TTFB';
export type CwvStatus = 'good' | 'needs-improvement' | 'poor';

/** Google thresholds: value <= good is "good", <= poor is "needs improvement", above is "poor". */
export const CWV_THRESHOLDS: Record<
  WebVital,
  { key: keyof MetricsAverages; unit: 'ms' | ''; good: number; poor: number }
> = {
  LCP: { key: 'lcpMs', unit: 'ms', good: 2500, poor: 4000 },
  INP: { key: 'inpMs', unit: 'ms', good: 200, poor: 500 },
  CLS: { key: 'cls', unit: '', good: 0.1, poor: 0.25 },
  FCP: { key: 'fcpMs', unit: 'ms', good: 1800, poor: 3000 },
  TTFB: { key: 'ttfbMs', unit: 'ms', good: 800, poor: 1800 },
};
export const WEB_VITAL_ORDER = Object.keys(CWV_THRESHOLDS) as WebVital[];

/** TBT (lab) is the lab proxy shown when CrUX INP is null. Kept out of WebVital: MCP output is unchanged. */
export const TBT_LAB_THRESHOLD = { good: 200, poor: 600 } as const;

export function cwvStatus(metric: WebVital, value: number | null): CwvStatus | null {
  if (value === null) return null;
  const t = CWV_THRESHOLDS[metric];
  if (value <= t.good) return 'good';
  if (value <= t.poor) return 'needs-improvement';
  return 'poor';
}

/** Status of a TBT (lab) value, same bands as the other vitals. */
export function tbtStatus(value: number | null): CwvStatus | null {
  if (value === null) return null;
  if (value <= TBT_LAB_THRESHOLD.good) return 'good';
  if (value <= TBT_LAB_THRESHOLD.poor) return 'needs-improvement';
  return 'poor';
}

export interface CwvSummaryEntry {
  metric: WebVital;
  value: number | null;
  unit: 'ms' | '';
  status: CwvStatus | null;
  good: number;
  poor: number;
}

export function cwvSummary(avg: MetricsAverages): CwvSummaryEntry[] {
  return WEB_VITAL_ORDER.map((metric) => {
    const t = CWV_THRESHOLDS[metric];
    const value = avg[t.key];
    return {
      metric,
      value,
      unit: t.unit,
      status: cwvStatus(metric, value),
      good: t.good,
      poor: t.poor,
    };
  });
}

/** Display name of each averaged metric (CWV keep their acronym). */
export const METRIC_LABELS: Record<keyof MetricsAverages, string> = {
  performance: 'Performance',
  accessibility: 'Accessibility',
  bestPractices: 'Best Practices',
  seo: 'SEO',
  lcpMs: 'LCP',
  inpMs: 'INP',
  cls: 'CLS',
  fcpMs: 'FCP',
  ttfbMs: 'TTFB',
  tbtMs: 'TBT',
  speedIndexMs: 'Speed Index',
};

/** Lighthouse scores: higher is better. Every timing metric and CLS: lower is better. */
export const HIGHER_IS_BETTER = new Set<keyof MetricsAverages>([
  'performance',
  'accessibility',
  'bestPractices',
  'seo',
]);
