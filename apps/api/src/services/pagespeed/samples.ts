import type { RunSample } from '@vitalspulse/shared';
import type { ParsedMetrics } from './parse.js';

/** One PSI execution, parsed. A run stores the median sample whole, never a synthetic average. */
export type Sample = ParsedMetrics;

/** Middle element of a sorted list; with an even count, the lower of the two middle ones. */
const lowerMiddle = <T>(sorted: readonly T[]): T => sorted[Math.floor((sorted.length - 1) / 2)]!;

/**
 * The sample whose Performance score is the median (even count: the lower middle score). Samples
 * without a score are ignored when any has one; if none has, the first sample is returned. On a
 * score tie, the sample whose LCP is closest to the median LCP of the scored samples wins (null
 * LCP counts as infinitely far; remaining ties keep collection order).
 */
export function pickMedianSample(samples: readonly Sample[]): Sample {
  if (samples.length === 0) throw new Error('pickMedianSample: no samples');
  const scored = samples.filter((s) => s.performanceScore !== null);
  if (scored.length === 0) return samples[0]!;
  const medianScore = lowerMiddle(scored.map((s) => s.performanceScore!).sort((a, b) => a - b));
  const tied = scored.filter((s) => s.performanceScore === medianScore);
  if (tied.length === 1) return tied[0]!;
  const lcps = scored
    .map((s) => s.lcpMs)
    .filter((v): v is number => v !== null)
    .sort((a, b) => a - b);
  if (lcps.length === 0) return tied[0]!;
  const medianLcp = lowerMiddle(lcps);
  const distance = (s: Sample) =>
    s.lcpMs === null ? Number.POSITIVE_INFINITY : Math.abs(s.lcpMs - medianLcp);
  let best = tied[0]!;
  for (const s of tied.slice(1)) if (distance(s) < distance(best)) best = s;
  return best;
}

/** Compact per-sample record stored in `samplesJson` (scores, lab metrics, fetchTime). */
export function summarizeSample(s: Sample): RunSample {
  return {
    performanceScore: s.performanceScore,
    accessibilityScore: s.accessibilityScore,
    bestPracticesScore: s.bestPracticesScore,
    seoScore: s.seoScore,
    lcpMs: s.lcpMs,
    fcpMs: s.fcpMs,
    tbtMs: s.tbtMs,
    cls: s.cls,
    speedIndexMs: s.speedIndexMs,
    fetchTime: s.fetchTime,
  };
}

/** Same Google analysis served again from PSI's cache (same non-null fetchTime). */
export function isDuplicateAnalysis(s: Sample, existing: readonly Sample[]): boolean {
  return s.fetchTime !== null && existing.some((e) => e.fetchTime === s.fetchTime);
}

/** Min/max performance among the scored samples; null with fewer than 2 (single or older runs). */
export function performanceRange(sampleScores: unknown): { min: number; max: number } | null {
  if (!Array.isArray(sampleScores)) return null;
  const scores = sampleScores.filter((v): v is number => typeof v === 'number');
  if (scores.length < 2) return null;
  return { min: Math.min(...scores), max: Math.max(...scores) };
}
