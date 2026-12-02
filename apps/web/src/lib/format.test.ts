import { describe, expect, it } from 'vitest';
import { formatDayMonth, formatNumber, formatPercent, ratioOf } from './format';

describe('formatNumber', () => {
  it('uses pt-BR grouping', () => {
    expect(formatNumber(25000)).toBe('25.000');
    expect(formatNumber(0)).toBe('0');
    expect(formatNumber(1234567)).toBe('1.234.567');
  });
});

describe('formatPercent', () => {
  it('formats ratios with pt-BR decimal comma', () => {
    expect(formatPercent(0.125).replace(/\s/g, '')).toBe('12,5%');
    expect(formatPercent(0)).toBe('0%');
    expect(formatPercent(1)).toBe('100%');
  });
});

describe('ratioOf', () => {
  it('clamps and guards against zero totals', () => {
    expect(ratioOf(5, 10)).toBe(0.5);
    expect(ratioOf(30, 10)).toBe(1);
    expect(ratioOf(-1, 10)).toBe(0);
    expect(ratioOf(5, 0)).toBe(0);
  });
});

describe('formatDayMonth', () => {
  it('converts ISO dates to dd/MM', () => {
    expect(formatDayMonth('2026-12-02')).toBe('02/12');
    expect(formatDayMonth('2026-01-31T00:00:00.000Z')).toBe('31/01');
  });
  it('returns the input when it is not an ISO date', () => {
    expect(formatDayMonth('abc')).toBe('abc');
  });
});
