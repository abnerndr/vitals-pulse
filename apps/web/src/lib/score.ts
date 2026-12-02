export type ScoreBand = 'good' | 'average' | 'poor';

/** Lighthouse bands: good >= 90, average 50-89, poor < 50; null when there is no score. */
export function scoreBand(score: number | null | undefined): ScoreBand | null {
  if (score == null) return null;
  if (score >= 90) return 'good';
  if (score >= 50) return 'average';
  return 'poor';
}
