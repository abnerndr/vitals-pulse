import type { ItemLatestRun } from '@vitalspulse/shared';

/**
 * Latest run of one strategy as list_project_items shows it: scores, lab (Lighthouse) and field
 * (CrUX, with its URL/ORIGIN scope) kept apart, plus the sample range (null with a single sample).
 */
export function latestRunView(run: ItemLatestRun | null) {
  if (!run) return null;
  const range = run.performanceRange;
  return {
    status: run.status,
    executedAt: run.executedAt,
    scheduledFor: run.scheduledFor,
    scores: {
      performance: run.performanceScore,
      accessibility: run.accessibilityScore,
      bestPractices: run.bestPracticesScore,
      seo: run.seoScore,
    },
    lab: {
      lcpMs: run.lcpMs,
      cls: run.cls,
      fcpMs: run.fcpMs,
      tbtMs: run.tbtMs,
      speedIndexMs: run.speedIndexMs,
    },
    field: {
      scope: run.fieldScope,
      lcpMs: run.fieldLcpMs,
      inpMs: run.fieldInpMs,
      cls: run.fieldCls,
      fcpMs: run.fieldFcpMs,
      ttfbMs: run.fieldTtfbMs,
    },
    samples: range ? { count: run.sampleCount, min: range.min, max: range.max } : null,
  };
}
