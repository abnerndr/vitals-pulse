'use client';

import { useEffect } from 'react';
import { usePathname, useRouter, useSearchParams } from 'next/navigation';
import { Activity, CheckCircle2, Gauge, Gavel, XCircle } from 'lucide-react';
import type { UsageResponse } from '@vitalspulse/shared';
import { ErrorStateCard } from '@/components/error-state-card';
import { Kpi, usageTone } from '@/components/dashboard/kpi-cards';
import { PeriodSelector } from '@/components/dashboard/dashboard-view';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Skeleton } from '@/components/ui/skeleton';
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@/components/ui/table';
import { formatNumber, formatPercent, ratioOf } from '@/lib/format';
import { parseDashboardPeriod } from '@/lib/queries/dashboard';
import { useUsage } from '@/lib/queries/usage';
import { successRatio } from '@/lib/usage';
import { cn } from '@/lib/utils';
import { McpByToolChart, PsiPerDayChart, TriggerSplitChart } from './usage-charts';

function Header({ action }: { action?: React.ReactNode }) {
  return (
    <div className="flex flex-wrap items-start justify-between gap-3">
      <div className="space-y-1">
        <h1 className="text-xl font-semibold tracking-tight">Uso &amp; Cotas</h1>
        <p className="text-muted-foreground text-sm">
          Consumo da API do Google PageSpeed e das ferramentas MCP.
        </p>
      </div>
      {action}
    </div>
  );
}

const kpiGrid = 'grid gap-4 sm:grid-cols-2 lg:grid-cols-3';

export function UsageSkeleton() {
  return (
    <div
      className="space-y-6"
      aria-busy="true"
      aria-label="Carregando uso"
      data-testid="usage-skeleton"
    >
      <div className="space-y-2">
        <Skeleton className="h-7 w-40" />
        <Skeleton className="h-4 w-72 max-w-full" />
      </div>
      <div className={kpiGrid}>
        {Array.from({ length: 6 }, (_, i) => (
          <Card key={i} className="gap-3 py-5">
            <CardContent className="space-y-3 px-5">
              <Skeleton className="h-4 w-24" />
              <Skeleton className="h-8 w-20" />
              <Skeleton className="h-3 w-32" />
            </CardContent>
          </Card>
        ))}
      </div>
      <div className="grid gap-4 lg:grid-cols-3">
        <Card className="lg:col-span-2">
          <CardContent>
            <Skeleton className="h-64 w-full" />
          </CardContent>
        </Card>
        <Card>
          <CardContent>
            <Skeleton className="h-64 w-full" />
          </CardContent>
        </Card>
      </div>
    </div>
  );
}

const TODAY_NOTE = 'Dia em America/Sao_Paulo; a cota do Google zera à meia-noite do Pacífico.';

function Kpis({ data }: { data: UsageResponse }) {
  const { psi, mcp, today, dailyLimit } = data;
  const rate = successRatio(psi);
  const todayRatio = ratioOf(today, dailyLimit);
  return (
    <div className={kpiGrid} data-testid="usage-kpis">
      <Kpi icon={Gauge} label="Chamadas PageSpeed" caption="No período selecionado">
        {formatNumber(psi.total)}
      </Kpi>
      <Kpi
        icon={CheckCircle2}
        label="Taxa de sucesso"
        caption={`${formatNumber(psi.success)} de ${formatNumber(psi.total)} chamadas`}
      >
        {rate === null ? '—' : formatPercent(rate)}
      </Kpi>
      <Kpi
        icon={XCircle}
        label="Erros"
        caption={
          psi.errors > 0
            ? `Inclui ${formatNumber(psi.rateLimited)} com 429`
            : 'Nenhuma chamada com erro'
        }
      >
        {formatNumber(psi.errors)}
      </Kpi>
      <Kpi icon={Gavel} label="Limite excedido (429)" caption="Respostas de rate limit do Google">
        {formatNumber(psi.rateLimited)}
      </Kpi>
      <Kpi
        icon={Gauge}
        label="Hoje vs limite diário"
        caption={
          <span title={TODAY_NOTE} data-testid="usage-today-note">
            {`${formatPercent(todayRatio)} da cota de ${formatNumber(dailyLimit)}/dia`}
            <span className="block">
              Dia em America/Sao_Paulo; a cota do Google zera à meia-noite do Pacífico
            </span>
          </span>
        }
      >
        {formatNumber(today)}
        <span className="text-muted-foreground text-base font-normal">
          {' '}
          / {formatNumber(dailyLimit)}
        </span>
        <div
          role="progressbar"
          aria-label="Uso da cota diária do Google PSI"
          aria-valuemin={0}
          aria-valuemax={100}
          aria-valuenow={Math.round(todayRatio * 100)}
          className="bg-muted mt-2 h-1.5 w-full overflow-hidden rounded-full"
        >
          <div
            className={cn('h-full rounded-full transition-[width]', usageTone(todayRatio))}
            style={{ width: `${Math.max(todayRatio * 100, todayRatio > 0 ? 2 : 0)}%` }}
          />
        </div>
      </Kpi>
      <Kpi icon={Activity} label="Chamadas MCP" caption="No período selecionado">
        {formatNumber(mcp.total)}
      </Kpi>
    </div>
  );
}

function ByProjectTable({ rows }: { rows: UsageResponse['mcp']['byProject'] }) {
  return (
    <Card className="min-w-0">
      <CardHeader>
        <CardTitle>Chamadas MCP por projeto</CardTitle>
        <CardDescription>Projetos que mais consultaram o MCP</CardDescription>
      </CardHeader>
      <CardContent className="min-w-0">
        {rows.length === 0 ? (
          <p
            className="text-muted-foreground py-6 text-center text-sm"
            data-testid="by-project-empty"
          >
            Nenhuma chamada MCP por projeto neste período.
          </p>
        ) : (
          <Table data-testid="by-project-table">
            <TableHeader>
              <TableRow>
                <TableHead>Projeto</TableHead>
                <TableHead className="text-right">Chamadas</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {rows.map((r) => (
                <TableRow key={r.projectSlug}>
                  <TableCell className="font-mono text-xs">{r.projectSlug}</TableCell>
                  <TableCell className="text-right font-mono tabular-nums">
                    {formatNumber(r.count)}
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        )}
      </CardContent>
    </Card>
  );
}

function ByTokenTable({ rows }: { rows: UsageResponse['mcp']['byToken'] }) {
  return (
    <Card className="min-w-0">
      <CardHeader>
        <CardTitle>Chamadas MCP por token</CardTitle>
        <CardDescription>Apenas o prefixo mascarado é exibido</CardDescription>
      </CardHeader>
      <CardContent className="min-w-0">
        {rows.length === 0 ? (
          <p
            className="text-muted-foreground py-6 text-center text-sm"
            data-testid="by-token-empty"
          >
            Nenhuma chamada MCP por token neste período.
          </p>
        ) : (
          <Table data-testid="by-token-table">
            <TableHeader>
              <TableRow>
                <TableHead>Token</TableHead>
                <TableHead>Prefixo</TableHead>
                <TableHead className="text-right">Chamadas</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {rows.map((r) => (
                <TableRow key={r.tokenId}>
                  <TableCell className="font-medium whitespace-nowrap">{r.tokenName}</TableCell>
                  <TableCell className="font-mono text-xs">{r.tokenPrefix}</TableCell>
                  <TableCell className="text-right font-mono tabular-nums">
                    {formatNumber(r.count)}
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        )}
      </CardContent>
    </Card>
  );
}

/** ADMIN only: the caller wraps it in <AdminOnly>, so the request is never made for a MEMBER. */
export function UsageView() {
  const router = useRouter();
  const pathname = usePathname();
  const searchParams = useSearchParams();
  const days = parseDashboardPeriod(searchParams.get('days'));
  const { data, isError, error, refetch, isFetching } = useUsage(days);

  // Normalize garbage ?days= to the default period in the URL.
  const rawDays = searchParams.get('days');
  const invalidDays = rawDays !== null && String(days) !== rawDays;
  useEffect(() => {
    if (invalidDays) {
      const params = new URLSearchParams(searchParams.toString());
      params.set('days', String(days));
      router.replace(`${pathname}?${params.toString()}`, { scroll: false });
    }
  }, [invalidDays, days, searchParams, pathname, router]);

  function setDays(next: number) {
    const params = new URLSearchParams(searchParams.toString());
    params.set('days', String(next));
    router.replace(`${pathname}?${params.toString()}`, { scroll: false });
  }

  if (!data && !isError) return <UsageSkeleton />;

  if (!data) {
    return (
      <div className="space-y-6">
        <Header />
        <ErrorStateCard
          title="Não foi possível carregar o consumo"
          error={error}
          onRetry={() => refetch()}
          isFetching={isFetching}
        />
      </div>
    );
  }

  // keepPreviousData: describe the period of the data on screen, not the one just selected.
  const shownDays = data.psi.byDay.length;

  return (
    <div className="space-y-6">
      <Header action={<PeriodSelector days={days} onChange={setDays} label="Período" />} />
      <div className={cn('space-y-6', isFetching && 'opacity-70 transition-opacity')}>
        <Kpis data={data} />
        <div className="grid gap-4 lg:grid-cols-3">
          <div className="min-w-0 lg:col-span-2">
            <PsiPerDayChart psi={data.psi} days={shownDays} />
          </div>
          <div className="min-w-0">
            <TriggerSplitChart psi={data.psi} />
          </div>
        </div>
        <McpByToolChart mcp={data.mcp} days={shownDays} />
        <div className="grid gap-4 lg:grid-cols-2">
          <ByProjectTable rows={data.mcp.byProject} />
          <ByTokenTable rows={data.mcp.byToken} />
        </div>
      </div>
    </div>
  );
}
