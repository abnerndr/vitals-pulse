import { isValidCron } from '@vitalspulse/shared';

/**
 * Pure helpers behind the visual cron builder: builder state <-> 5-field cron expression.
 * Limitation (documented in the UI): several times of the same schedule must share one minute,
 * because a single cron expression cannot combine different minutes with different hours.
 */

export type BuilderMode = 'daily' | 'weekly' | 'monthly' | 'interval' | 'advanced';

/** Cron day-of-week numbers: 0 = Sunday ... 6 = Saturday. */
export type WeekDay = 0 | 1 | 2 | 3 | 4 | 5 | 6;

export const INTERVAL_HOURS = [1, 2, 3, 4, 6, 8, 12] as const;
export type IntervalHours = (typeof INTERVAL_HOURS)[number];

/** Display order Seg..Dom. */
export const WEEKDAYS: { value: WeekDay; short: string; long: string }[] = [
  { value: 1, short: 'Seg', long: 'Segunda-feira' },
  { value: 2, short: 'Ter', long: 'Terça-feira' },
  { value: 3, short: 'Qua', long: 'Quarta-feira' },
  { value: 4, short: 'Qui', long: 'Quinta-feira' },
  { value: 5, short: 'Sex', long: 'Sexta-feira' },
  { value: 6, short: 'Sáb', long: 'Sábado' },
  { value: 0, short: 'Dom', long: 'Domingo' },
];

export type BuilderState =
  | { mode: 'daily'; times: string[] }
  | { mode: 'weekly'; days: WeekDay[]; times: string[] }
  | { mode: 'monthly'; day: number; time: string }
  | { mode: 'interval'; every: IntervalHours; minute: number }
  | { mode: 'advanced'; expression: string };

export type BuildResult = { ok: true; expression: string } | { ok: false; reason: string };

const TIME_RE = /^([01]\d|2[0-3]):([0-5]\d)$/;

export function pad2(n: number): string {
  return String(n).padStart(2, '0');
}

export function parseTime(time: string): { hour: number; minute: number } | null {
  const m = TIME_RE.exec(time.trim());
  return m ? { hour: Number(m[1]), minute: Number(m[2]) } : null;
}

export function formatTime(hour: number, minute: number): string {
  return `${pad2(hour)}:${pad2(minute)}`;
}

/** Hours (sorted, unique) + the shared minute of a list of "HH:mm" times. */
function resolveTimes(
  times: string[],
): { ok: true; hours: number[]; minute: number } | BuildResult {
  if (times.length === 0) return { ok: false, reason: 'Informe ao menos um horário.' };
  const parsed = times.map(parseTime);
  if (parsed.some((p) => p === null)) return { ok: false, reason: 'Horário inválido.' };
  const ok = parsed as { hour: number; minute: number }[];
  const minute = ok[0]!.minute;
  if (ok.some((p) => p.minute !== minute)) {
    return { ok: false, reason: 'Todos os horários devem ter o mesmo minuto.' };
  }
  const hours = [...new Set(ok.map((p) => p.hour))].sort((a, b) => a - b);
  return { ok: true, hours, minute };
}

export function buildCron(state: BuilderState): BuildResult {
  let expression: string;
  switch (state.mode) {
    case 'daily':
    case 'weekly': {
      const t = resolveTimes(state.times);
      if (!('hours' in t)) return t;
      let dow = '*';
      if (state.mode === 'weekly') {
        const days = [...new Set(state.days)].sort((a, b) => a - b);
        if (days.length === 0) return { ok: false, reason: 'Selecione ao menos um dia da semana.' };
        if (days.length < 7) dow = days.join(',');
      }
      expression = `${t.minute} ${t.hours.join(',')} * * ${dow}`;
      break;
    }
    case 'monthly': {
      const t = parseTime(state.time);
      if (!t) return { ok: false, reason: 'Horário inválido.' };
      if (!Number.isInteger(state.day) || state.day < 1 || state.day > 28) {
        return { ok: false, reason: 'Escolha um dia do mês entre 1 e 28.' };
      }
      expression = `${t.minute} ${t.hour} ${state.day} * *`;
      break;
    }
    case 'interval': {
      if (!INTERVAL_HOURS.includes(state.every)) {
        return { ok: false, reason: 'Intervalo não suportado.' };
      }
      if (!Number.isInteger(state.minute) || state.minute < 0 || state.minute > 59) {
        return { ok: false, reason: 'Minuto deve estar entre 0 e 59.' };
      }
      expression = `${state.minute} ${state.every === 1 ? '*' : `*/${state.every}`} * * *`;
      break;
    }
    case 'advanced': {
      expression = state.expression.trim().replace(/\s+/g, ' ');
      if (!expression) return { ok: false, reason: 'Informe a expressão cron.' };
      if (!isValidCron(expression)) {
        return {
          ok: false,
          reason: 'Expressão cron inválida (esperado: min hora dia mês dia-da-semana).',
        };
      }
      return { ok: true, expression };
    }
  }
  return isValidCron(expression)
    ? { ok: true, expression }
    : { ok: false, reason: 'Agendamento inválido.' };
}

const INT = /^\d+$/;

/** "8,18" / "8-10" / "8" -> sorted unique ints within [min, max]; null when not a plain list. */
function parseList(field: string, min: number, max: number): number[] | null {
  const out = new Set<number>();
  for (const atom of field.split(',')) {
    const [a, b, ...rest] = atom.split('-');
    if (rest.length > 0 || a === undefined || !INT.test(a)) return null;
    const from = Number(a);
    const to = b === undefined ? from : INT.test(b) ? Number(b) : NaN;
    if (!(from >= min && to <= max && from <= to)) return null;
    for (let i = from; i <= to; i++) out.add(i);
  }
  return [...out].sort((x, y) => x - y);
}

/**
 * Reads an expression back into the builder. Anything the builder cannot represent
 * (steps other than the interval presets, month restrictions, day 29-31, ...) becomes `advanced`.
 */
export function parseCron(expression: string): BuilderState {
  const raw = expression.trim().replace(/\s+/g, ' ');
  const advanced: BuilderState = { mode: 'advanced', expression: raw };
  const parts = raw.split(' ');
  if (parts.length !== 5 || !isValidCron(raw)) return advanced;
  const [min, hour, dom, month, dow] = parts as [string, string, string, string, string];
  if (month !== '*' || !INT.test(min)) return advanced;
  const minute = Number(min);

  if (dom === '*' && dow === '*') {
    if (hour === '*') return { mode: 'interval', every: 1, minute };
    const step = /^\*\/(\d+)$/.exec(hour);
    if (step) {
      const every = Number(step[1]);
      return (INTERVAL_HOURS as readonly number[]).includes(every) && every !== 1
        ? { mode: 'interval', every: every as IntervalHours, minute }
        : advanced;
    }
  }

  const hours = parseList(hour, 0, 23);
  if (!hours) return advanced;
  const times = hours.map((h) => formatTime(h, minute));

  if (dom === '*') {
    if (dow === '*') return { mode: 'daily', times };
    const list = parseList(dow, 0, 7);
    if (!list) return advanced;
    const days = [...new Set(list.map((d) => (d === 7 ? 0 : d)))].sort((a, b) => a - b);
    return days.length === 7
      ? { mode: 'daily', times }
      : { mode: 'weekly', days: days as WeekDay[], times };
  }

  if (dow === '*' && INT.test(dom) && hours.length === 1) {
    const day = Number(dom);
    if (day >= 1 && day <= 28) return { mode: 'monthly', day, time: times[0]! };
  }
  return advanced;
}

/** Initial state when the user switches mode: keeps time(s) and minute where they make sense. */
export function switchMode(state: BuilderState, mode: BuilderMode): BuilderState {
  if (state.mode === mode) return state;
  const times =
    state.mode === 'daily' || state.mode === 'weekly'
      ? state.times
      : state.mode === 'monthly'
        ? [state.time]
        : ['08:00'];
  const first = times[0] ?? '08:00';
  switch (mode) {
    case 'daily':
      return { mode, times };
    case 'weekly':
      return { mode, days: state.mode === 'weekly' ? state.days : [1, 2, 3, 4, 5], times };
    case 'monthly':
      return { mode, day: state.mode === 'monthly' ? state.day : 1, time: first };
    case 'interval':
      return {
        mode,
        every: 6,
        minute: state.mode === 'interval' ? state.minute : (parseTime(first)?.minute ?? 0),
      };
    case 'advanced': {
      const built = buildCron(state);
      return { mode, expression: built.ok ? built.expression : '' };
    }
  }
}

export const DEFAULT_BUILDER_STATE: BuilderState = {
  mode: 'weekly',
  days: [1, 2, 3, 4, 5],
  times: ['08:00'],
};

export const CRON_PRESETS: { label: string; state: BuilderState }[] = [
  { label: 'Todo dia às 08:00', state: { mode: 'daily', times: ['08:00'] } },
  {
    label: 'Dias úteis às 08:00',
    state: { mode: 'weekly', days: [1, 2, 3, 4, 5], times: ['08:00'] },
  },
  { label: 'A cada 6 horas', state: { mode: 'interval', every: 6, minute: 0 } },
  { label: 'Segundas às 09:00', state: { mode: 'weekly', days: [1], times: ['09:00'] } },
];

export const TIMEZONE_OPTIONS = [
  { value: 'America/Sao_Paulo', label: 'Brasília (America/Sao_Paulo)' },
  { value: 'America/Manaus', label: 'Manaus (America/Manaus)' },
  { value: 'America/Cuiaba', label: 'Cuiabá (America/Cuiaba)' },
  { value: 'America/Fortaleza', label: 'Fortaleza (America/Fortaleza)' },
  { value: 'America/Rio_Branco', label: 'Rio Branco (America/Rio_Branco)' },
  { value: 'America/Noronha', label: 'Fernando de Noronha (America/Noronha)' },
  { value: 'UTC', label: 'UTC' },
] as const;
