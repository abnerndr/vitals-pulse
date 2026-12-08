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

/** Milliseconds as pt-BR: 1800 -> "1,8 s", 320 -> "320 ms", null -> "—". */
export function formatMs(ms: number | null | undefined): string {
  if (ms == null) return '—';
  if (ms >= 1000) {
    return `${new Intl.NumberFormat('pt-BR', { maximumFractionDigits: 1 }).format(ms / 1000)} s`;
  }
  return `${Math.round(ms)} ms`;
}

/** Score range of a run's samples: { min: 58, max: 67 } -> "58–67"; null (one sample, older run) -> "—". */
export function formatScoreRange(range: { min: number; max: number } | null | undefined): string {
  if (!range) return '—';
  return `${Math.round(range.min)}–${Math.round(range.max)}`;
}

/** CLS is unitless: 2 to 3 decimals (0.1 -> "0,10", 0.0453 -> "0,045"). */
export function formatCls(value: number | null | undefined): string {
  if (value == null) return '—';
  return new Intl.NumberFormat('pt-BR', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 3,
  }).format(value);
}

/** Signed difference with one decimal: 1.24 -> "+1,2", -3 -> "-3", 0 -> "0". */
export function formatSigned(value: number, maxFractionDigits = 1): string {
  const abs = new Intl.NumberFormat('pt-BR', { maximumFractionDigits: maxFractionDigits }).format(
    Math.abs(value),
  );
  if (Number(abs.replace(',', '.')) === 0) return '0';
  return `${value > 0 ? '+' : '-'}${abs}`;
}

const MONTHS_PT = [
  'jan',
  'fev',
  'mar',
  'abr',
  'mai',
  'jun',
  'jul',
  'ago',
  'set',
  'out',
  'nov',
  'dez',
] as const;

/** X-axis label of a metrics bucket (YYYY-MM-DD): day "02/12", week "sem 02/12", month "dez/26". */
export function formatBucket(bucket: string, granularity: 'day' | 'week' | 'month'): string {
  const [year, month] = bucket.slice(0, 10).split('-');
  if (granularity === 'month') {
    const name = MONTHS_PT[Number(month) - 1];
    return name && year ? `${name}/${year.slice(2)}` : bucket;
  }
  const dm = formatDayMonth(bucket);
  return granularity === 'week' ? `sem ${dm}` : dm;
}

/** "2026-12-02" -> "02/12/2026" (string based). */
export function formatDate(isoDate: string): string {
  const [year, month, day] = isoDate.slice(0, 10).split('-');
  return year && month && day ? `${day}/${month}/${year}` : isoDate;
}

/** ISO instant as "02/12/2026 14:30" in the Sao Paulo timezone. */
export function formatDateTime(iso: string): string {
  const parts = new Intl.DateTimeFormat('pt-BR', {
    timeZone: 'America/Sao_Paulo',
    day: '2-digit',
    month: '2-digit',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  }).formatToParts(new Date(iso));
  const get = (type: string) => parts.find((p) => p.type === type)?.value ?? '';
  return `${get('day')}/${get('month')}/${get('year')} ${get('hour')}:${get('minute')}`;
}

/** Bytes as pt-BR: 340 -> "340 B", 1536 -> "1,5 KB", 2_400_000 -> "2,3 MB". */
export function formatBytes(bytes: number | null | undefined): string {
  if (bytes == null) return '—';
  const units = ['B', 'KB', 'MB', 'GB'] as const;
  let value = bytes;
  let i = 0;
  while (value >= 1024 && i < units.length - 1) {
    value /= 1024;
    i++;
  }
  const digits = i === 0 ? 0 : 1;
  return `${new Intl.NumberFormat('pt-BR', { maximumFractionDigits: digits }).format(value)} ${units[i]}`;
}

/** "02/12 08:30" style stamp of an instant in an IANA timezone, with weekday: "qua., 02/12 08:30". */
export function formatDateTimeInZone(iso: string, timeZone: string): string {
  try {
    return new Intl.DateTimeFormat('pt-BR', {
      timeZone,
      weekday: 'short',
      day: '2-digit',
      month: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      hour12: false,
    }).format(new Date(iso));
  } catch {
    return formatDateTime(iso);
  }
}

/** Relative pt-BR time: "em 3 horas", "há 5 minutos"; `now` is injectable for tests. */
export function formatRelative(iso: string, now: number = Date.now()): string {
  const diffSec = Math.round((new Date(iso).getTime() - now) / 1000);
  const rtf = new Intl.RelativeTimeFormat('pt-BR', { numeric: 'auto' });
  const abs = Math.abs(diffSec);
  if (abs < 45) return rtf.format(0, 'second');
  if (abs < 45 * 60) return rtf.format(Math.round(diffSec / 60), 'minute');
  if (abs < 22 * 3600) return rtf.format(Math.round(diffSec / 3600), 'hour');
  if (abs < 26 * 86400) return rtf.format(Math.round(diffSec / 86400), 'day');
  return rtf.format(Math.round(diffSec / (30 * 86400)), 'month');
}
