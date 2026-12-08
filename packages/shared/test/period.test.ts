import { describe, expect, it } from 'vitest';
import { metricsQuerySchema, periodFilterSchema } from '../src/period.js';

describe('periodFilterSchema', () => {
  it.each(['7d', '30d', '90d', '180d', '365d'])('accepts preset %s', (period) => {
    expect(periodFilterSchema.safeParse({ period }).success).toBe(true);
  });

  it('rejects unknown period', () => {
    expect(periodFilterSchema.safeParse({ period: '14d' }).success).toBe(false);
  });

  it('custom requires both dates', () => {
    expect(periodFilterSchema.safeParse({ period: 'custom' }).success).toBe(false);
    expect(
      periodFilterSchema.safeParse({ period: 'custom', startDate: '2026-01-01' }).success,
    ).toBe(false);
  });

  it('custom accepts startDate <= endDate', () => {
    expect(
      periodFilterSchema.safeParse({
        period: 'custom',
        startDate: '2026-01-01',
        endDate: '2026-01-31',
      }).success,
    ).toBe(true);
    expect(
      periodFilterSchema.safeParse({
        period: 'custom',
        startDate: '2026-01-01',
        endDate: '2026-01-01',
      }).success,
    ).toBe(true);
  });

  it('custom rejects startDate > endDate', () => {
    const r = periodFilterSchema.safeParse({
      period: 'custom',
      startDate: '2026-02-01',
      endDate: '2026-01-01',
    });
    expect(r.success).toBe(false);
  });

  it('custom rejects non-ISO / invalid dates', () => {
    expect(
      periodFilterSchema.safeParse({
        period: 'custom',
        startDate: '01/01/2026',
        endDate: '2026-02-01',
      }).success,
    ).toBe(false);
    expect(
      periodFilterSchema.safeParse({
        period: 'custom',
        startDate: '2026-02-30',
        endDate: '2026-03-05',
      }).success,
    ).toBe(false);
  });

  it('accepts full ISO datetimes for custom', () => {
    expect(
      periodFilterSchema.safeParse({
        period: 'custom',
        startDate: '2026-01-01T00:00:00Z',
        endDate: '2026-01-02T00:00:00Z',
      }).success,
    ).toBe(true);
  });

  it('presets ignore/forbid nothing extra: dates optional', () => {
    expect(periodFilterSchema.safeParse({ period: '7d', startDate: '2026-01-01' }).success).toBe(
      true,
    );
  });
});

describe('metricsQuerySchema', () => {
  it('defaults strategy to mobile and period to 30d', () => {
    const r = metricsQuerySchema.parse({});
    expect(r.strategy).toBe('mobile');
    expect(r.period).toBe('30d');
  });
  it('accepts itemId and strategy', () => {
    const r = metricsQuerySchema.safeParse({ period: '7d', strategy: 'mobile', itemId: 'abc' });
    expect(r.success).toBe(true);
  });
  it('rejects bad strategy', () => {
    expect(metricsQuerySchema.safeParse({ period: '7d', strategy: 'both' }).success).toBe(false);
  });
  it('enforces custom date rules', () => {
    expect(metricsQuerySchema.safeParse({ period: 'custom' }).success).toBe(false);
  });
});
