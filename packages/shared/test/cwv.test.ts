import { describe, expect, it } from 'vitest';
import { cwvStatus, cwvSummary, LAB_THRESHOLDS, labStatus, labThresholds } from '../src/cwv.js';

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
    expect(labStatus('SI', 3400, 'MOBILE')).toBe('good');
    expect(labStatus('SI', 3500, 'MOBILE')).toBe('needs-improvement');
    expect(labStatus('SI', 5801, 'MOBILE')).toBe('poor');
    expect(labStatus('TBT', 200, 'MOBILE')).toBe('good');
    expect(labStatus('TBT', 600, 'MOBILE')).toBe('needs-improvement');
    expect(labStatus('TBT', 601, 'MOBILE')).toBe('poor');
    expect(labStatus('LCP', 4001, 'MOBILE')).toBe('poor');
    expect(labStatus('CLS', 0.1, 'MOBILE')).toBe('good');
    expect(labStatus('FCP', 1801, 'MOBILE')).toBe('needs-improvement');
    expect(labStatus('TBT', null, 'MOBILE')).toBeNull();
    expect(LAB_THRESHOLDS.SI).toEqual({ key: 'speedIndexMs', good: 3400, poor: 5800 });
  });
  it('desktop uses the tighter Lighthouse desktop cut-offs, like the PageSpeed report', () => {
    expect(labStatus('LCP', 2000, 'MOBILE')).toBe('good');
    expect(labStatus('LCP', 2000, 'DESKTOP')).toBe('needs-improvement');
    expect(labStatus('LCP', 1200, 'DESKTOP')).toBe('good');
    expect(labStatus('LCP', 2401, 'DESKTOP')).toBe('poor');
    expect(labStatus('FCP', 934, 'DESKTOP')).toBe('good');
    expect(labStatus('FCP', 1601, 'DESKTOP')).toBe('poor');
    expect(labStatus('TBT', 151, 'DESKTOP')).toBe('needs-improvement');
    expect(labStatus('TBT', 351, 'DESKTOP')).toBe('poor');
    expect(labStatus('SI', 1311, 'DESKTOP')).toBe('good');
    expect(labStatus('SI', 2301, 'DESKTOP')).toBe('poor');
    expect(labStatus('CLS', 0.25, 'DESKTOP')).toBe('needs-improvement');
    expect(labThresholds('DESKTOP').LCP).toEqual({ key: 'lcpMs', good: 1200, poor: 2400 });
    expect(labThresholds('MOBILE')).toBe(LAB_THRESHOLDS);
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
