import { formatSigned } from '@/lib/format';
import { cn } from '@/lib/utils';

/**
 * Change vs the previous period. `higherIsBetter` decides the color: scores improve upward,
 * times and CLS improve downward. "—" when there is nothing to compare.
 */
export function Delta({
  value,
  higherIsBetter,
  formatter = formatSigned,
  className,
}: {
  value: number | null | undefined;
  higherIsBetter: boolean;
  formatter?: (v: number) => string;
  className?: string;
}) {
  if (value == null) {
    return (
      <span
        className={cn('text-muted-foreground font-mono text-xs', className)}
        aria-label="Sem comparação com o período anterior"
      >
        —
      </span>
    );
  }
  const text = formatter(value);
  const neutral = text === '0';
  const improved = higherIsBetter ? value > 0 : value < 0;
  return (
    <span
      data-trend={neutral ? 'flat' : improved ? 'better' : 'worse'}
      aria-label={`${neutral ? 'Sem variação' : improved ? 'Melhora' : 'Piora'} de ${text} vs período anterior`}
      className={cn(
        'inline-flex items-center gap-0.5 font-mono text-xs tabular-nums',
        neutral ? 'text-muted-foreground' : improved ? 'text-score-good' : 'text-score-poor',
        className,
      )}
    >
      {neutral ? null : <span aria-hidden>{value > 0 ? '▲' : '▼'}</span>}
      {text}
    </span>
  );
}
