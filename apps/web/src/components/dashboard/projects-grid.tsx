import Link from 'next/link';
import { ChevronRight } from 'lucide-react';
import type { GlobalDashboard } from '@vitalspulse/shared';
import { Button } from '@/components/ui/button';
import { ScoreBadge } from '@/components/score-badge';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Skeleton } from '@/components/ui/skeleton';
import { formatNumber } from '@/lib/format';

export function ProjectsGrid({ projects }: { projects: GlobalDashboard['projects'] }) {
  return (
    <section aria-labelledby="projects-heading" className="space-y-3">
      <h2 id="projects-heading" className="text-base font-semibold tracking-tight">
        Projetos
      </h2>
      <ul className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3" data-testid="projects-grid">
        {projects.map((p) => (
          <li key={p.slug}>
            <Link
              href={`/projects/${encodeURIComponent(p.slug)}`}
              className="bg-card hover:bg-accent focus-visible:ring-ring/50 group flex items-center gap-3 rounded-xl border p-4 shadow-sm outline-none transition-colors focus-visible:ring-[3px]"
            >
              <div className="min-w-0 flex-1">
                <p className="truncate font-medium">{p.name}</p>
                <p className="text-muted-foreground text-xs">
                  <span className="font-mono tabular-nums">{formatNumber(p.itemsCount)}</span>{' '}
                  {p.itemsCount === 1 ? 'URL' : 'URLs'}
                </p>
              </div>
              <ScoreBadge score={p.lastPerformanceAvg} />
              <ChevronRight
                className="text-muted-foreground size-4 shrink-0 transition-transform group-hover:translate-x-0.5"
                aria-hidden
              />
            </Link>
          </li>
        ))}
      </ul>
    </section>
  );
}

export function ProjectsGridSkeleton() {
  return (
    <div className="space-y-3">
      <Skeleton className="h-5 w-24" />
      <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
        {Array.from({ length: 3 }, (_, i) => (
          <Card key={i} className="gap-0 py-0">
            <CardContent className="flex items-center gap-3 p-4">
              <div className="flex-1 space-y-2">
                <Skeleton className="h-4 w-32" />
                <Skeleton className="h-3 w-16" />
              </div>
              <Skeleton className="h-5 w-8" />
            </CardContent>
          </Card>
        ))}
      </div>
    </div>
  );
}

export function EmptyProjects({ onCreate }: { onCreate: () => void }) {
  return (
    <Card data-testid="empty-state">
      <CardHeader className="items-center text-center">
        <CardTitle className="text-lg">Crie seu primeiro projeto</CardTitle>
        <CardDescription className="max-w-md">
          Um projeto agrupa as URLs que você quer monitorar. Depois de criá-lo, cadastre uma URL e
          agende as coletas do PageSpeed Insights.
        </CardDescription>
      </CardHeader>
      <CardContent className="flex justify-center">
        <Button onClick={onCreate}>Criar primeiro projeto</Button>
      </CardContent>
    </Card>
  );
}
