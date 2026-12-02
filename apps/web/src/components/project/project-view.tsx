'use client';

import { useCallback, useEffect, useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import Link from 'next/link';
import { usePathname, useRouter, useSearchParams } from 'next/navigation';
import { AlertTriangle } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Card, CardContent } from '@/components/ui/card';
import { Skeleton } from '@/components/ui/skeleton';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { isApiError, normalizeError } from '@/lib/api';
import {
  needsNormalization,
  parseProjectParams,
  toSearchParams,
  type ProjectFilters,
  type ProjectTab,
} from '@/lib/project-filters';
import { useRunCompletionWatcher } from '@/lib/queries/items';
import { projectKey, useProject, useProjectItems } from '@/lib/queries/projects';
import { ItemsTab } from './items-tab';
import { OverviewSkeleton, OverviewTab } from './overview-tab';
import { ProjectHeader } from './project-header';

export function ProjectSkeleton() {
  return (
    <div
      className="space-y-6"
      aria-busy="true"
      aria-label="Carregando projeto"
      data-testid="project-skeleton"
    >
      <div className="space-y-2">
        <Skeleton className="h-7 w-56" />
        <Skeleton className="h-4 w-80 max-w-full" />
      </div>
      <Skeleton className="h-9 w-56" />
      <Skeleton className="h-8 w-full max-w-xl" />
      <OverviewSkeleton />
    </div>
  );
}

export function ProjectView({ slug }: { slug: string }) {
  const router = useRouter();
  const pathname = usePathname();
  const searchParams = useSearchParams();
  const { filters, tab } = parseProjectParams((k) => searchParams.get(k));
  const queryClient = useQueryClient();
  const [gone, setGone] = useState(false);
  const project = useProject(slug, !gone);
  const items = useProjectItems(slug, !gone);
  useRunCompletionWatcher(slug, items.data);
  const openNew = searchParams.get('new') === '1';

  // After a delete: stop observing, forget the cached detail/items/metrics (the slug can be
  // reused by a new project) and leave. No refetch can fire because the observers are disabled.
  function handleDeleted() {
    setGone(true);
    queryClient.removeQueries({ queryKey: projectKey(slug) });
    router.replace('/');
  }

  const dirty = needsNormalization(searchParams);
  // An ?item= that is not (or no longer) in the project would make the API answer 400: drop it.
  const staleItem =
    !!filters.itemId && !!items.data && !items.data.some((i) => i.id === filters.itemId);

  function navigate(next: { filters: ProjectFilters; tab: ProjectTab }, mode: 'replace' | 'push') {
    const qs = toSearchParams(next).toString();
    const href = qs ? `${pathname}?${qs}` : pathname;
    if (mode === 'push') router.push(href, { scroll: false });
    else router.replace(href, { scroll: false });
  }

  // ?new=1 (overview empty-state CTA) is consumed by the Items tab: drop it from the URL.
  const clearNew = useCallback(() => {
    const params = new URLSearchParams(window.location.search);
    params.delete('new');
    const qs = params.toString();
    router.replace(qs ? `${pathname}?${qs}` : pathname, { scroll: false });
  }, [router, pathname]);

  useEffect(() => {
    if (!gone && (dirty || staleItem)) {
      const { itemId: _drop, ...rest } = filters;
      void _drop;
      const qs = toSearchParams({ filters: staleItem ? rest : filters, tab }).toString();
      router.replace(qs ? `${pathname}?${qs}` : pathname, { scroll: false });
    }
    // filters/tab derive from searchParams
  }, [gone, dirty, staleItem, searchParams, pathname, router]); // eslint-disable-line react-hooks/exhaustive-deps

  if (gone || project.isPending) return <ProjectSkeleton />;

  if (project.isError) {
    const notFound = isApiError(project.error) && project.error.status === 404;
    return (
      <Card role={notFound ? undefined : 'alert'} className="max-w-xl">
        <CardContent className="flex flex-col items-start gap-3 py-8">
          <AlertTriangle className="text-muted-foreground size-6" aria-hidden />
          <div>
            <h1 className="text-lg font-semibold">
              {notFound ? 'Projeto não encontrado' : 'Não foi possível carregar o projeto'}
            </h1>
            <p className="text-muted-foreground text-sm">
              {notFound
                ? 'Ele pode ter sido excluído ou o endereço está incorreto.'
                : normalizeError(project.error).message}
            </p>
          </div>
          {notFound ? (
            <Button asChild variant="outline" size="sm">
              <Link href="/">Voltar ao dashboard</Link>
            </Button>
          ) : (
            <Button
              variant="outline"
              size="sm"
              onClick={() => project.refetch()}
              disabled={project.isFetching}
            >
              Tentar de novo
            </Button>
          )}
        </CardContent>
      </Card>
    );
  }

  const lastRunAt = items.data
    ? items.data.reduce<string | null>(
        (max, i) => (i.lastRunAt && (!max || i.lastRunAt > max) ? i.lastRunAt : max),
        null,
      )
    : items.isError
      ? null
      : undefined;

  return (
    <div className="space-y-6">
      <ProjectHeader project={project.data} lastRunAt={lastRunAt} onDeleted={handleDeleted} />
      <Tabs
        value={tab}
        onValueChange={(v) => navigate({ filters, tab: v as ProjectTab }, 'push')}
        className="gap-6"
      >
        <TabsList aria-label="Seções do projeto">
          <TabsTrigger value="overview">Visão Geral</TabsTrigger>
          <TabsTrigger value="items">Itens</TabsTrigger>
        </TabsList>
        <TabsContent value="overview">
          <OverviewTab
            project={project.data}
            items={items.data ?? []}
            filters={filters}
            onFiltersChange={(next) => navigate({ filters: next, tab }, 'replace')}
            onGoToItems={() => {
              const qs = toSearchParams({ filters, tab: 'items' });
              qs.set('new', '1');
              router.push(`${pathname}?${qs.toString()}`, { scroll: false });
            }}
          />
        </TabsContent>
        <TabsContent value="items">
          <ItemsTab slug={slug} openNew={openNew && tab === 'items'} onNewHandled={clearNew} />
        </TabsContent>
      </Tabs>
    </div>
  );
}
