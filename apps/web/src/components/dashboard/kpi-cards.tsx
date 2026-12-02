import { Activity, FolderKanban, Gauge, Globe, Users } from 'lucide-react';
import type { GlobalDashboard } from '@vitalspulse/shared';
import { Card, CardContent } from '@/components/ui/card';
import { Skeleton } from '@/components/ui/skeleton';
import { formatNumber, formatPercent, ratioOf } from '@/lib/format';
import { cn } from '@/lib/utils';

export function Kpi({
  icon: Icon,
  label,
  caption,
  children,
}: {
  icon: React.ComponentType<{ className?: string }>;
  label: string;
  caption: React.ReactNode;
  children: React.ReactNode;
}) {
  return (
    <Card className="gap-3 py-5" data-testid="kpi-card">
      <CardContent className="space-y-2 px-5">
        <div className="text-muted-foreground flex items-center justify-between gap-2 text-sm">
          <span>{label}</span>
          <Icon className="size-4 shrink-0" aria-hidden />
        </div>
        <div className="font-mono text-2xl font-semibold tracking-tight tabular-nums">
          {children}
        </div>
        <p className="text-muted-foreground text-xs">{caption}</p>
      </CardContent>
    </Card>
  );
}

/** Same breakpoints for cards and skeleton; 5 cards only get 5 columns when there is room. */
function kpiGridClass(count: number) {
  return cn(
    'grid gap-4 sm:grid-cols-2',
    count === 5 ? 'lg:grid-cols-3 2xl:grid-cols-5' : 'xl:grid-cols-4',
  );
}

export function usageTone(ratio: number) {
  if (ratio >= 0.9) return 'bg-score-poor';
  if (ratio >= 0.7) return 'bg-score-average';
  return 'bg-score-good';
}

export function KpiCards({ data, isAdmin }: { data: GlobalDashboard; isAdmin: boolean }) {
  const { psiUsage, mcpCalls } = data;
  const ratio = ratioOf(psiUsage.today, psiUsage.dailyLimit);
  const showUsers = isAdmin && data.activeUsers !== undefined;

  return (
    <div className={kpiGridClass(showUsers ? 5 : 4)}>
      <Kpi icon={FolderKanban} label="Projetos" caption="Projetos cadastrados">
        {formatNumber(data.projectsCount)}
      </Kpi>
      <Kpi
        icon={Globe}
        label="URLs monitoradas"
        caption={`${formatNumber(data.activeItemsCount)} ativas de ${formatNumber(data.itemsCount)}`}
      >
        {formatNumber(data.activeItemsCount)}
        <span className="text-muted-foreground text-base font-normal">
          {' '}
          / {formatNumber(data.itemsCount)}
        </span>
      </Kpi>
      {showUsers ? (
        <Kpi icon={Users} label="Usuários ativos" caption="Contas com acesso ao painel">
          {formatNumber(data.activeUsers ?? 0)}
        </Kpi>
      ) : null}
      <Kpi
        icon={Gauge}
        label="Uso Google PSI hoje"
        caption={`${formatPercent(ratio)} da cota diária · ${formatNumber(psiUsage.month)} no mês`}
      >
        {formatNumber(psiUsage.today)}
        <span className="text-muted-foreground text-base font-normal">
          {' '}
          / {formatNumber(psiUsage.dailyLimit)}
        </span>
        <div
          role="progressbar"
          aria-label="Uso da cota diária do Google PSI"
          aria-valuemin={0}
          aria-valuemax={100}
          aria-valuenow={Math.round(ratio * 100)}
          className="bg-muted mt-2 h-1.5 w-full overflow-hidden rounded-full"
        >
          <div
            className={cn('h-full rounded-full transition-[width]', usageTone(ratio))}
            style={{ width: `${Math.max(ratio * 100, ratio > 0 ? 2 : 0)}%` }}
          />
        </div>
      </Kpi>
      <Kpi
        icon={Activity}
        label="Chamadas MCP"
        caption={`hoje · ${formatNumber(mcpCalls.month)} no mês`}
      >
        {formatNumber(mcpCalls.today)}
      </Kpi>
    </div>
  );
}

export function KpiCardsSkeleton({ count = 5 }: { count?: number }) {
  return (
    <div className={kpiGridClass(count)}>
      {Array.from({ length: count }, (_, i) => (
        <Card key={i} className="gap-3 py-5">
          <CardContent className="space-y-3 px-5">
            <Skeleton className="h-4 w-24" />
            <Skeleton className="h-8 w-20" />
            <Skeleton className="h-3 w-32" />
          </CardContent>
        </Card>
      ))}
    </div>
  );
}
