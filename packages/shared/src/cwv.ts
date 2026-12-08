import type { FieldAverages, FieldDelta, MetricsAverages } from './items-metrics.js';

export type WebVital = 'LCP' | 'INP' | 'CLS' | 'FCP' | 'TTFB';
export type CwvStatus = 'good' | 'needs-improvement' | 'poor';

/**
 * Google thresholds for the field (CrUX) Web Vitals: value <= good is "good", <= poor is "needs
 * improvement", above is "poor". `key` points at the field averages.
 */
export const CWV_THRESHOLDS: Record<
  WebVital,
  { key: keyof FieldDelta; unit: 'ms' | ''; good: number; poor: number }
> = {
  LCP: { key: 'lcpMs', unit: 'ms', good: 2500, poor: 4000 },
  INP: { key: 'inpMs', unit: 'ms', good: 200, poor: 500 },
  CLS: { key: 'cls', unit: '', good: 0.1, poor: 0.25 },
  FCP: { key: 'fcpMs', unit: 'ms', good: 1800, poor: 3000 },
  TTFB: { key: 'ttfbMs', unit: 'ms', good: 800, poor: 1800 },
};
export const WEB_VITAL_ORDER = Object.keys(CWV_THRESHOLDS) as WebVital[];

export function cwvStatus(metric: WebVital, value: number | null): CwvStatus | null {
  if (value === null) return null;
  const t = CWV_THRESHOLDS[metric];
  if (value <= t.good) return 'good';
  if (value <= t.poor) return 'needs-improvement';
  return 'poor';
}

export type LabMetric = 'LCP' | 'CLS' | 'FCP' | 'TBT' | 'SI';

/** Lighthouse lab bands (same cuts as the PageSpeed report); `key` points at the lab averages. */
export const LAB_THRESHOLDS: Record<
  LabMetric,
  { key: keyof MetricsAverages; good: number; poor: number }
> = {
  LCP: { key: 'lcpMs', good: 2500, poor: 4000 },
  CLS: { key: 'cls', good: 0.1, poor: 0.25 },
  FCP: { key: 'fcpMs', good: 1800, poor: 3000 },
  TBT: { key: 'tbtMs', good: 200, poor: 600 },
  SI: { key: 'speedIndexMs', good: 3400, poor: 5800 },
};

/** Status of a lab value, same bands logic as the field vitals. */
export function labStatus(metric: LabMetric, value: number | null): CwvStatus | null {
  if (value === null) return null;
  const t = LAB_THRESHOLDS[metric];
  if (value <= t.good) return 'good';
  if (value <= t.poor) return 'needs-improvement';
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

/** Core Web Vitals status from field (CrUX) data; a missing value stays null (no lab stand-in). */
export function cwvSummary(field: FieldAverages | FieldDelta): CwvSummaryEntry[] {
  return WEB_VITAL_ORDER.map((metric) => {
    const t = CWV_THRESHOLDS[metric];
    const value = field[t.key];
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
  cls: 'CLS',
  fcpMs: 'FCP',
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
