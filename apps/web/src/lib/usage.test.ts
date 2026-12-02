import { describe, expect, it } from 'vitest';
import { psiDaySeries, successRatio } from './usage';

describe('psiDaySeries', () => {
  it('splits 429s out of errors so the stack adds up to the day total', () => {
    const [d] = psiDaySeries([
      { date: '2026-12-01', total: 10, success: 6, errors: 4, rateLimited: 3 },
    ]);
    expect(d).toEqual({ date: '2026-12-01', success: 6, rateLimited: 3, otherErrors: 1 });
    expect(d!.success + d!.rateLimited + d!.otherErrors).toBe(10);
  });

  it('never goes negative', () => {
    const [d] = psiDaySeries([
      { date: '2026-12-01', total: 2, success: 0, errors: 1, rateLimited: 2 },
    ]);
    expect(d!.otherErrors).toBe(0);
  });
});

describe('successRatio', () => {
  it('is null without calls and a ratio otherwise', () => {
    expect(successRatio({ total: 0, success: 0 })).toBeNull();
    expect(successRatio({ total: 8, success: 6 })).toBe(0.75);
  });
});
