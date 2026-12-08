import type { ItemLatestRun } from '@vitalspulse/shared';
import { describe, expect, it } from 'vitest';
import { latestRunView } from '../../src/mcp/tools/latest-run.js';

const latest: ItemLatestRun = {
  status: 'SUCCESS',
  performanceScore: 62,
  accessibilityScore: 90,
  bestPracticesScore: 100,
  seoScore: 92,
  lcpMs: 2600,
  cls: 0.02,
  fcpMs: 1200,
  tbtMs: 150,
  speedIndexMs: 3100,
  fieldScope: 'ORIGIN',
  fieldLcpMs: 2400,
  fieldInpMs: 180,
  fieldCls: 0.05,
  fieldFcpMs: 1500,
  fieldTtfbMs: 700,
  sampleCount: 3,
  performanceRange: { min: 58, max: 67 },
  scheduledFor: '2026-12-08T11:00:00.000Z',
  executedAt: '2026-12-08T11:02:00.000Z',
};

describe('latestRunView (MCP list_project_items)', () => {
  it('groups the latest run into scores, lab and field (with the CrUX scope) plus samples', () => {
    expect(latestRunView(latest)).toEqual({
      status: 'SUCCESS',
      executedAt: '2026-12-08T11:02:00.000Z',
      scheduledFor: '2026-12-08T11:00:00.000Z',
      scores: { performance: 62, accessibility: 90, bestPractices: 100, seo: 92 },
      lab: { lcpMs: 2600, cls: 0.02, fcpMs: 1200, tbtMs: 150, speedIndexMs: 3100 },
      field: { scope: 'ORIGIN', lcpMs: 2400, inpMs: 180, cls: 0.05, fcpMs: 1500, ttfbMs: 700 },
      samples: { count: 3, min: 58, max: 67 },
    });
  });

  it('a single-sample run has samples null; no run stays null', () => {
    expect(
      latestRunView({ ...latest, sampleCount: 1, performanceRange: null })!.samples,
    ).toBeNull();
    expect(latestRunView(null)).toBeNull();
  });
});
