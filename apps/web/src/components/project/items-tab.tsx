'use client';

import { AlertTriangle, Link2 } from 'lucide-react';
import { ScoreBadge } from '@/components/score-badge';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent } from '@/components/ui/card';
import { Skeleton } from '@/components/ui/skeleton';
import { normalizeError } from '@/lib/api';
import { formatDateTime } from '@/lib/format';
import { useProjectItems } from '@/lib/queries/projects';

/**
 * Placeholder Items tab: read-only list. T13 replaces this component with the full
 * management UI (create, edit, delete, "Rodar Agora").
 */
export function ItemsTab({ slug }: { slug: string }) {
  const { data: items, isPending, error, refetch, isFetching } = useProjectItems(slug);

  if (isPending) {
    return (
      <div className="space-y-2" aria-busy="true" aria-label="Carregando itens">
        {[0, 1, 2].map((i) => (
          <Skeleton key={i} className="h-16 w-full" />
        ))}
      </div>
    );
  }
  if (error) {
    return (
      <Card role="alert">
        <CardContent className="flex flex-col items-center gap-3 py-8 text-center">
          <AlertTriangle className="text-destructive size-6" aria-hidden />
          <p className="text-sm">{normalizeError(error).message}</p>
          <Button variant="outline" size="sm" onClick={() => refetch()} disabled={isFetching}>
            Tentar de novo
          </Button>
        </CardContent>
      </Card>
    );
  }
  if (items.length === 0) {
    return (
      <Card data-testid="items-empty">
        <CardContent className="flex flex-col items-center gap-2 py-10 text-center">
          <Link2 className="text-muted-foreground size-6" aria-hidden />
          <h2 className="font-semibold">Nenhuma URL monitorada ainda</h2>
          <p className="text-muted-foreground max-w-sm text-sm">
            O cadastro de URLs chega com o gerenciamento de itens.
          </p>
        </CardContent>
      </Card>
    );
  }

  return (
    <ul className="space-y-2" data-testid="items-list">
      {items.map((item) => {
        const perf =
          item.latestRuns.MOBILE?.performanceScore ?? item.latestRuns.DESKTOP?.performanceScore;
        return (
          <li
            key={item.id}
            className="bg-card flex flex-wrap items-center gap-3 rounded-xl border p-4"
          >
            <div className="min-w-0 flex-1">
              <p className="truncate font-medium">{item.label}</p>
              <p className="text-muted-foreground truncate font-mono text-xs">{item.url}</p>
              <p className="text-muted-foreground text-xs">
                {item.scheduleSummary ?? item.cronExpression}
                {item.lastRunAt ? ` · última coleta ${formatDateTime(item.lastRunAt)}` : ''}
              </p>
            </div>
            <Badge variant="secondary">{item.isActive ? 'Ativo' : 'Pausado'}</Badge>
            <ScoreBadge score={perf} />
          </li>
        );
      })}
    </ul>
  );
}
