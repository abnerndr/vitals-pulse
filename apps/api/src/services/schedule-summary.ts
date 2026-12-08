import cron from 'node-cron';

const DAY_NAMES = ['Dom', 'Seg', 'Ter', 'Qua', 'Qui', 'Sex', 'Sáb'];
const INT = /^\d+$/;
const pad = (n: string | number) => String(n).padStart(2, '0');

/** Expands "1,3,5" / "1-5" / "0-6" (no steps) to day numbers 0-6, or null when not that simple. */
function parseDow(field: string): Set<number> | null {
  const days = new Set<number>();
  for (const atom of field.split(',')) {
    const [a, b, ...rest] = atom.split('-');
    if (rest.length > 0 || a === undefined || !INT.test(a) || (b !== undefined && !INT.test(b))) {
      return null;
    }
    const from = Number(a);
    const to = b === undefined ? from : Number(b);
    if (from > 7 || to > 7 || to < from) return null;
    for (let d = from; d <= to; d++) days.add(d % 7);
  }
  return days;
}

function formatDow(days: Set<number>): string {
  if (days.size === 7) return 'Diariamente';
  const ordered = [1, 2, 3, 4, 5, 6, 0].filter((d) => days.has(d)); // Mon..Sun
  if (ordered.join() === '1,2,3,4,5') return 'Seg a Sex';
  return ordered.map((d) => DAY_NAMES[d]).join(', ');
}

/**
 * Human-readable pt-BR summary of a 5-field cron expression. Fixed-time schedules get the
 * timezone appended (when given); interval schedules ("A cada 6 horas") do not.
 * Unsupported shapes fall back to "Personalizado: <expr>".
 */
export function summarizeCron(expression: string, timezone?: string): string {
  const expr = expression.trim().replace(/\s+/g, ' ');
  const custom = `Personalizado: ${expr}`;
  const parts = expr.split(' ');
  if (parts.length !== 5) return custom;
  const [min, hour, dom, month, dow] = parts as [string, string, string, string, string];
  const tz = timezone ? ` (${timezone})` : '';

  if (month !== '*') return custom;

  // Intervals
  if (hour === '*' && dom === '*' && dow === '*') {
    if (min === '*') return 'A cada minuto';
    const m = min.match(/^\*\/(\d+)$/);
    if (m) return Number(m[1]) === 1 ? 'A cada minuto' : `A cada ${m[1]} minutos`;
    if (INT.test(min)) return Number(min) === 0 ? 'A cada hora' : `A cada hora, no minuto ${min}`;
    return custom;
  }
  if (INT.test(min) && dom === '*' && dow === '*') {
    const h = hour.match(/^\*\/(\d+)$/);
    if (h) {
      const every = Number(h[1]) === 1 ? 'A cada hora' : `A cada ${h[1]} horas`;
      return Number(min) === 0 ? every : `${every}, no minuto ${min}`;
    }
  }

  // Fixed time of day
  if (!INT.test(min) || !INT.test(hour)) return custom;
  const time = `${pad(hour)}:${pad(min)}`;

  if (dom === '*' && dow === '*') return `Diariamente às ${time}${tz}`;
  if (dom === '*') {
    const days = parseDow(dow);
    if (!days) return custom;
    const label = formatDow(days);
    return label === 'Diariamente' ? `Diariamente às ${time}${tz}` : `${label} às ${time}${tz}`;
  }
  if (dow === '*') {
    const doms = dom.split(',');
    if (!doms.every((d) => INT.test(d))) return custom;
    if (doms.length === 1) return `Mensal, dia ${doms[0]} às ${time}${tz}`;
    const head = doms.slice(0, -1).join(', ');
    return `Mensal, dias ${head} e ${doms[doms.length - 1]} às ${time}${tz}`;
  }
  return custom;
}

/** Upcoming run instants (node-cron computes them; the task is never started). */
export function nextRuns(expression: string, timezone: string, count: number): Date[] {
  const task = cron.createTask(expression, () => undefined, { timezone });
  try {
    return task.getNextRuns(count);
  } finally {
    void Promise.resolve(task.destroy()).catch(() => undefined);
  }
}

/**
 * Every tick of the schedule in [from, to] (from rounded up to the minute), checked minute by minute
 * with node-cron's own matcher so recovered ticks agree with the live clock (DST included).
 */
export function ticksBetween(expression: string, timezone: string, from: Date, to: Date): Date[] {
  const start = Math.ceil(from.getTime() / 60_000) * 60_000;
  const end = to.getTime();
  if (start > end) return [];
  const task = cron.createTask(expression, () => undefined, { timezone });
  try {
    const ticks: Date[] = [];
    for (let t = start; t <= end; t += 60_000) {
      const d = new Date(t);
      if (task.match(d)) ticks.push(d);
    }
    return ticks;
  } finally {
    void Promise.resolve(task.destroy()).catch(() => undefined);
  }
}

/** True when node-cron accepts the expression (stricter/complementary to the shared syntax check). */
export function isSchedulable(expression: string): boolean {
  return cron.validate(expression);
}

/** Minimum allowed gap between two consecutive runs of a schedule. */
export const MIN_CRON_INTERVAL_MINUTES = 15;

/**
 * True when the next ~5 consecutive runs are all at least MIN_CRON_INTERVAL_MINUTES apart
 * (authoritative server-side check; sparse schedules with fewer runs ahead trivially pass).
 */
export function meetsMinInterval(expression: string, timezone: string): boolean {
  const runs = nextRuns(expression, timezone, 6);
  for (let i = 1; i < runs.length; i++) {
    const gapMs = runs[i]!.getTime() - runs[i - 1]!.getTime();
    if (gapMs < MIN_CRON_INTERVAL_MINUTES * 60_000) return false;
  }
  return true;
}
