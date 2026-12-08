'use client';

import { useState } from 'react';
import { AlertTriangle, ExternalLink, Lightbulb } from 'lucide-react';
import {
  cwvStatus,
  pagespeedReportUrl,
  labStatus,
  type CwvStatus,
  type ItemWithRuns,
  type MetricsStrategy,
  type RunResponse,
} from '@vitalspulse/shared';
import { ReportActions } from '@/components/report-actions';
import { ScoreBadge } from '@/components/score-badge';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetHeader,
  SheetTitle,
} from '@/components/ui/sheet';
import { Skeleton } from '@/components/ui/skeleton';
import { normalizeError } from '@/lib/api';
import { formatBytes, formatCls, formatDateTime, formatMs } from '@/lib/format';
import { useItemRuns, type RunsPeriod } from '@/lib/queries/items';
import { cn } from '@/lib/utils';

const PERIODS: { value: RunsPeriod; label: string }[] = [
  { value: '7d', label: '7 dias' },
  { value: '30d', label: '30 dias' },
  { value: '90d', label: '90 dias' },
];

const STRATEGIES: { value: MetricsStrategy; label: string }[] = [
  { value: 'all', label: 'Mobile e Desktop' },
  { value: 'mobile', label: 'Mobile' },
  { value: 'desktop', label: 'Desktop' },
];

const STATUS_TEXT: Record<CwvStatus, string> = {
  good: 'text-score-good',
  'needs-improvement': 'text-score-average',
  poor: 'text-score-poor',
};

export function HistoryDrawer({
  item,
  onClose,
}: {
  item: ItemWithRuns | null;
  onClose: () => void;
}) {
  return (
    <Sheet open={item !== null} onOpenChange={(open) => !open && onClose()}>
      <SheetContent className="w-full gap-0 sm:max-w-4xl" data-testid="history-drawer">
        {item ? <HistoryBody key={item.id} item={item} /> : null}
      </SheetContent>
    </Sheet>
  );
}

function HistoryBody({ item }: { item: ItemWithRuns }) {
  const [period, setPeriod] = useState<RunsPeriod>('30d');
  const [strategy, setStrategy] = useState<MetricsStrategy>('all');
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const runs = useItemRuns(item.id, { period, strategy });
  const list = runs.data ?? [];
  // Default selection: the latest successful run (the list is newest first).
  const selected =
    list.find((r) => r.id === selectedId) ?? list.find((r) => r.status === 'SUCCESS') ?? list[0];

  return (
    <>
      <SheetHeader className="border-b pr-12">
        <SheetTitle>Histórico de execuções</SheetTitle>
        <SheetDescription asChild>
          <div>
            <span className="text-foreground font-medium">{item.label}</span>
            <span className="text-muted-foreground block truncate font-mono text-xs">
              {item.url}
            </span>
          </div>
        </SheetDescription>
      </SheetHeader>

      <div className="min-h-0 flex-1 space-y-5 overflow-y-auto p-4">
        <div className="flex flex-wrap items-center gap-2">
          <Select value={period} onValueChange={(v) => setPeriod(v as RunsPeriod)}>
            <SelectTrigger size="sm" aria-label="Período" className="w-32">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {PERIODS.map((p) => (
                <SelectItem key={p.value} value={p.value}>
                  {p.label}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
          <Select value={strategy} onValueChange={(v) => setStrategy(v as MetricsStrategy)}>
            <SelectTrigger size="sm" aria-label="Estratégia" className="w-44">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {STRATEGIES.map((s) => (
                <SelectItem key={s.value} value={s.value}>
                  {s.label}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
          <span className="text-muted-foreground text-xs" aria-live="polite">
            {runs.isFetching ? 'Atualizando…' : `${list.length} execuções`}
          </span>
          <ReportActions
            dayUrl={`/api/items/${item.id}/report?range=day`}
            lastMonthUrl={`/api/items/${item.id}/report?range=last-month`}
          />
        </div>

        {runs.isPending ? (
          <div className="space-y-2" aria-busy="true" aria-label="Carregando histórico">
            {[0, 1, 2, 3].map((i) => (
              <Skeleton key={i} className="h-9 w-full" />
            ))}
          </div>
        ) : runs.isError ? (
          <div role="alert" className="flex flex-col items-start gap-2 rounded-lg border p-4">
            <p className="text-sm">{normalizeError(runs.error).message}</p>
            <Button variant="outline" size="sm" onClick={() => runs.refetch()}>
              Tentar de novo
            </Button>
          </div>
        ) : list.length === 0 ? (
          <p className="text-muted-foreground rounded-lg border border-dashed p-6 text-center text-sm">
            Nenhuma execução neste período.
          </p>
        ) : (
          <>
            <RunsTable
              runs={list}
              fallbackUrl={item.url}
              selectedId={selected?.id}
              onSelect={setSelectedId}
            />
            {selected ? <RunDetail run={selected} fallbackUrl={item.url} /> : null}
          </>
        )}
      </div>
    </>
  );
}

const STRATEGY_LABEL = { MOBILE: 'Mobile', DESKTOP: 'Desktop' } as const;

function Metric({
  value,
  status,
  text,
}: {
  value: number | null;
  status: CwvStatus | null;
  text: string;
}) {
  return (
    <span className={cn('font-mono text-xs tabular-nums', status && STATUS_TEXT[status])}>
      {value == null ? '—' : text}
    </span>
  );
}

function pageSpeedHref(run: RunResponse, fallbackUrl: string): string | null {
  return run.pagespeedUrl ?? pagespeedReportUrl(run.analyzedUrl ?? fallbackUrl, run.strategy);
}

function PageSpeedLink({ href }: { href: string | null }) {
  if (!href) return <span className="text-muted-foreground">—</span>;
  return (
    <a
      href={href}
      target="_blank"
      rel="noopener noreferrer"
      title={href}
      data-testid="pagespeed-link"
      className="text-primary inline-flex max-w-64 items-center gap-1 text-xs underline-offset-2 hover:underline"
    >
      <span className="truncate">{href}</span>
      <ExternalLink className="size-3 shrink-0" aria-hidden />
    </a>
  );
}

function RunsTable({
  runs,
  fallbackUrl,
  selectedId,
  onSelect,
}: {
  runs: RunResponse[];
  fallbackUrl: string;
  selectedId: string | undefined;
  onSelect: (id: string) => void;
}) {
  return (
    <div className="overflow-x-auto rounded-lg border" data-testid="runs-table">
      <table className="w-full min-w-[50rem] text-left text-sm">
        <caption className="sr-only">Execuções da URL, da mais recente para a mais antiga</caption>
        <thead className="bg-muted/50 text-muted-foreground text-xs">
          <tr>
            {[
              'Data',
              'Estratégia',
              'Origem',
              'Status',
              'Perf.',
              'A11y',
              'BP',
              'SEO',
              'LCP',
              'INP',
              'CLS',
              'TBT',
              'Duração',
              'PageSpeed',
            ].map((h) => (
              <th key={h} scope="col" className="px-1.5 py-2 font-medium whitespace-nowrap">
                {h}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {runs.map((r) => (
            <RunRows
              key={r.id}
              run={r}
              fallbackUrl={fallbackUrl}
              selected={r.id === selectedId}
              onSelect={onSelect}
            />
          ))}
        </tbody>
      </table>
    </div>
  );
}

function RunRows({
  run: r,
  fallbackUrl,
  selected,
  onSelect,
}: {
  run: RunResponse;
  fallbackUrl: string;
  selected: boolean;
  onSelect: (id: string) => void;
}) {
  return (
    <>
      <tr
        data-testid="run-row"
        data-status={r.status}
        data-selected={selected}
        className={cn('border-t', selected && 'bg-accent/60')}
      >
        <td className="px-1.5 py-1.5 whitespace-nowrap">
          <button
            type="button"
            onClick={() => onSelect(r.id)}
            aria-pressed={selected}
            className="focus-visible:ring-ring/50 rounded-sm text-left underline-offset-2 outline-none hover:underline focus-visible:ring-[3px]"
          >
            {formatDateTime(r.executedAt)}
          </button>
        </td>
        <td className="px-1.5 py-1.5">{STRATEGY_LABEL[r.strategy]}</td>
        <td className="px-1.5 py-1.5">{r.triggerType === 'CRON' ? 'Agendada' : 'Manual'}</td>
        <td className="px-1.5 py-1.5">
          <Badge
            variant="secondary"
            className={cn(
              'border-0',
              r.status === 'SUCCESS'
                ? 'bg-score-good/15 text-score-good'
                : 'bg-score-poor/15 text-score-poor',
            )}
          >
            {r.status === 'SUCCESS' ? 'Sucesso' : 'Erro'}
          </Badge>
        </td>
        <td className="px-1.5 py-1.5">
          <ScoreBadge score={r.performanceScore} />
        </td>
        <td className="px-1.5 py-1.5">
          <ScoreBadge score={r.accessibilityScore} />
        </td>
        <td className="px-1.5 py-1.5">
          <ScoreBadge score={r.bestPracticesScore} />
        </td>
        <td className="px-1.5 py-1.5">
          <ScoreBadge score={r.seoScore} />
        </td>
        <td className="px-1.5 py-1.5">
          <Metric value={r.lcpMs} status={cwvStatus('LCP', r.lcpMs)} text={formatMs(r.lcpMs)} />
        </td>
        <td className="px-1.5 py-1.5">
          <Metric
            value={r.fieldInpMs}
            status={cwvStatus('INP', r.fieldInpMs)}
            text={formatMs(r.fieldInpMs)}
          />
        </td>
        <td className="px-1.5 py-1.5">
          <Metric value={r.cls} status={cwvStatus('CLS', r.cls)} text={formatCls(r.cls)} />
        </td>
        <td className="px-1.5 py-1.5">
          <Metric value={r.tbtMs} status={labStatus('TBT', r.tbtMs)} text={formatMs(r.tbtMs)} />
        </td>
        <td className="px-1.5 py-1.5 font-mono text-xs whitespace-nowrap tabular-nums">
          {formatMs(r.durationMs)}
        </td>
        <td className="px-1.5 py-1.5">
          <PageSpeedLink href={pageSpeedHref(r, fallbackUrl)} />
        </td>
      </tr>
      {r.status === 'ERROR' && r.errorMessage ? (
        <tr data-testid="run-error-row">
          <td colSpan={14} className="px-1.5 pb-2">
            <div className="text-score-poor flex items-start gap-1.5 text-xs">
              <AlertTriangle className="mt-0.5 size-3.5 shrink-0" aria-hidden />
              <span>{r.errorMessage}</span>
            </div>
          </td>
        </tr>
      ) : null}
    </>
  );
}

function RunDetail({ run, fallbackUrl }: { run: RunResponse; fallbackUrl: string }) {
  const opportunities = run.opportunities ?? [];
  const href = pageSpeedHref(run, fallbackUrl);
  return (
    <section aria-labelledby="run-detail-title" className="space-y-3" data-testid="run-detail">
      <div className="flex flex-wrap items-center gap-2">
        <Lightbulb className="text-muted-foreground size-4" aria-hidden />
        <h3 id="run-detail-title" className="text-sm font-semibold">
          Oportunidades do Lighthouse
        </h3>
        <span className="text-muted-foreground text-xs">
          {STRATEGY_LABEL[run.strategy]} · {formatDateTime(run.executedAt)}
        </span>
      </div>
      {href ? (
        <p className="text-xs break-all">
          <span className="text-muted-foreground">URL do PageSpeed: </span>
          <a
            href={href}
            target="_blank"
            rel="noopener noreferrer"
            data-testid="pagespeed-detail-link"
            className="text-primary underline-offset-2 hover:underline"
          >
            {href}
          </a>
        </p>
      ) : null}
      {run.status === 'ERROR' ? (
        <p className="text-muted-foreground text-sm">
          Esta execução falhou{run.errorMessage ? `: ${run.errorMessage}` : '.'} Selecione uma
          execução com sucesso para ver as oportunidades.
        </p>
      ) : opportunities.length === 0 ? (
        <p className="text-muted-foreground text-sm">
          Nenhuma oportunidade com economia estimada nesta execução.
        </p>
      ) : (
        <ul className="space-y-2" data-testid="opportunities">
          {opportunities.map((o) => (
            <li key={o.id} className="rounded-lg border p-3" data-testid="opportunity">
              <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
                <p className="min-w-0 flex-1 text-sm font-medium">{o.title}</p>
                {o.savingsMs ? (
                  <Badge variant="outline" className="font-mono">
                    -{formatMs(o.savingsMs)}
                  </Badge>
                ) : null}
                {o.savingsBytes ? (
                  <Badge variant="outline" className="font-mono">
                    -{formatBytes(o.savingsBytes)}
                  </Badge>
                ) : null}
              </div>
              {o.description ? (
                <p className="text-muted-foreground mt-1 text-xs leading-relaxed">
                  {o.description}
                </p>
              ) : null}
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
