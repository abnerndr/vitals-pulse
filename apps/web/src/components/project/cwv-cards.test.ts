import { describe, expect, it } from 'vitest';
import type { FieldAverages, FieldDelta, MetricsAverages } from '@vitalspulse/shared';
import { buildFieldCards, buildLabCards, scopeLabel } from './cwv-card-specs';

const lab: MetricsAverages = {
  performance: 60,
  accessibility: 90,
  bestPractices: 90,
  seo: 90,
  lcpMs: 2400,
  cls: 0.3,
  fcpMs: 1500,
  tbtMs: 700,
  speedIndexMs: 3500,
};
const labDelta: MetricsAverages = { ...lab, lcpMs: -100, tbtMs: 50 };
const field: FieldAverages = {
  scope: 'URL',
  lcpMs: 2000,
  inpMs: 250,
  cls: 0.05,
  fcpMs: 1700,
  ttfbMs: 900,
};
const noDelta: FieldDelta = { lcpMs: null, inpMs: null, cls: null, fcpMs: null, ttfbMs: null };

describe('buildLabCards', () => {
  it('Lighthouse lab cards: LCP, TBT, CLS, FCP and Speed Index with lab bands', () => {
    const cards = buildLabCards(lab, labDelta, 'MOBILE');
    expect(cards.map((c) => c.id)).toEqual(['lcp', 'tbt', 'cls', 'fcp', 'si']);
    const by = Object.fromEntries(cards.map((c) => [c.id, c]));
    expect(by.lcp).toMatchObject({ value: 2400, delta: -100, status: 'good' });
    expect(by.tbt).toMatchObject({ value: 700, delta: 50, status: 'poor' });
    expect(by.cls).toMatchObject({ status: 'poor' });
    expect(by.si).toMatchObject({ value: 3500, status: 'needs-improvement', good: 3400 });
  });
  it('desktop cards use the Lighthouse desktop bands', () => {
    const by = Object.fromEntries(buildLabCards(lab, labDelta, 'DESKTOP').map((c) => [c.id, c]));
    expect(by.lcp).toMatchObject({
      value: 2400,
      status: 'needs-improvement',
      good: 1200,
      poor: 2400,
    });
    expect(by.fcp).toMatchObject({ value: 1500, status: 'needs-improvement', good: 934 });
    expect(by.si).toMatchObject({ value: 3500, status: 'poor', poor: 2300 });
  });
});

describe('buildFieldCards', () => {
  it('CrUX cards: LCP, INP, CLS, FCP and TTFB with the Web Vitals thresholds', () => {
    const cards = buildFieldCards(field, { ...noDelta, inpMs: -20 });
    expect(cards.map((c) => c.id)).toEqual(['lcp', 'inp', 'cls', 'fcp', 'ttfb']);
    const by = Object.fromEntries(cards.map((c) => [c.id, c]));
    expect(by.inp).toMatchObject({ value: 250, delta: -20, status: 'needs-improvement' });
    expect(by.ttfb).toMatchObject({ value: 900, status: 'needs-improvement', good: 800 });
  });

  it('no field data: every card has no value and no status (no lab stand-in)', () => {
    const empty: FieldAverages = { scope: null, ...noDelta };
    const cards = buildFieldCards(empty, noDelta);
    expect(cards.every((c) => c.value === null && c.status === null)).toBe(true);
  });
});

describe('scopeLabel', () => {
  it('names the CrUX scope', () => {
    expect(scopeLabel('URL')).toBe('Esta URL');
    expect(scopeLabel('ORIGIN')).toBe('Origem');
    expect(scopeLabel(null)).toBeNull();
  });
});
