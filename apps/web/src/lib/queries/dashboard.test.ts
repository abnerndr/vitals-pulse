import { describe, expect, it } from 'vitest';
import { parseDashboardPeriod } from './dashboard';

describe('parseDashboardPeriod', () => {
  it('accepts only the supported periods', () => {
    expect(parseDashboardPeriod('7')).toBe(7);
    expect(parseDashboardPeriod('90')).toBe(90);
    expect(parseDashboardPeriod('15')).toBe(30);
  });
  it('falls back to 30 on garbage', () => {
    for (const raw of ['abc', '7x', '', ' 7', '7.0', '-7', null, undefined]) {
      expect(parseDashboardPeriod(raw)).toBe(30);
    }
  });
});
