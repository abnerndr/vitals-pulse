'use client';

import { Area, AreaChart, Bar, BarChart, CartesianGrid, XAxis, YAxis } from 'recharts';
import type { GlobalDashboard } from '@vitalspulse/shared';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import {
  type ChartConfig,
  ChartContainer,
  ChartLegend,
  ChartLegendContent,
  ChartTooltip,
  ChartTooltipContent,
} from '@/components/ui/chart';
import { Skeleton } from '@/components/ui/skeleton';
import { useReducedMotion } from '@/hooks/use-reduced-motion';
import { formatDayMonth, formatNumber } from '@/lib/format';
import { cn } from '@/lib/utils';

const RUNS_CONFIG = {
  runs: { label: 'Execuções', color: 'var(--chart-2)' },
  errors: { label: 'Erros', color: 'var(--score-poor)' },
} satisfies ChartConfig;

const MCP_CONFIG = {
  mcpCalls: { label: 'Chamadas MCP', color: 'var(--chart-1)' },
} satisfies ChartConfig;

type Series = GlobalDashboard['series'];

const axisProps = { tickLine: false, axisLine: false, tickMargin: 8 } as const;
const dateLabel = (label: unknown) => formatDayMonth(String(label));

export function RunsChart({ series, days }: { series: Series; days: number }) {
  const reducedMotion = useReducedMotion();
  return (
    <Card>
      <CardHeader>
        <CardTitle>Execuções recentes</CardTitle>
        <CardDescription>Coletas e erros por dia nos últimos {days} dias</CardDescription>
      </CardHeader>
      <CardContent>
        <ChartContainer
          config={RUNS_CONFIG}
          role="group"
          aria-label={`Gráfico de área: execuções e erros por dia nos últimos ${days} dias`}
          className="aspect-auto h-64 w-full"
        >
          <AreaChart accessibilityLayer data={series} margin={{ left: 0, right: 8, top: 4 }}>
            <defs>
              <linearGradient id="fill-runs" x1="0" y1="0" x2="0" y2="1">
                <stop offset="5%" stopColor="var(--color-runs)" stopOpacity={0.5} />
                <stop offset="95%" stopColor="var(--color-runs)" stopOpacity={0.05} />
              </linearGradient>
              <linearGradient id="fill-errors" x1="0" y1="0" x2="0" y2="1">
                <stop offset="5%" stopColor="var(--color-errors)" stopOpacity={0.5} />
                <stop offset="95%" stopColor="var(--color-errors)" stopOpacity={0.05} />
              </linearGradient>
            </defs>
            <CartesianGrid vertical={false} />
            <XAxis dataKey="date" {...axisProps} minTickGap={28} tickFormatter={dateLabel} />
            <YAxis {...axisProps} width={32} allowDecimals={false} tickFormatter={formatNumber} />
            <ChartTooltip
              cursor={false}
              content={<ChartTooltipContent indicator="dot" labelFormatter={dateLabel} />}
            />
            <Area
              isAnimationActive={!reducedMotion}
              dataKey="runs"
              type="monotone"
              stroke="var(--color-runs)"
              strokeWidth={2}
              fill="url(#fill-runs)"
            />
            <Area
              isAnimationActive={!reducedMotion}
              dataKey="errors"
              type="monotone"
              stroke="var(--color-errors)"
              strokeWidth={2}
              fill="url(#fill-errors)"
            />
            <ChartLegend content={<ChartLegendContent />} />
          </AreaChart>
        </ChartContainer>
      </CardContent>
    </Card>
  );
}

export function McpChart({ series, days }: { series: Series; days: number }) {
  const reducedMotion = useReducedMotion();
  return (
    <Card>
      <CardHeader>
        <CardTitle>Chamadas MCP</CardTitle>
        <CardDescription>Por dia nos últimos {days} dias</CardDescription>
      </CardHeader>
      <CardContent>
        <ChartContainer
          config={MCP_CONFIG}
          role="group"
          aria-label={`Gráfico de barras: chamadas MCP por dia nos últimos ${days} dias`}
          className="aspect-auto h-64 w-full"
        >
          <BarChart accessibilityLayer data={series} margin={{ left: 0, right: 8, top: 4 }}>
            <CartesianGrid vertical={false} />
            <XAxis dataKey="date" {...axisProps} minTickGap={28} tickFormatter={dateLabel} />
            <YAxis {...axisProps} width={32} allowDecimals={false} tickFormatter={formatNumber} />
            <ChartTooltip
              cursor={false}
              content={<ChartTooltipContent labelFormatter={dateLabel} />}
            />
            <Bar
              isAnimationActive={!reducedMotion}
              dataKey="mcpCalls"
              fill="var(--color-mcpCalls)"
              radius={[3, 3, 0, 0]}
            />
          </BarChart>
        </ChartContainer>
      </CardContent>
    </Card>
  );
}

export function ChartCardSkeleton({ className }: { className?: string }) {
  return (
    <Card className={cn(className)}>
      <CardHeader>
        <Skeleton className="h-5 w-40" />
        <Skeleton className="h-4 w-56" />
      </CardHeader>
      <CardContent>
        <Skeleton className="h-64 w-full" />
      </CardContent>
    </Card>
  );
}
