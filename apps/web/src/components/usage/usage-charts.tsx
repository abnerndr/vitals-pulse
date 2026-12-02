'use client';

import { Bar, BarChart, CartesianGrid, Cell, Pie, PieChart, XAxis, YAxis } from 'recharts';
import type { UsageResponse } from '@vitalspulse/shared';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import {
  type ChartConfig,
  ChartContainer,
  ChartLegend,
  ChartLegendContent,
  ChartTooltip,
  ChartTooltipContent,
} from '@/components/ui/chart';
import { useReducedMotion } from '@/hooks/use-reduced-motion';
import { formatDayMonth, formatNumber } from '@/lib/format';
import { psiDaySeries } from '@/lib/usage';

const axisProps = { tickLine: false, axisLine: false, tickMargin: 8 } as const;
const dateLabel = (label: unknown) => formatDayMonth(String(label));

function ChartEmpty({ text }: { text: string }) {
  return (
    <div
      className="text-muted-foreground flex h-64 items-center justify-center text-center text-sm"
      data-testid="chart-empty"
    >
      {text}
    </div>
  );
}

const PSI_DAY_CONFIG = {
  success: { label: 'Sucesso', color: 'var(--score-good)' },
  otherErrors: { label: 'Erros', color: 'var(--score-poor)' },
  rateLimited: { label: '429 (limite)', color: 'var(--score-average)' },
} satisfies ChartConfig;

export function PsiPerDayChart({ psi, days }: { psi: UsageResponse['psi']; days: number }) {
  const reducedMotion = useReducedMotion();
  const data = psiDaySeries(psi.byDay);
  return (
    <Card>
      <CardHeader>
        <CardTitle>Chamadas PageSpeed por dia</CardTitle>
        <CardDescription>Sucesso, erros e 429 nos últimos {days} dias</CardDescription>
      </CardHeader>
      <CardContent>
        {psi.total === 0 ? (
          <ChartEmpty text="Nenhuma chamada à API do PageSpeed neste período." />
        ) : (
          <ChartContainer
            config={PSI_DAY_CONFIG}
            role="group"
            aria-label={`Gráfico de barras empilhadas: chamadas PageSpeed por dia nos últimos ${days} dias`}
            className="aspect-auto h-64 w-full"
            data-testid="chart-psi-day"
          >
            <BarChart accessibilityLayer data={data} margin={{ left: 0, right: 8, top: 4 }}>
              <CartesianGrid vertical={false} />
              <XAxis dataKey="date" {...axisProps} minTickGap={28} tickFormatter={dateLabel} />
              <YAxis {...axisProps} width={36} allowDecimals={false} tickFormatter={formatNumber} />
              <ChartTooltip
                cursor={false}
                content={<ChartTooltipContent indicator="dot" labelFormatter={dateLabel} />}
              />
              <Bar
                isAnimationActive={!reducedMotion}
                dataKey="success"
                stackId="psi"
                fill="var(--color-success)"
              />
              <Bar
                isAnimationActive={!reducedMotion}
                dataKey="otherErrors"
                stackId="psi"
                fill="var(--color-otherErrors)"
              />
              <Bar
                isAnimationActive={!reducedMotion}
                dataKey="rateLimited"
                stackId="psi"
                fill="var(--color-rateLimited)"
                radius={[3, 3, 0, 0]}
              />
              <ChartLegend content={<ChartLegendContent />} />
            </BarChart>
          </ChartContainer>
        )}
      </CardContent>
    </Card>
  );
}

const TRIGGER_CONFIG = {
  CRON: { label: 'Agendadas (cron)', color: 'var(--chart-2)' },
  MANUAL: { label: 'Manuais', color: 'var(--chart-1)' },
} satisfies ChartConfig;

export function TriggerSplitChart({ psi }: { psi: UsageResponse['psi'] }) {
  const reducedMotion = useReducedMotion();
  const { CRON, MANUAL } = psi.byTrigger;
  const total = CRON + MANUAL;
  const data = [
    { key: 'CRON', label: TRIGGER_CONFIG.CRON.label, value: CRON, fill: 'var(--color-CRON)' },
    {
      key: 'MANUAL',
      label: TRIGGER_CONFIG.MANUAL.label,
      value: MANUAL,
      fill: 'var(--color-MANUAL)',
    },
  ];
  return (
    <Card>
      <CardHeader>
        <CardTitle>Cron x manual</CardTitle>
        <CardDescription>Origem das chamadas ao PageSpeed no período</CardDescription>
      </CardHeader>
      <CardContent>
        {total === 0 ? (
          <ChartEmpty text="Sem chamadas classificadas neste período." />
        ) : (
          <>
            <ChartContainer
              config={TRIGGER_CONFIG}
              role="group"
              aria-label={`Gráfico de rosca: ${formatNumber(CRON)} chamadas agendadas e ${formatNumber(MANUAL)} manuais`}
              className="mx-auto aspect-square h-52"
              data-testid="chart-trigger"
            >
              <PieChart>
                <ChartTooltip content={<ChartTooltipContent hideLabel nameKey="key" />} />
                <Pie
                  isAnimationActive={!reducedMotion}
                  data={data}
                  dataKey="value"
                  nameKey="key"
                  innerRadius={55}
                  strokeWidth={2}
                >
                  {data.map((d) => (
                    <Cell key={d.key} fill={d.fill} />
                  ))}
                </Pie>
              </PieChart>
            </ChartContainer>
            <ul className="mt-2 flex flex-wrap justify-center gap-x-5 gap-y-1 text-sm">
              {data.map((d) => (
                <li
                  key={d.key}
                  className="flex items-center gap-2"
                  data-testid={`trigger-${d.key}`}
                >
                  <span
                    aria-hidden
                    className="size-2.5 rounded-sm"
                    style={{ background: d.fill }}
                  />
                  {d.label}:{' '}
                  <span className="font-mono tabular-nums">
                    {formatNumber(d.value)} ({Math.round((d.value / total) * 100)}%)
                  </span>
                </li>
              ))}
            </ul>
          </>
        )}
      </CardContent>
    </Card>
  );
}

const TOOL_CONFIG = { count: { label: 'Chamadas', color: 'var(--chart-1)' } } satisfies ChartConfig;

export function McpByToolChart({ mcp, days }: { mcp: UsageResponse['mcp']; days: number }) {
  const reducedMotion = useReducedMotion();
  const data = mcp.byTool.map((t) => ({ tool: t.actionName, count: t.count }));
  return (
    <Card>
      <CardHeader>
        <CardTitle>Chamadas MCP por ferramenta</CardTitle>
        <CardDescription>Ferramentas mais usadas nos últimos {days} dias</CardDescription>
      </CardHeader>
      <CardContent>
        {data.length === 0 ? (
          <ChartEmpty text="Nenhuma chamada MCP neste período." />
        ) : (
          <ChartContainer
            config={TOOL_CONFIG}
            role="group"
            aria-label="Gráfico de barras: chamadas MCP por ferramenta"
            className="aspect-auto w-full"
            style={{ height: Math.max(160, data.length * 44 + 32) }}
            data-testid="chart-mcp-tool"
          >
            <BarChart
              accessibilityLayer
              data={data}
              layout="vertical"
              margin={{ left: 0, right: 16, top: 4 }}
            >
              <CartesianGrid horizontal={false} />
              <YAxis
                dataKey="tool"
                type="category"
                {...axisProps}
                width={196}
                tick={{ fontSize: 11 }}
              />
              <XAxis
                type="number"
                {...axisProps}
                allowDecimals={false}
                tickFormatter={formatNumber}
              />
              <ChartTooltip cursor={false} content={<ChartTooltipContent hideLabel />} />
              <Bar
                isAnimationActive={!reducedMotion}
                dataKey="count"
                fill="var(--color-count)"
                radius={[0, 3, 3, 0]}
              />
            </BarChart>
          </ChartContainer>
        )}
      </CardContent>
    </Card>
  );
}
