import { cn } from '@/lib/utils';
import { scoreBand } from '@/lib/score';

const BAND_CLASS = {
  good: 'bg-score-good/15 text-score-good',
  average: 'bg-score-average/15 text-score-average',
  poor: 'bg-score-poor/15 text-score-poor',
} as const;

/** Subtle performance badge colored by the Lighthouse score tokens; "—" when there is no score. */
export function ScoreBadge({
  score,
  className,
}: {
  score: number | null | undefined;
  className?: string;
}) {
  const band = scoreBand(score);
  return (
    <span
      data-band={band ?? 'none'}
      role="img"
      aria-label={score == null ? 'Sem pontuação' : `Performance ${Math.round(score)}`}
      className={cn(
        'inline-flex h-5 min-w-7 items-center justify-center rounded-md px-1.5 font-mono text-xs font-medium tabular-nums',
        band ? BAND_CLASS[band] : 'bg-muted text-muted-foreground',
        className,
      )}
    >
      {score == null ? '—' : Math.round(score)}
    </span>
  );
}
