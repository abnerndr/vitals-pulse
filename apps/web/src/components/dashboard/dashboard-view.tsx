'use client';

import { useEffect } from 'react';
import { usePathname, useRouter, useSearchParams } from 'next/navigation';
import { AlertTriangle, Plus } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Card, CardContent } from '@/components/ui/card';
import { Skeleton } from '@/components/ui/skeleton';
import { normalizeError } from '@/lib/api';
import { useMe } from '@/lib/queries/auth';
import {
  DASHBOARD_PERIODS,
  parseDashboardPeriod,
  useGlobalDashboard,
} from '@/lib/queries/dashboard';
import { useCreateProjectDialog } from '@/providers/create-project-provider';
import { cn } from '@/lib/utils';
import { KpiCards, KpiCardsSkeleton } from './kpi-cards';
import { EmptyProjects, ProjectsGrid, ProjectsGridSkeleton } from './projects-grid';
import { QuickActions } from './quick-actions';
import { ChartCardSkeleton, McpChart, RunsChart } from './runs-chart';

function PageHeader({ action }: { action?: React.ReactNode }) {
  return (
    <div className="flex flex-wrap items-start justify-between gap-3">
      <div className="space-y-1">
        <h1 className="text-xl font-semibold tracking-tight">Dashboard</h1>
        <p className="text-muted-foreground text-sm">
          Visão geral dos seus projetos, coletas e consumo de APIs.
        </p>
      </div>
      {action}
    </div>
  );
}

export function PeriodSelector({
  days,
  onChange,
}: {
  days: number;
  onChange: (days: number) => void;
}) {
  return (
    <div
      role="group"
      aria-label="Período dos gráficos"
      className="bg-muted inline-flex rounded-lg p-0.5"
    >
      {DASHBOARD_PERIODS.map((d) => (
        <button
          key={d}
          type="button"
          aria-pressed={d === days}
          onClick={() => onChange(d)}
          className={cn(
            'focus-visible:ring-ring/50 rounded-md px-3 py-1 text-xs font-medium outline-none transition-colors focus-visible:ring-[3px]',
            d === days
              ? 'bg-background text-foreground shadow-sm'
              : 'text-muted-foreground hover:text-foreground',
          )}
        >
          {d} dias
        </button>
      ))}
    </div>
  );
}

/** Loading layout, shared by the Suspense fallback (page.tsx) and the pending query state. */
export function DashboardSkeleton({ kpiCount = 4 }: { kpiCount?: number }) {
  return (
    <div
      className="space-y-6"
      aria-busy="true"
      aria-label="Carregando dashboard"
      data-testid="dashboard-skeleton"
    >
      <div className="space-y-2">
        <Skeleton className="h-7 w-40" />
        <Skeleton className="h-4 w-72 max-w-full" />
      </div>
      <KpiCardsSkeleton count={kpiCount} />
      <div className="grid gap-4 lg:grid-cols-3">
        <ChartCardSkeleton className="lg:col-span-2" />
        <ChartCardSkeleton />
      </div>
      <ProjectsGridSkeleton />
    </div>
  );
}

export function DashboardView() {
  const router = useRouter();
  const pathname = usePathname();
  const searchParams = useSearchParams();
  const days = parseDashboardPeriod(searchParams.get('days'));
  const { openCreateProject } = useCreateProjectDialog();
  const { data: me, isPending: mePending } = useMe();
  const isAdmin = me?.role === 'ADMIN';
  const { data, isError, error, refetch, isFetching } = useGlobalDashboard(days);

  // Normalize garbage ?days= (e.g. "abc", "7x") to the default period in the URL.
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

  // Wait for the role too (only while pending; a failed /me counts as non-admin), so the KPI grid does not flip from 4 to 5 columns.
  if ((!data && !isError) || (data && mePending))
    return <DashboardSkeleton kpiCount={isAdmin ? 5 : 4} />;

  if (!data) {
    return (
      <div className="space-y-6">
        <PageHeader />
        <Card role="alert">
          <CardContent className="flex flex-col items-center gap-3 py-10 text-center">
            <AlertTriangle className="text-destructive size-8" aria-hidden />
            <h2 className="text-lg font-semibold">Não foi possível carregar o dashboard</h2>
            <p className="text-muted-foreground max-w-md text-sm">
              {normalizeError(error).message}
            </p>
            <Button variant="outline" size="sm" onClick={() => refetch()} disabled={isFetching}>
              {isFetching ? 'Tentando…' : 'Tentar de novo'}
            </Button>
          </CardContent>
        </Card>
      </div>
    );
  }

  const empty = data.projectsCount === 0;

  return (
    <div className="space-y-6">
      <PageHeader
        action={
          <Button onClick={openCreateProject}>
            <Plus aria-hidden /> Criar Projeto
          </Button>
        }
      />
      <KpiCards data={data} isAdmin={isAdmin} />
      {empty ? (
        <EmptyProjects onCreate={openCreateProject} />
      ) : (
        <>
          <div className="flex items-center justify-between gap-3">
            <h2 className="text-base font-semibold tracking-tight">Atividade</h2>
            <PeriodSelector days={days} onChange={setDays} />
          </div>
          <div
            className={cn(
              'grid gap-4 lg:grid-cols-3',
              isFetching && 'opacity-70 transition-opacity',
            )}
          >
            <div className="min-w-0 lg:col-span-2">
              <RunsChart series={data.series} days={days} />
            </div>
            <div className="min-w-0">
              <McpChart series={data.series} days={days} />
            </div>
          </div>
          <ProjectsGrid projects={data.projects} />
        </>
      )}
      <QuickActions isAdmin={isAdmin} />
    </div>
  );
}
