import {
  CWV_THRESHOLDS,
  cwvStatus,
  labStatus,
  labThresholds,
  type CwvStatus,
  type FieldAverages,
  type FieldDelta,
  type FieldScope,
  type LabMetric,
  type MetricsAverages,
  type RunStrategy,
  type WebVital,
} from '@vitalspulse/shared';
import { formatCls, formatMs } from '@/lib/format';
import { roundCls, roundMs } from './delta';

/** One metric card of the overview (lab or field). */
export interface CardSpec {
  id: string;
  title: string;
  value: number | null;
  delta: number | null;
  status: CwvStatus | null;
  format: (v: number | null) => string;
  round: (v: number) => number;
  good: number;
  poor: number;
}

const LAB_ORDER: LabMetric[] = ['LCP', 'TBT', 'CLS', 'FCP', 'SI'];
const LAB_TITLE: Record<LabMetric, string> = {
  LCP: 'LCP',
  TBT: 'TBT',
  CLS: 'CLS',
  FCP: 'FCP',
  SI: 'Speed Index',
};
const FIELD_ORDER: WebVital[] = ['LCP', 'INP', 'CLS', 'FCP', 'TTFB'];

const formatting = (isCls: boolean) =>
  isCls ? { format: formatCls, round: roundCls } : { format: formatMs, round: roundMs };

/** Lighthouse lab cards (LCP, TBT, CLS, FCP, Speed Index), with the lab bands of the strategy. */
export function buildLabCards(
  lab: MetricsAverages,
  delta: MetricsAverages,
  strategy: RunStrategy,
): CardSpec[] {
  const bands = labThresholds(strategy);
  return LAB_ORDER.map((metric) => {
    const t = bands[metric];
    const value = lab[t.key];
    return {
      id: metric.toLowerCase(),
      title: LAB_TITLE[metric],
      value,
      delta: delta[t.key],
      status: labStatus(metric, value, strategy),
      ...formatting(metric === 'CLS'),
      good: t.good,
      poor: t.poor,
    };
  });
}

/** CrUX (real users) cards: LCP, INP, CLS, FCP, TTFB. A missing value stays empty. */
export function buildFieldCards(field: FieldAverages, delta: FieldDelta): CardSpec[] {
  return FIELD_ORDER.map((metric) => {
    const t = CWV_THRESHOLDS[metric];
    const value = field[t.key];
    return {
      id: metric.toLowerCase(),
      title: metric,
      value,
      delta: delta[t.key],
      status: cwvStatus(metric, value),
      ...formatting(metric === 'CLS'),
      good: t.good,
      poor: t.poor,
    };
  });
}

/** Badge of the CrUX scope: data for this very page, or for the whole site (origin). */
export function scopeLabel(scope: FieldScope | null): 'Esta URL' | 'Origem' | null {
  if (scope === 'URL') return 'Esta URL';
  if (scope === 'ORIGIN') return 'Origem';
  return null;
}
