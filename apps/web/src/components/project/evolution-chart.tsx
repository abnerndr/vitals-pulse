'use client';

import { useState } from 'react';
import { CartesianGrid, Line, LineChart, XAxis, YAxis } from 'recharts';
import type { MetricsGranularity, MetricsSeriesPoint } from '@vitalspulse/shared';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import {
  type ChartConfig,
  ChartContainer,
  ChartTooltip,
  ChartTooltipContent,
} from '@/components/ui/chart';
import { useReducedMotion } from '@/hooks/use-reduced-motion';
import { formatBucket } from '@/lib/format';
import { cn } from '@/lib/utils';

type ScoreKey = 'performance' | 'accessibility' | 'bestPractices' | 'seo';

const CONFIG = {
  performance: { label: 'Performance', color: 'var(--chart-1)' },
  accessibility: { label: 'Accessibility', color: 'var(--chart-2)' },
  bestPractices: { label: 'Best Practices', color: 'var(--series-best-practices)' },
  seo: { label: 'SEO', color: 'var(--series-seo)' },
} satisfies ChartConfig;
const KEYS = Object.keys(CONFIG) as ScoreKey[];

const axisProps = { tickLine: false, axisLine: false, tickMargin: 8 } as const;

export function EvolutionChart({
  series,
  granularity,
}: {
  series: MetricsSeriesPoint[];
  granularity: MetricsGranularity;
}) {
  const reducedMotion = useReducedMotion();
  const [active, setActive] = useState<ScoreKey[]>(['performance']);

  function toggle(key: ScoreKey) {
    setActive((cur) =>
      cur.includes(key) ? (cur.length > 1 ? cur.filter((k) => k !== key) : cur) : [...cur, key],
    );
  }

  const tick = (v: unknown) => formatBucket(String(v), granularity);
  const label = (v: unknown) =>
    granularity === 'week'
      ? `Semana de ${formatBucket(String(v), 'day')}`
      : formatBucket(String(v), granularity);

  return (
    <Card>
      <CardHeader>
        <CardTitle>Evolução das pontuações</CardTitle>
        <CardDescription>
          Média por {granularity === 'day' ? 'dia' : granularity === 'week' ? 'semana' : 'mês'} (0 a
          100)
        </CardDescription>
        <div role="group" aria-label="Séries exibidas" className="flex flex-wrap gap-2 pt-1">
          {KEYS.map((key) => {
            const on = active.includes(key);
            return (
              <button
                key={key}
                type="button"
                aria-pressed={on}
                onClick={() => toggle(key)}
                className={cn(
                  'focus-visible:ring-ring/50 inline-flex items-center gap-1.5 rounded-md border px-2.5 py-1 text-xs font-medium outline-none transition-colors focus-visible:ring-[3px]',
                  on
                    ? 'bg-accent text-accent-foreground'
                    : 'text-muted-foreground hover:text-foreground',
                )}
              >
                <span
                  aria-hidden
                  className="size-2 rounded-full"
                  style={{ background: CONFIG[key].color, opacity: on ? 1 : 0.35 }}
                />
                {CONFIG[key].label}
              </button>
            );
          })}
        </div>
      </CardHeader>
      <CardContent>
        {series.length === 0 ? (
          <EmptyChart text="Sem coletas no período selecionado." />
        ) : (
          <ChartContainer
            config={CONFIG}
            role="group"
            aria-label="Gráfico de linhas: evolução das pontuações Lighthouse no período"
            className="aspect-auto h-64 w-full"
          >
            <LineChart accessibilityLayer data={series} margin={{ left: 0, right: 12, top: 8 }}>
              <CartesianGrid vertical={false} />
              <XAxis dataKey="bucket" {...axisProps} minTickGap={28} tickFormatter={tick} />
              <YAxis
                {...axisProps}
                width={40}
                domain={[0, 100]}
                ticks={[0, 50, 90, 100]}
                interval={0}
              />
              <ChartTooltip
                cursor={false}
                content={<ChartTooltipContent indicator="dot" labelFormatter={label} />}
              />
              {KEYS.filter((k) => active.includes(k)).map((key) => (
                <Line
                  key={key}
                  isAnimationActive={!reducedMotion}
                  dataKey={key}
                  type="monotone"
                  stroke={`var(--color-${key})`}
                  strokeWidth={2}
                  dot={series.length <= 31}
                  connectNulls
                />
              ))}
            </LineChart>
          </ChartContainer>
        )}
      </CardContent>
    </Card>
  );
}

export function EmptyChart({ text }: { text: string }) {
  return (
    <div className="text-muted-foreground flex h-64 items-center justify-center rounded-lg border border-dashed text-center text-sm">
      {text}
    </div>
  );
}
