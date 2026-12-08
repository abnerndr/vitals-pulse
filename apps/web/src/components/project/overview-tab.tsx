'use client';

import { AlertTriangle, Link2 } from 'lucide-react';
import type { ItemWithRuns, ProjectDetail } from '@vitalspulse/shared';
import { Button } from '@/components/ui/button';
import { Card, CardContent } from '@/components/ui/card';
import { normalizeError } from '@/lib/api';
import { useProjectMetrics } from '@/lib/queries/projects';
import { gaugesCaption, type ProjectFilters } from '@/lib/project-filters';
import { cn } from '@/lib/utils';
import { CwvCardsSkeleton, FieldCards, LabCards } from './cwv-cards';
import { EvolutionChart } from './evolution-chart';
import { FilterBar } from './filter-bar';
import { ItemsComparisonChart } from './items-comparison-chart';
import { GAUGES, ScoreGauge, ScoreGaugeSkeleton } from './score-gauge';

export function EmptyProject({ onGoToItems }: { onGoToItems: () => void }) {
  return (
    <Card data-testid="project-empty">
      <CardContent className="flex flex-col items-center gap-3 py-14 text-center">
        <Link2 className="text-muted-foreground size-8" aria-hidden />
        <div className="space-y-1">
          <h2 className="text-lg font-semibold">Nenhuma URL monitorada ainda</h2>
          <p className="text-muted-foreground max-w-md text-sm">
            Cadastre a primeira URL para começar a coletar pontuações Lighthouse e Core Web Vitals
            deste projeto.
          </p>
        </div>
        <Button onClick={onGoToItems}>Cadastrar primeira URL</Button>
      </CardContent>
    </Card>
  );
}

export function OverviewSkeleton() {
  return (
    <div className="space-y-6" aria-busy="true" aria-label="Carregando métricas">
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        {Array.from({ length: 4 }, (_, i) => (
          <ScoreGaugeSkeleton key={i} />
        ))}
      </div>
      <CwvCardsSkeleton />
      <div className="bg-muted h-80 animate-pulse rounded-xl" />
    </div>
  );
}

export function OverviewTab({
  project,
  items,
  filters,
  onFiltersChange,
  onGoToItems,
}: {
  project: ProjectDetail;
  items: ItemWithRuns[];
  filters: ProjectFilters;
  onFiltersChange: (next: ProjectFilters) => void;
  onGoToItems: () => void;
}) {
  const empty = project.itemsCount === 0;
  const { data, error, refetch, isFetching, isPlaceholderData } = useProjectMetrics(
    project.slug,
    filters,
    // An ?item= is only sent once it is known to belong to the project (else the API says 400).
    !empty && (!filters.itemId || items.some((i) => i.id === filters.itemId)),
  );

  if (empty) return <EmptyProject onGoToItems={onGoToItems} />;

  const noRuns = data ? data.runsCount === 0 : false;

  return (
    <div className="space-y-6">
      <FilterBar filters={filters} items={items} onChange={onFiltersChange} busy={isFetching} />
      {!data && error ? (
        <Card role="alert">
          <CardContent className="flex flex-col items-center gap-3 py-10 text-center">
            <AlertTriangle className="text-destructive size-8" aria-hidden />
            <h2 className="text-lg font-semibold">Não foi possível carregar as métricas</h2>
            <p className="text-muted-foreground max-w-md text-sm">
              {normalizeError(error).message}
            </p>
            <Button variant="outline" size="sm" onClick={() => refetch()} disabled={isFetching}>
              {isFetching ? 'Tentando…' : 'Tentar de novo'}
            </Button>
          </CardContent>
        </Card>
      ) : !data ? (
        <OverviewSkeleton />
      ) : (
        <div
          className={cn('space-y-6', isPlaceholderData && 'opacity-60 transition-opacity')}
          data-testid="overview-content"
          data-runs={data.runsCount}
        >
          {noRuns ? (
            <p
              role="status"
              className="text-muted-foreground bg-muted/50 rounded-lg border border-dashed px-4 py-3 text-sm"
            >
              Nenhuma coleta com sucesso neste período e filtro. Ajuste os filtros ou aguarde a
              próxima execução agendada.
            </p>
          ) : (
            <p className="text-muted-foreground text-xs" data-testid="gauges-caption">
              {gaugesCaption(data.runsCount, filters.strategy, filters.period)}; variação comparada
              ao período anterior ({data.previous.runsCount}{' '}
              {data.previous.runsCount === 1 ? 'coleta' : 'coletas'}).
            </p>
          )}
          <section
            aria-label="Pontuações Lighthouse"
            className="grid grid-cols-2 gap-3 lg:grid-cols-4"
          >
            {GAUGES.map((g) => (
              <ScoreGauge
                key={g.key}
                label={g.label}
                score={data.current[g.key]}
                delta={data.delta[g.key]}
              />
            ))}
          </section>
          <LabCards
            current={data.current}
            delta={data.delta}
            strategy={filters.strategy === 'desktop' ? 'DESKTOP' : 'MOBILE'}
          />
          <FieldCards current={data.field.current} delta={data.field.delta} />
          <div className="grid gap-4 xl:grid-cols-2">
            <div className="min-w-0">
              <EvolutionChart series={data.series} granularity={data.granularity} />
            </div>
            <div className="min-w-0">
              <ItemsComparisonChart byItem={data.byItem} />
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
