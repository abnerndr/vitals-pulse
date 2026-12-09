import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { parsePsiResponse, type PsiApiResponse } from '../../src/services/pagespeed/parse.js';

const fixture = JSON.parse(
  readFileSync(new URL('../fixtures/psi-mobile.json', import.meta.url), 'utf8'),
) as PsiApiResponse;

describe('parsePsiResponse', () => {
  it('extracts scores, lab metrics, field INP and overall category', () => {
    const m = parsePsiResponse(fixture);
    expect(m).toMatchObject({
      performanceScore: 67,
      accessibilityScore: 92, // 91.5 rounds up
      bestPracticesScore: 100,
      seoScore: 90,
      lcpMs: 3457,
      fcpMs: 1789,
      serverResponseMs: 312,
      speedIndexMs: 4121, // 4120.5 -> 4121
      tbtMs: 390,
      cls: 0.0123456,
      fieldInpMs: 212,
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
      serverResponseMs: null,
      speedIndexMs: null,
      tbtMs: null,
      cls: null,
      fieldInpMs: null,
      fieldScope: null,
      cruxOverallCategory: null,
      analyzedUrl: null,
      lighthouseVersion: null,
      fetchTime: null,
    });
    expect(m.runWarnings).toEqual([]);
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

  it('lab vs field: field CLS comes ÷100 and URL scope', () => {
    const m = parsePsiResponse(fixture);
    expect(m).toMatchObject({
      lcpMs: 3457,
      serverResponseMs: 312,
      fieldLcpMs: 2900,
      fieldInpMs: 212,
      fieldCls: 0.08,
      fieldFcpMs: 1850,
      fieldTtfbMs: 640,
      fieldScope: 'URL',
    });
    expect(m).not.toHaveProperty('inpMs');
    expect(m).not.toHaveProperty('ttfbMs');
  });

  it('origin_fallback → uses originLoadingExperience with ORIGIN scope', () => {
    const json = {
      ...fixture,
      loadingExperience: { ...fixture.loadingExperience, origin_fallback: true },
      originLoadingExperience: {
        metrics: { LARGEST_CONTENTFUL_PAINT_MS: { percentile: 3100 } },
        overall_category: 'SLOW',
      },
    };
    expect(parsePsiResponse(json)).toMatchObject({
      fieldLcpMs: 3100,
      fieldScope: 'ORIGIN',
      cruxOverallCategory: 'SLOW',
      fieldInpMs: null,
    });
  });

  it('origin_fallback without originLoadingExperience → loadingExperience data as ORIGIN', () => {
    const json = {
      ...fixture,
      loadingExperience: { ...fixture.loadingExperience, origin_fallback: true },
    };
    expect(parsePsiResponse(json)).toMatchObject({ fieldLcpMs: 2900, fieldScope: 'ORIGIN' });
  });

  it('no field data → all null and fieldScope null', () => {
    const rest: PsiApiResponse = { ...fixture, loadingExperience: undefined };
    expect(parsePsiResponse(rest)).toMatchObject({
      fieldScope: null,
      fieldLcpMs: null,
      cruxOverallCategory: null,
    });
    expect(parsePsiResponse({ ...rest, loadingExperience: { metrics: {} } }).fieldScope).toBeNull();
  });

  it('Lighthouse metadata', () => {
    const json = {
      ...fixture,
      lighthouseResult: {
        ...fixture.lighthouseResult,
        fetchTime: '2026-12-08T11:00:00.000Z',
        runWarnings: ['Redirecionou'],
      },
    };
    expect(parsePsiResponse(json)).toMatchObject({
      lighthouseVersion: '12.6.0',
      fetchTime: '2026-12-08T11:00:00.000Z',
      runWarnings: ['Redirecionou'],
    });
  });

  it('drops an invalid fetchTime, non-string warnings and caps warning length', () => {
    const json = {
      ...fixture,
      lighthouseResult: {
        ...fixture.lighthouseResult,
        fetchTime: 'not a date',
        runWarnings: ['x'.repeat(500), 42 as unknown as string],
      },
    };
    const m = parsePsiResponse(json);
    expect(m.fetchTime).toBeNull();
    expect(m.runWarnings).toHaveLength(1);
    expect(m.runWarnings[0]!.length).toBe(300);
  });
});
