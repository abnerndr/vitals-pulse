import { describe, expect, it } from 'vitest';
import { cwvStatus, cwvSummary, LAB_THRESHOLDS, labStatus } from '../src/cwv.js';

describe('cwvStatus', () => {
  it('applies the Google thresholds (inclusive upper bounds)', () => {
    expect(cwvStatus('LCP', 2500)).toBe('good');
    expect(cwvStatus('LCP', 2501)).toBe('needs-improvement');
    expect(cwvStatus('LCP', 4000)).toBe('needs-improvement');
    expect(cwvStatus('LCP', 4001)).toBe('poor');
    expect(cwvStatus('INP', 200)).toBe('good');
    expect(cwvStatus('INP', 500)).toBe('needs-improvement');
    expect(cwvStatus('INP', 501)).toBe('poor');
    expect(cwvStatus('CLS', 0.1)).toBe('good');
    expect(cwvStatus('CLS', 0.25)).toBe('needs-improvement');
    expect(cwvStatus('CLS', 0.26)).toBe('poor');
    expect(cwvStatus('FCP', 1800)).toBe('good');
    expect(cwvStatus('FCP', 3000)).toBe('needs-improvement');
    expect(cwvStatus('TTFB', 800)).toBe('good');
    expect(cwvStatus('TTFB', 1801)).toBe('poor');
    expect(cwvStatus('LCP', null)).toBeNull();
  });
  it('classifies lab metrics with the Lighthouse bands', () => {
    expect(labStatus('SI', 3400)).toBe('good');
    expect(labStatus('SI', 3500)).toBe('needs-improvement');
    expect(labStatus('SI', 5801)).toBe('poor');
    expect(labStatus('TBT', 200)).toBe('good');
    expect(labStatus('TBT', 600)).toBe('needs-improvement');
    expect(labStatus('TBT', 601)).toBe('poor');
    expect(labStatus('LCP', 4001)).toBe('poor');
    expect(labStatus('CLS', 0.1)).toBe('good');
    expect(labStatus('FCP', 1801)).toBe('needs-improvement');
    expect(labStatus('TBT', null)).toBeNull();
    expect(LAB_THRESHOLDS.SI).toEqual({ key: 'speedIndexMs', good: 3400, poor: 5800 });
  });
});

describe('cwvSummary', () => {
  it('reads INP and TTFB from the field (CrUX) averages', () => {
    const entries = cwvSummary({
      scope: 'URL',
      lcpMs: 2000,
      inpMs: 300,
      cls: 0.3,
      fcpMs: null,
      ttfbMs: 900,
    });
    expect(entries.map((e) => [e.metric, e.value, e.status])).toEqual([
      ['LCP', 2000, 'good'],
      ['INP', 300, 'needs-improvement'],
      ['CLS', 0.3, 'poor'],
      ['FCP', null, null],
      ['TTFB', 900, 'needs-improvement'],
    ]);
  });
});
