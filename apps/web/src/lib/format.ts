const NUMBER = new Intl.NumberFormat('pt-BR');

/** Integer/decimal with pt-BR grouping: 25000 -> "25.000". */
export function formatNumber(value: number): string {
  return NUMBER.format(value);
}

/** Ratio (0-1) as pt-BR percent: 0.125 -> "12,5%". */
export function formatPercent(ratio: number, maxFractionDigits = 1): string {
  return new Intl.NumberFormat('pt-BR', {
    style: 'percent',
    maximumFractionDigits: maxFractionDigits,
  }).format(ratio);
}

/** part/total clamped to 0-1; 0 when total is not positive. */
export function ratioOf(part: number, total: number): number {
  if (!(total > 0)) return 0;
  return Math.min(1, Math.max(0, part / total));
}

/** "2026-12-02" -> "02/12" (string based: no timezone shifts). */
export function formatDayMonth(isoDate: string): string {
  const [, month, day] = isoDate.slice(0, 10).split('-');
  return month && day ? `${day}/${month}` : isoDate;
}
