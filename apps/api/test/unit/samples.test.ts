import { describe, expect, it } from 'vitest';
import type { ParsedMetrics } from '../../src/services/pagespeed/parse.js';
import {
  isDuplicateAnalysis,
  performanceRange,
  pickMedianSample,
  summarizeSample,
} from '../../src/services/pagespeed/samples.js';

const baseSample: ParsedMetrics = {
  performanceScore: 50,
  accessibilityScore: 90,
  bestPracticesScore: 100,
  seoScore: 92,
  lcpMs: 2500,
  fcpMs: 1500,
  speedIndexMs: 3000,
  tbtMs: 200,
  cls: 0.05,
  serverResponseMs: 300,
  fieldLcpMs: 2400,
  fieldInpMs: 180,
  fieldCls: 0.04,
  fieldFcpMs: 1400,
  fieldTtfbMs: 700,
  fieldScope: 'URL',
  cruxOverallCategory: 'AVERAGE',
  opportunitiesJson: [],
  analyzedUrl: 'https://example.com/',
  lighthouseVersion: '12.6.0',
  fetchTime: null,
  runWarnings: [],
};

const s = (
  performanceScore: number | null,
  lcpMs: number | null,
  fetchTime: string | null = null,
) => ({ ...baseSample, performanceScore, lcpMs, fetchTime }) satisfies ParsedMetrics;

describe('pickMedianSample', () => {
  it('odd count: picks the middle score', () =>
    expect(pickMedianSample([s(70, 1), s(50, 2), s(60, 3)]).performanceScore).toBe(60));

  it('even count: picks the lower of the two middle scores', () =>
    expect(pickMedianSample([s(70, 1), s(50, 2), s(60, 3), s(80, 4)]).performanceScore).toBe(60));

  it('score tie: LCP closest to the median LCP', () =>
    expect(
      pickMedianSample([s(60, 1000), s(60, 3000), s(60, 2100), s(90, 2000), s(40, 2200)]).lcpMs,
    ).toBe(2100));

  it('ignores null scores when some are not null; all null → first', () => {
    expect(pickMedianSample([s(null, 1), s(55, 2)]).performanceScore).toBe(55);
    const first = s(null, 9);
    expect(pickMedianSample([first, s(null, 1)])).toBe(first);
  });

  it('1 sample → itself; empty throws', () => {
    const one = s(42, 1);
    expect(pickMedianSample([one])).toBe(one);
    expect(() => pickMedianSample([])).toThrow();
  });

  it('returns the whole sample (field data, opportunities and metadata included)', () => {
    const mid = { ...s(60, 3, 't2'), fieldScope: 'ORIGIN' as const, fieldLcpMs: 9999 };
    expect(pickMedianSample([s(70, 1, 't1'), mid, s(50, 2, 't3')])).toBe(mid);
  });
});

describe('isDuplicateAnalysis', () => {
  it('compares non-null fetchTime', () => {
    expect(isDuplicateAnalysis(s(1, 1, 't1'), [s(2, 2, 't1')])).toBe(true);
    expect(isDuplicateAnalysis(s(1, 1, 't1'), [s(2, 2, 't2')])).toBe(false);
    expect(isDuplicateAnalysis(s(1, 1, null), [s(2, 2, null)])).toBe(false);
  });
});

describe('summarizeSample', () => {
  it('keeps only scores, lab metrics and fetchTime', () =>
    expect(Object.keys(summarizeSample(s(1, 1, 't')))).toEqual([
      'performanceScore',
      'accessibilityScore',
      'bestPracticesScore',
      'seoScore',
      'lcpMs',
      'fcpMs',
      'tbtMs',
      'cls',
      'speedIndexMs',
      'fetchTime',
    ]));
});

describe('performanceRange', () => {
  it('min and max of the scored samples', () => {
    expect(performanceRange([58, 62, 67])).toEqual({ min: 58, max: 67 });
    expect(performanceRange([67, null, 58])).toEqual({ min: 58, max: 67 });
  });

  it('null with fewer than 2 scored samples or no samples (older runs)', () => {
    expect(performanceRange([61])).toBeNull();
    expect(performanceRange([61, null])).toBeNull();
    expect(performanceRange([])).toBeNull();
    expect(performanceRange(null)).toBeNull();
    expect(performanceRange({ performanceScore: 1 })).toBeNull();
  });
});
