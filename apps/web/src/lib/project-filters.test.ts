import { describe, expect, it } from 'vitest';
import {
  metricsRequestParams,
  needsNormalization,
  parseProjectParams,
  toSearchParams,
} from './project-filters';

const parse = (qs: string) => {
  const p = new URLSearchParams(qs);
  return parseProjectParams((k) => p.get(k));
};

describe('parseProjectParams', () => {
  it('uses defaults for an empty query', () => {
    expect(parse('')).toEqual({
      filters: { period: '30d', strategy: 'all' },
      tab: 'overview',
    });
  });
  it('reads every filter', () => {
    expect(parse('period=90d&strategy=mobile&item=abc&tab=items')).toEqual({
      filters: { period: '90d', strategy: 'mobile', itemId: 'abc' },
      tab: 'items',
    });
  });
  it('accepts a valid custom range', () => {
    expect(parse('period=custom&start=2026-11-01&end=2026-11-20').filters).toEqual({
      period: 'custom',
      startDate: '2026-11-01',
      endDate: '2026-11-20',
      strategy: 'all',
    });
  });
  it('falls back when the custom range is incomplete, inverted or not a real date', () => {
    for (const qs of [
      'period=custom',
      'period=custom&start=2026-11-01',
      'period=custom&start=2026-11-20&end=2026-11-01',
      'period=custom&start=2026-02-31&end=2026-03-05',
      'period=custom&start=abc&end=def',
    ]) {
      expect(parse(qs).filters.period).toBe('30d');
    }
  });
  it('drops start/end when the period is not custom', () => {
    expect(parse('period=7d&start=2026-11-01&end=2026-11-20').filters).toEqual({
      period: '7d',
      strategy: 'all',
    });
  });
  it('falls back on garbage values', () => {
    const r = parse('period=9d&strategy=tablet&tab=zzz&item=');
    expect(r).toEqual({ filters: { period: '30d', strategy: 'all' }, tab: 'overview' });
  });
});

describe('toSearchParams', () => {
  it('omits defaults and round-trips', () => {
    expect(toSearchParams(parse('')).toString()).toBe('');
    const qs = 'period=custom&start=2026-11-01&end=2026-11-20&strategy=desktop&item=i1&tab=items';
    expect(toSearchParams(parse(qs)).toString()).toBe(qs);
  });
});

describe('needsNormalization', () => {
  it('is false for clean and explicit-default URLs', () => {
    for (const qs of ['', 'period=7d', 'period=30d', 'strategy=all', 'tab=overview', 'tab=items']) {
      expect(needsNormalization(new URLSearchParams(qs))).toBe(false);
    }
  });
  it('is true when a value had to be corrected', () => {
    for (const qs of [
      'period=abc',
      'strategy=x',
      'tab=foo',
      'item=',
      'period=custom',
      'period=7d&start=2026-11-01',
      'period=custom&start=2026-11-20&end=2026-11-01',
    ]) {
      expect(needsNormalization(new URLSearchParams(qs))).toBe(true);
    }
  });
});

describe('metricsRequestParams', () => {
  it('maps filters to the API query', () => {
    expect(metricsRequestParams({ period: '7d', strategy: 'all' })).toEqual({
      period: '7d',
      strategy: 'all',
    });
    expect(
      metricsRequestParams({
        period: 'custom',
        startDate: '2026-11-01',
        endDate: '2026-11-20',
        strategy: 'mobile',
        itemId: 'i1',
      }),
    ).toEqual({
      period: 'custom',
      startDate: '2026-11-01',
      endDate: '2026-11-20',
      strategy: 'mobile',
      itemId: 'i1',
    });
  });
});
