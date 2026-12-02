import { cn } from '@/lib/utils';

/** Rounders matching how each metric is displayed, so "zero" means "shows as zero". */
export const roundScore = (v: number) => Math.round(v * 10) / 10;
export const roundMs = (v: number) => Math.round(v);
export const roundCls = (v: number) => Math.round(v * 1000) / 1000;

/**
 * Change vs the previous period: arrow + absolute value (the arrow carries the sign).
 * `higherIsBetter` decides the color: scores improve upward, times and CLS downward.
 * Neutrality is decided on the rounded number; "—" when there is nothing to compare.
 */
export function Delta({
  value,
  higherIsBetter,
  round = roundScore,
  formatAbs,
  className,
}: {
  value: number | null | undefined;
  higherIsBetter: boolean;
  round?: (v: number) => number;
  formatAbs: (abs: number) => string;
  className?: string;
}) {
  if (value == null) {
    return (
      <span className={cn('text-muted-foreground font-mono text-xs', className)}>
        <span aria-hidden>—</span>
        <span className="sr-only">Sem comparação com o período anterior</span>
      </span>
    );
  }
  const rounded = round(value);
  if (rounded === 0) {
    return (
      <span
        data-trend="flat"
        className={cn('text-muted-foreground text-xs whitespace-nowrap', className)}
      >
        sem variação
      </span>
    );
  }
  const improved = higherIsBetter ? rounded > 0 : rounded < 0;
  const abs = formatAbs(Math.abs(rounded));
  return (
    <span
      data-trend={improved ? 'better' : 'worse'}
      className={cn(
        'inline-flex items-center gap-0.5 whitespace-nowrap font-mono text-xs tabular-nums',
        improved ? 'text-score-good' : 'text-score-poor',
        className,
      )}
    >
      <span aria-hidden>
        {rounded > 0 ? '▲' : '▼'}
        {abs}
      </span>
      <span className="sr-only">
        {improved ? 'Melhora' : 'Piora'} de {abs} em relação ao período anterior
      </span>
    </span>
  );
}
