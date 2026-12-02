'use client';

import { useEffect, useState } from 'react';
import type { MetricsAverages } from '@vitalspulse/shared';
import { useReducedMotion } from '@/hooks/use-reduced-motion';
import { scoreBand, type ScoreBand } from '@/lib/score';
import { cn } from '@/lib/utils';
import { formatNumber } from '@/lib/format';
import { Delta } from './delta';

const RADIUS = 44;
const CIRCUMFERENCE = 2 * Math.PI * RADIUS;

const BAND_STROKE: Record<ScoreBand, string> = {
  good: 'stroke-score-good',
  average: 'stroke-score-average',
  poor: 'stroke-score-poor',
};
const BAND_TEXT: Record<ScoreBand, string> = {
  good: 'text-score-good',
  average: 'text-score-average',
  poor: 'text-score-poor',
};

export const GAUGES: { key: keyof MetricsAverages; label: string }[] = [
  { key: 'performance', label: 'Performance' },
  { key: 'accessibility', label: 'Accessibility' },
  { key: 'bestPractices', label: 'Best Practices' },
  { key: 'seo', label: 'SEO' },
];

/** Hand-built SVG ring: stroke grows to the score (instant under prefers-reduced-motion). */
export function ScoreGauge({
  label,
  score,
  delta,
  className,
}: {
  label: string;
  score: number | null;
  delta: number | null;
  className?: string;
}) {
  const reducedMotion = useReducedMotion();
  const [armed, setArmed] = useState(false);
  useEffect(() => {
    const id = requestAnimationFrame(() => setArmed(true));
    return () => cancelAnimationFrame(id);
  }, []);

  const rounded = score == null ? null : Math.round(score);
  const band = scoreBand(rounded);
  const fraction = rounded == null ? 0 : Math.min(1, Math.max(0, rounded / 100));
  const shown = reducedMotion || armed ? fraction : 0;

  return (
    <div
      data-testid="score-gauge"
      data-band={band ?? 'none'}
      className={cn('bg-card flex flex-col items-center gap-2 rounded-xl border p-4', className)}
    >
      <div
        role="img"
        aria-label={rounded == null ? `${label} sem dados` : `${label} ${rounded} de 100`}
        className="relative size-24 sm:size-28"
      >
        <svg viewBox="0 0 100 100" className="size-full -rotate-90" aria-hidden>
          <circle cx="50" cy="50" r={RADIUS} fill="none" strokeWidth="8" className="stroke-muted" />
          <circle
            cx="50"
            cy="50"
            r={RADIUS}
            fill="none"
            strokeWidth="8"
            strokeLinecap="round"
            strokeDasharray={CIRCUMFERENCE}
            strokeDashoffset={CIRCUMFERENCE * (1 - shown)}
            className={cn(
              band ? BAND_STROKE[band] : 'stroke-muted',
              !reducedMotion && 'transition-[stroke-dashoffset] duration-700 ease-out',
            )}
          />
        </svg>
        <span
          aria-hidden
          className={cn(
            'absolute inset-0 flex items-center justify-center font-mono text-2xl font-semibold tabular-nums sm:text-3xl',
            band ? BAND_TEXT[band] : 'text-muted-foreground',
          )}
        >
          {rounded ?? '—'}
        </span>
      </div>
      <div className="text-center">
        <p className="text-sm font-medium">{label}</p>
        <Delta value={delta} higherIsBetter formatAbs={(v) => formatNumber(v)} />
      </div>
    </div>
  );
}

export function ScoreGaugeSkeleton() {
  return (
    <div className="bg-card flex flex-col items-center gap-2 rounded-xl border p-4">
      <div className="bg-muted size-24 animate-pulse rounded-full sm:size-28" />
      <div className="bg-muted h-4 w-20 animate-pulse rounded" />
    </div>
  );
}
