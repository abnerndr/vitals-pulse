import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { parsePsiResponse, type PsiApiResponse } from '../../src/services/pagespeed/parse.js';

const fixture = JSON.parse(
  readFileSync(new URL('../fixtures/psi-mobile.json', import.meta.url), 'utf8'),
) as PsiApiResponse;

describe('parsePsiResponse', () => {
  it('extracts scores, lab metrics, CrUX INP and overall category', () => {
    const m = parsePsiResponse(fixture);
    expect(m).toMatchObject({
      performanceScore: 67,
      accessibilityScore: 92, // 91.5 rounds up
      bestPracticesScore: 100,
      seoScore: 90,
      lcpMs: 3457,
      fcpMs: 1789,
      ttfbMs: 312,
      speedIndexMs: 4121, // 4120.5 -> 4121
      tbtMs: 390,
      cls: 0.0123456,
      inpMs: 212,
      cruxOverallCategory: 'AVERAGE',
      analyzedUrl: 'https://example.com/',
    });
  });

  it('returns nulls when categories, audits and CrUX are missing', () => {
    const m = parsePsiResponse({ lighthouseResult: {} });
    expect(m).toMatchObject({
      performanceScore: null,
      accessibilityScore: null,
      bestPracticesScore: null,
      seoScore: null,
      lcpMs: null,
      fcpMs: null,
      ttfbMs: null,
      speedIndexMs: null,
      tbtMs: null,
      cls: null,
      inpMs: null,
      cruxOverallCategory: null,
      analyzedUrl: null,
    });
    expect(m.opportunitiesJson).toEqual([]);
    expect(parsePsiResponse({}).performanceScore).toBeNull();
  });

  it('prefers the final URL and ignores non-http values', () => {
    expect(
      parsePsiResponse({
        lighthouseResult: {
          requestedUrl: 'https://example.com/start',
          finalUrl: 'https://example.com/final',
        },
      }).analyzedUrl,
    ).toBe('https://example.com/final');
    expect(
      parsePsiResponse({ lighthouseResult: { finalUrl: 'javascript:alert(1)' } }).analyzedUrl,
    ).toBeNull();
  });

  it('keeps a 0 score as 0 (not null)', () => {
    const m = parsePsiResponse({ lighthouseResult: { categories: { performance: { score: 0 } } } });
    expect(m.performanceScore).toBe(0);
  });

  it('selects opportunities/insights with score<0.9 or null, sorted by savings, links stripped', () => {
    const { opportunitiesJson: o } = parsePsiResponse(fixture);
    expect(o.map((x) => x.id)).toEqual([
      'unused-javascript', // 900ms
      'uses-optimized-images', // 450ms, 184320 bytes
      'render-blocking-resources', // 450ms, 0 bytes
      'image-delivery-insight', // 120ms (insight with savings fields)
      'uses-text-compression', // 80ms, null score
    ]);
    expect(o[0]).toEqual({
      id: 'unused-javascript',
      title: 'Reduza o JavaScript não usado',
      description: 'Reduza o JavaScript não usado. Saiba como',
      savingsMs: 900,
      savingsBytes: 250000,
      score: 0.4,
    });
    expect(o.find((x) => x.id === 'uses-text-compression')?.score).toBeNull();
    expect(JSON.stringify(o)).not.toContain('http');
  });

  it('caps at 10 entries and 300 chars per description', () => {
    const audits: Record<string, unknown> = {};
    for (let i = 0; i < 15; i++) {
      audits[`a${i}`] = {
        title: `t${i}`,
        description: 'x'.repeat(500),
        score: 0.1,
        details: { type: 'opportunity', overallSavingsMs: 100 + i },
      };
    }
    const { opportunitiesJson: o } = parsePsiResponse({ lighthouseResult: { audits } as never });
    expect(o).toHaveLength(10);
    expect(o[0]!.id).toBe('a14');
    expect(o[0]!.description.length).toBeLessThanOrEqual(300);
    expect(o[0]!.savingsBytes).toBeNull();
  });

  it('does not carry the raw payload', () => {
    expect(JSON.stringify(parsePsiResponse(fixture)).length).toBeLessThan(2500);
  });
});
