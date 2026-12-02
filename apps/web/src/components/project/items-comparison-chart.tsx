'use client';

import { Bar, BarChart, Cell, LabelList, XAxis, YAxis } from 'recharts';
import type { MetricsByItem } from '@vitalspulse/shared';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { type ChartConfig, ChartContainer, ChartTooltip } from '@/components/ui/chart';
import { useReducedMotion } from '@/hooks/use-reduced-motion';
import { formatCls, formatMs, formatNumber } from '@/lib/format';
import { scoreBand } from '@/lib/score';
import { EmptyChart } from './evolution-chart';

const CONFIG = {
  performance: { label: 'Performance', color: 'var(--chart-1)' },
} satisfies ChartConfig;

const BAND_FILL = {
  good: 'var(--score-good)',
  average: 'var(--score-average)',
  poor: 'var(--score-poor)',
} as const;

type Row = MetricsByItem & { name: string };

function ItemTooltip({ active, payload }: { active?: boolean; payload?: { payload: Row }[] }) {
  const row = active ? payload?.[0]?.payload : undefined;
  if (!row) return null;
  return (
    <div className="bg-background grid min-w-40 gap-1 rounded-lg border px-2.5 py-1.5 text-xs shadow-xl">
      <p className="font-medium">{row.label}</p>
      <p className="text-muted-foreground max-w-56 truncate">{row.url}</p>
      <dl className="grid grid-cols-[auto_auto] gap-x-4 gap-y-0.5 font-mono tabular-nums">
        <dt className="text-muted-foreground font-sans">Performance</dt>
        <dd className="text-right">
          {row.performance == null ? '—' : Math.round(row.performance)}
        </dd>
        <dt className="text-muted-foreground font-sans">LCP</dt>
        <dd className="text-right">{formatMs(row.lcpMs)}</dd>
        <dt className="text-muted-foreground font-sans">CLS</dt>
        <dd className="text-right">{formatCls(row.cls)}</dd>
        <dt className="text-muted-foreground font-sans">INP</dt>
        <dd className="text-right">{formatMs(row.inpMs)}</dd>
        <dt className="text-muted-foreground font-sans">Coletas</dt>
        <dd className="text-right">{formatNumber(row.runsCount)}</dd>
      </dl>
    </div>
  );
}

const truncate = (s: string, n = 18) => (s.length > n ? `${s.slice(0, n - 1)}…` : s);

export function ItemsComparisonChart({ byItem }: { byItem: MetricsByItem[] }) {
  const reducedMotion = useReducedMotion();
  const rows: Row[] = byItem
    .filter((i) => i.performance != null)
    .sort((a, b) => (b.performance ?? 0) - (a.performance ?? 0))
    .map((i) => ({ ...i, name: i.label }));

  return (
    <Card>
      <CardHeader>
        <CardTitle>Comparativo entre URLs</CardTitle>
        <CardDescription>
          Performance média por URL no período (passe o mouse para LCP e CLS)
        </CardDescription>
      </CardHeader>
      <CardContent>
        {rows.length === 0 ? (
          <EmptyChart text="Sem coletas no período selecionado." />
        ) : (
          <ChartContainer
            config={CONFIG}
            role="group"
            aria-label="Gráfico de barras horizontais: performance média por URL"
            className="aspect-auto w-full"
            style={{ height: Math.max(160, rows.length * 44 + 40) }}
          >
            <BarChart
              accessibilityLayer
              data={rows}
              layout="vertical"
              margin={{ left: 0, right: 32, top: 4, bottom: 4 }}
            >
              <XAxis type="number" domain={[0, 100]} hide />
              <YAxis
                type="category"
                dataKey="name"
                tickLine={false}
                axisLine={false}
                width={110}
                tickFormatter={(v: string) => truncate(v)}
              />
              <ChartTooltip cursor={false} content={<ItemTooltip />} />
              <Bar dataKey="performance" radius={4} barSize={22} isAnimationActive={!reducedMotion}>
                {rows.map((r) => {
                  const band = scoreBand(r.performance == null ? null : Math.round(r.performance));
                  return <Cell key={r.itemId} fill={band ? BAND_FILL[band] : 'var(--muted)'} />;
                })}
                <LabelList
                  dataKey="performance"
                  position="right"
                  className="fill-foreground font-mono"
                  formatter={(v: unknown) => (typeof v === 'number' ? String(Math.round(v)) : '')}
                />
              </Bar>
            </BarChart>
          </ChartContainer>
        )}
      </CardContent>
    </Card>
  );
}
