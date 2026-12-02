import { describe, expect, it } from 'vitest';
import { cwvStatus, tbtStatus } from '../src/cwv.js';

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
  it('classifies TBT (lab)', () => {
    expect(tbtStatus(200)).toBe('good');
    expect(tbtStatus(600)).toBe('needs-improvement');
    expect(tbtStatus(601)).toBe('poor');
    expect(tbtStatus(null)).toBeNull();
  });
});
