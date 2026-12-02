'use client';

import { useId, useState } from 'react';
import { Clock, Loader2, Plus, X } from 'lucide-react';
import { RadioGroup } from 'radix-ui';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import {
  buildCron,
  CRON_PRESETS,
  formatTime,
  INTERVAL_HOURS,
  parseCron,
  parseTime,
  switchMode,
  TIMEZONE_OPTIONS,
  WEEKDAYS,
  type BuilderMode,
  type BuilderState,
  type IntervalHours,
  type WeekDay,
} from '@/lib/cron-builder';
import { formatDateTimeInZone } from '@/lib/format';
import { previewErrorMessage, useCronPreview, useDebouncedValue } from '@/lib/queries/items';
import { cn } from '@/lib/utils';

const MODES: { value: BuilderMode; label: string }[] = [
  { value: 'daily', label: 'Diário' },
  { value: 'weekly', label: 'Semanal' },
  { value: 'monthly', label: 'Mensal' },
  { value: 'interval', label: 'Intervalo em horas' },
  { value: 'advanced', label: 'Avançado' },
];

interface CronBuilderProps {
  /** Expression used to initialise the builder (remount with a new `key` to reset it). */
  initialExpression: string;
  timezone: string;
  /** Receives the built expression, or '' while the builder state is not buildable. */
  onChange: (expression: string) => void;
  onTimezoneChange: (timezone: string) => void;
  invalid?: boolean;
}

export function CronBuilder({
  initialExpression,
  timezone,
  onChange,
  onTimezoneChange,
  invalid,
}: CronBuilderProps) {
  const uid = useId();
  const [state, setState] = useState<BuilderState>(() => parseCron(initialExpression));
  // Last state of every mode the user visited: returning to a mode restores its values.
  const [memory, setMemory] = useState<Partial<Record<BuilderMode, BuilderState>>>({});
  const built = buildCron(state);
  // In advanced mode the typed text is previewed even when the local syntax check fails,
  // so the backend validation message reaches the user.
  const expression =
    state.mode === 'advanced' ? state.expression.trim() : built.ok ? built.expression : '';

  function update(next: BuilderState) {
    setState(next);
    const result = buildCron(next);
    // Advanced text is handed over as typed: the backend (preview) has the final word on validity.
    onChange(
      next.mode === 'advanced' ? next.expression.trim() : result.ok ? result.expression : '',
    );
  }

  const debouncedExpression = useDebouncedValue(expression, 400);
  const preview = useCronPreview(debouncedExpression, timezone);
  const settled = debouncedExpression === expression;

  return (
    <div className="space-y-4" data-testid="cron-builder">
      <div className="flex flex-wrap items-center gap-1.5" aria-label="Atalhos de agendamento">
        <span className="text-muted-foreground text-xs">Atalhos:</span>
        {CRON_PRESETS.map((p) => (
          <Button
            key={p.label}
            type="button"
            variant="outline"
            size="sm"
            className="h-7 px-2 text-xs"
            onClick={() => update(p.state)}
          >
            {p.label}
          </Button>
        ))}
      </div>

      <RadioGroup.Root
        aria-label="Frequência"
        value={state.mode}
        onValueChange={(v) => {
          const mode = v as BuilderMode;
          setMemory({ ...memory, [state.mode]: state });
          update(memory[mode] ?? switchMode(state, mode));
        }}
        className="flex flex-wrap gap-1.5"
      >
        {MODES.map((m) => (
          <RadioGroup.Item
            key={m.value}
            value={m.value}
            className={cn(
              'focus-visible:ring-ring/50 bg-background hover:bg-accent rounded-md border px-3 py-1.5 text-sm font-medium transition-colors outline-none focus-visible:ring-[3px]',
              'data-[state=checked]:bg-primary data-[state=checked]:text-primary-foreground data-[state=checked]:hover:bg-primary data-[state=checked]:border-transparent',
            )}
          >
            {m.label}
          </RadioGroup.Item>
        ))}
      </RadioGroup.Root>

      {state.mode === 'weekly' ? (
        <div className="space-y-2">
          <Label id={`${uid}-days`}>Dias da semana</Label>
          <div role="group" aria-labelledby={`${uid}-days`} className="flex flex-wrap gap-1.5">
            {WEEKDAYS.map((d) => {
              const on = state.days.includes(d.value);
              return (
                <button
                  key={d.value}
                  type="button"
                  aria-pressed={on}
                  aria-label={d.long}
                  onClick={() =>
                    update({
                      ...state,
                      days: on
                        ? state.days.filter((x) => x !== d.value)
                        : ([...state.days, d.value] as WeekDay[]),
                    })
                  }
                  className={cn(
                    'focus-visible:ring-ring/50 h-9 min-w-11 rounded-md border px-2 text-sm font-medium transition-colors outline-none focus-visible:ring-[3px]',
                    on
                      ? 'bg-primary text-primary-foreground border-transparent'
                      : 'bg-background hover:bg-accent',
                  )}
                >
                  {d.short}
                </button>
              );
            })}
          </div>
        </div>
      ) : null}

      {state.mode === 'daily' || state.mode === 'weekly' ? (
        <TimesEditor times={state.times} onChange={(times) => update({ ...state, times })} />
      ) : null}

      {state.mode === 'monthly' ? (
        <div className="flex flex-wrap items-end gap-3">
          <div className="space-y-1.5">
            <Label htmlFor={`${uid}-day`}>Dia do mês</Label>
            <Select
              value={String(state.day)}
              onValueChange={(v) => update({ ...state, day: Number(v) })}
            >
              <SelectTrigger id={`${uid}-day`} className="w-24">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {Array.from({ length: 28 }, (_, i) => i + 1).map((d) => (
                  <SelectItem key={d} value={String(d)}>
                    {d}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
          <div className="space-y-1.5">
            <Label htmlFor={`${uid}-time`}>Horário</Label>
            <Input
              id={`${uid}-time`}
              type="time"
              value={state.time}
              onChange={(e) => update({ ...state, time: e.target.value })}
              className="w-32"
            />
          </div>
          <p className="text-muted-foreground w-full text-xs">
            Dias 29 a 31 não existem em todos os meses: use o modo Avançado se precisar deles.
          </p>
        </div>
      ) : null}

      {state.mode === 'interval' ? (
        <div className="flex flex-wrap items-end gap-3">
          <div className="space-y-1.5">
            <Label htmlFor={`${uid}-every`}>Repetir a cada</Label>
            <Select
              value={String(state.every)}
              onValueChange={(v) => update({ ...state, every: Number(v) as IntervalHours })}
            >
              <SelectTrigger id={`${uid}-every`} className="w-32">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {INTERVAL_HOURS.map((h) => (
                  <SelectItem key={h} value={String(h)}>
                    {h === 1 ? '1 hora' : `${h} horas`}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
          <div className="space-y-1.5">
            <Label htmlFor={`${uid}-minute`}>No minuto</Label>
            <Input
              id={`${uid}-minute`}
              type="number"
              inputMode="numeric"
              min={0}
              max={59}
              value={Number.isNaN(state.minute) ? '' : state.minute}
              onChange={(e) => update({ ...state, minute: e.target.valueAsNumber })}
              className="w-24"
            />
          </div>
        </div>
      ) : null}

      {state.mode === 'advanced' ? (
        <div className="space-y-1.5">
          <Label htmlFor={`${uid}-expr`}>Expressão cron</Label>
          <Input
            id={`${uid}-expr`}
            value={state.expression}
            onChange={(e) => update({ mode: 'advanced', expression: e.target.value })}
            placeholder="30 8 * * 1,3,5"
            autoComplete="off"
            spellCheck={false}
            aria-invalid={invalid || undefined}
            aria-describedby={`${uid}-expr-help`}
            className="font-mono"
          />
          <p id={`${uid}-expr-help`} className="text-muted-foreground text-xs">
            5 campos: minuto hora dia-do-mês mês dia-da-semana (0 = domingo). A validação final é
            feita pelo servidor.
          </p>
        </div>
      ) : null}

      <div className="space-y-1.5">
        <Label htmlFor={`${uid}-tz`}>Fuso horário</Label>
        <Select value={timezone} onValueChange={onTimezoneChange}>
          <SelectTrigger id={`${uid}-tz`} className="w-full sm:w-80">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            {TIMEZONE_OPTIONS.some((t) => t.value === timezone) ? null : (
              <SelectItem value={timezone}>{timezone}</SelectItem>
            )}
            {TIMEZONE_OPTIONS.map((t) => (
              <SelectItem key={t.value} value={t.value}>
                {t.label}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      </div>

      <div
        className="bg-muted/50 space-y-2 rounded-lg border p-3"
        aria-live="polite"
        data-testid="cron-preview"
      >
        <div className="flex items-center gap-1.5 text-sm font-medium">
          <Clock className="size-4" aria-hidden />
          Prévia do agendamento
          {preview.isFetching || !settled ? (
            <Loader2
              className="text-muted-foreground size-3.5 animate-spin"
              aria-label="Carregando"
            />
          ) : null}
        </div>
        {!built.ok && (state.mode !== 'advanced' || expression === '') ? (
          <p className="text-destructive text-sm" data-testid="cron-local-error">
            {built.ok ? '' : built.reason}
          </p>
        ) : preview.isError && settled ? (
          <p className="text-destructive text-sm" role="alert" data-testid="cron-backend-error">
            {previewErrorMessage(preview.error)}
          </p>
        ) : preview.data && settled ? (
          <div className="space-y-1.5 text-sm">
            <p data-testid="cron-summary">{preview.data.summary}</p>
            <p className="text-muted-foreground font-mono text-xs" data-testid="cron-expression">
              {expression}
            </p>
            <div>
              <p className="text-muted-foreground text-xs">Próximas execuções</p>
              <ul className="mt-0.5 space-y-0.5 text-sm" data-testid="cron-next-runs">
                {preview.data.nextRuns.map((r) => (
                  <li key={r} className="tabular-nums">
                    {formatDateTimeInZone(r, timezone)}
                  </li>
                ))}
              </ul>
            </div>
          </div>
        ) : (
          <p className="text-muted-foreground text-sm">Calculando…</p>
        )}
      </div>
    </div>
  );
}

/** Suggests the next time slot: 6 hours after the last one, same minute. */
function nextTime(last: string | undefined): string {
  const t = parseTime(last ?? '08:00') ?? { hour: 8, minute: 0 };
  return formatTime((t.hour + 6) % 24, t.minute);
}

function TimesEditor({
  times,
  onChange,
}: {
  times: string[];
  onChange: (times: string[]) => void;
}) {
  const uid = useId();
  return (
    <div className="space-y-2">
      <Label htmlFor={`${uid}-0`}>{times.length > 1 ? 'Horários' : 'Horário'}</Label>
      <div className="flex flex-wrap items-center gap-2">
        {times.map((t, i) => (
          <div key={i} className="flex items-center gap-1">
            <Input
              id={`${uid}-${i}`}
              type="time"
              aria-label={`Horário ${i + 1}`}
              value={t}
              onChange={(e) => onChange(times.map((x, j) => (j === i ? e.target.value : x)))}
              className="w-32"
            />
            {times.length > 1 ? (
              <Button
                type="button"
                variant="ghost"
                size="icon"
                className="size-8"
                aria-label={`Remover horário ${i + 1}`}
                onClick={() => onChange(times.filter((_, j) => j !== i))}
              >
                <X />
              </Button>
            ) : null}
          </div>
        ))}
        {times.length < 6 ? (
          <Button
            type="button"
            variant="outline"
            size="sm"
            onClick={() => onChange([...times, nextTime(times[times.length - 1])])}
          >
            <Plus /> Horário
          </Button>
        ) : null}
      </div>
      {times.length > 1 ? (
        <p className="text-muted-foreground text-xs">
          Todos os horários compartilham o mesmo minuto (ex.: 08:30 e 18:30).
        </p>
      ) : null}
    </div>
  );
}
