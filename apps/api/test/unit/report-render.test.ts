import { describe, expect, it } from 'vitest';
import {
  renderMetricsReport,
  type MetricsReport,
  type ReportRun,
} from '../../src/services/report.js';

const sample = (performanceScore: number) => ({
  performanceScore,
  accessibilityScore: null,
  bestPracticesScore: null,
  seoScore: null,
  lcpMs: null,
  fcpMs: null,
  tbtMs: null,
  cls: null,
  speedIndexMs: null,
  fetchTime: null,
});

const run = (over: Partial<ReportRun>): ReportRun => ({
  executedAt: new Date('2026-12-08T13:00:00Z'),
  strategy: 'MOBILE',
  triggerType: 'CRON',
  status: 'SUCCESS',
  errorMessage: null,
  analyzedUrl: 'https://example.com/',
  performanceScore: 62,
  accessibilityScore: 90,
  bestPracticesScore: 90,
  seoScore: 90,
  lcpMs: 2600,
  cls: 0.02,
  fcpMs: 1200,
  serverResponseMs: 300,
  speedIndexMs: 3100,
  tbtMs: 150,
  fieldLcpMs: null,
  fieldInpMs: null,
  fieldCls: null,
  fieldFcpMs: null,
  fieldTtfbMs: null,
  fieldScope: null,
  sampleCount: 1,
  samples: null,
  durationMs: 9000,
  opportunities: [],
  ...over,
});

const report = (runs: ReportRun[]): MetricsReport => ({
  projectName: 'P',
  projectSlug: 'p',
  range: 'day',
  window: {
    start: new Date('2026-12-08T03:00:00Z'),
    end: new Date('2026-12-09T03:00:00Z'),
    label: '08/12/2026',
  },
  timezone: 'America/Sao_Paulo',
  generatedAt: new Date('2026-12-08T15:00:00Z'),
  truncated: false,
  items: [{ label: 'Home', url: 'https://example.com/', runs }],
});

describe('renderMetricsReport', () => {
  it('separates lab and field columns and shows the sample range', () => {
    const html = renderMetricsReport(
      report([
        run({
          sampleCount: 3,
          samples: [sample(58), sample(62), sample(67)],
          fieldScope: 'ORIGIN',
          fieldInpMs: 180,
          fieldTtfbMs: 900,
        }),
      ]),
    );
    expect(html).toContain('Laboratório (Lighthouse)');
    expect(html).toContain('Usuários reais (CrUX, 28 dias)');
    expect(html).toContain('58–67');
    expect(html).toContain('Origem');
    expect(html).toContain('180 ms');
  });

  it('averages performance per strategy, never Mobile and Desktop together', () => {
    const html = renderMetricsReport(
      report([
        run({ strategy: 'MOBILE', performanceScore: 40 }),
        run({ strategy: 'DESKTOP', performanceScore: 90 }),
      ]),
    );
    expect(html).toContain('Mobile: performance média 40');
    expect(html).toContain('Desktop: performance média 90');
    expect(html).not.toContain('performance média 65');
  });

  it('the field INP average never mixes URL scope, origin scope and runs without scope', () => {
    const mixed = renderMetricsReport(
      report([
        run({ fieldScope: 'URL', fieldInpMs: 100 }),
        run({ fieldScope: 'ORIGIN', fieldInpMs: 900 }),
        run({ fieldScope: null, fieldInpMs: 500 }),
      ]),
    );
    expect(mixed).toContain('INP médio (usuários reais, Esta URL) 100 ms');

    // No URL-scope run: origin data, each origin counted once (a redirect may change the origin).
    const originOnly = renderMetricsReport(
      report([
        run({ fieldScope: 'ORIGIN', fieldInpMs: 900 }),
        run({ fieldScope: 'ORIGIN', fieldInpMs: 700 }),
        run({ fieldScope: 'ORIGIN', fieldInpMs: 100, analyzedUrl: 'https://www.example.org/' }),
        run({ fieldScope: null, fieldInpMs: 5000 }),
      ]),
    );
    expect(originOnly).toContain('INP médio (usuários reais, Origem) 450 ms');

    const none = renderMetricsReport(report([run({ fieldScope: null, fieldInpMs: 500 })]));
    expect(none).toContain('INP médio (usuários reais) —');
  });

  it('single-sample and older runs show no range', () => {
    const html = renderMetricsReport(report([run({ sampleCount: 1, samples: null })]));
    expect(html).not.toContain('–');
  });
});
