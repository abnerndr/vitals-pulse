'use client';

import { useState } from 'react';
import { format } from 'date-fns';
import type { DateRange } from 'react-day-picker';
import { CalendarDays } from 'lucide-react';
import type { ItemWithRuns, MetricsStrategy } from '@vitalspulse/shared';
import { Button } from '@/components/ui/button';
import { Calendar } from '@/components/ui/calendar';
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import { formatDate } from '@/lib/format';
import { PERIOD_OPTIONS, STRATEGY_OPTIONS, type ProjectFilters } from '@/lib/project-filters';
import { cn } from '@/lib/utils';

const ALL_ITEMS = '__all__';
const toIso = (d: Date) => format(d, 'yyyy-MM-dd');
const fromIso = (s: string) => {
  const [y, m, d] = s.split('-').map(Number);
  return new Date(y!, m! - 1, d!);
};

function CustomRange({
  filters,
  onApply,
}: {
  filters: ProjectFilters;
  onApply: (start: string, end: string) => void;
}) {
  const [open, setOpen] = useState(false);
  const [range, setRange] = useState<DateRange | undefined>();
  const active = filters.period === 'custom' && filters.startDate && filters.endDate;

  function handleOpenChange(next: boolean) {
    if (next) {
      setRange(
        active ? { from: fromIso(filters.startDate!), to: fromIso(filters.endDate!) } : undefined,
      );
    }
    setOpen(next);
  }

  return (
    <Popover open={open} onOpenChange={handleOpenChange}>
      <PopoverTrigger asChild>
        <Button
          type="button"
          variant={active ? 'secondary' : 'outline'}
          size="sm"
          aria-pressed={!!active}
          data-testid="custom-range-trigger"
        >
          <CalendarDays aria-hidden />
          {active
            ? `${formatDate(filters.startDate!)} – ${formatDate(filters.endDate!)}`
            : 'Personalizado'}
        </Button>
      </PopoverTrigger>
      <PopoverContent align="start" className="w-auto max-w-[calc(100vw-1rem)] p-0">
        <Calendar
          mode="range"
          selected={range}
          onSelect={setRange}
          disabled={{ after: new Date() }}
          defaultMonth={range?.from}
          numberOfMonths={1}
        />
        <div className="flex items-center justify-between gap-2 border-t p-3">
          <p className="text-muted-foreground font-mono text-xs">
            {range?.from ? formatDate(toIso(range.from)) : '—'} –{' '}
            {range?.to ? formatDate(toIso(range.to)) : '—'}
          </p>
          <Button
            type="button"
            size="sm"
            disabled={!range?.from || !range?.to}
            onClick={() => {
              if (!range?.from || !range?.to) return;
              onApply(toIso(range.from), toIso(range.to));
              setOpen(false);
            }}
          >
            Aplicar
          </Button>
        </div>
      </PopoverContent>
    </Popover>
  );
}

export function FilterBar({
  filters,
  items,
  onChange,
  busy,
}: {
  filters: ProjectFilters;
  items: ItemWithRuns[];
  onChange: (next: ProjectFilters) => void;
  busy?: boolean;
}) {
  function patch(partial: Partial<ProjectFilters>) {
    const next = { ...filters, ...partial };
    if (next.period !== 'custom') {
      delete next.startDate;
      delete next.endDate;
    }
    if (next.itemId === undefined) delete next.itemId;
    onChange(next);
  }

  return (
    <div
      role="search"
      aria-label="Filtros do dashboard"
      aria-busy={busy}
      className="flex flex-wrap items-center gap-2"
    >
      <div
        role="group"
        aria-label="Período"
        className="bg-muted inline-flex flex-wrap rounded-lg p-0.5"
      >
        {PERIOD_OPTIONS.map((o) => (
          <button
            key={o.value}
            type="button"
            aria-pressed={filters.period === o.value}
            onClick={() => patch({ period: o.value })}
            className={cn(
              'focus-visible:ring-ring/50 rounded-md px-3 py-1 text-xs font-medium outline-none transition-colors focus-visible:ring-[3px]',
              filters.period === o.value
                ? 'bg-background text-foreground shadow-sm'
                : 'text-muted-foreground hover:text-foreground',
            )}
          >
            {o.label}
          </button>
        ))}
      </div>
      <CustomRange
        filters={filters}
        onApply={(startDate, endDate) => patch({ period: 'custom', startDate, endDate })}
      />
      <Select
        value={filters.strategy}
        onValueChange={(v) => patch({ strategy: v as MetricsStrategy })}
      >
        <SelectTrigger size="sm" aria-label="Estratégia" className="w-32">
          <SelectValue />
        </SelectTrigger>
        <SelectContent>
          {STRATEGY_OPTIONS.map((o) => (
            <SelectItem key={o.value} value={o.value}>
              {o.label}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
      <Select
        value={filters.itemId ?? ALL_ITEMS}
        onValueChange={(v) => {
          const { itemId: _drop, ...rest } = filters;
          void _drop;
          onChange(v === ALL_ITEMS ? rest : { ...rest, itemId: v });
        }}
      >
        <SelectTrigger size="sm" aria-label="URL" className="w-full min-w-0 sm:w-56">
          <SelectValue />
        </SelectTrigger>
        <SelectContent>
          <SelectItem value={ALL_ITEMS}>Todas as URLs</SelectItem>
          {items.map((i) => (
            <SelectItem key={i.id} value={i.id}>
              {i.label}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
    </div>
  );
}
