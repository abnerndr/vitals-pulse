'use client';

import { useEffect, useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  CircleSlash,
  Clock,
  ExternalLink,
  History,
  Link2,
  Loader2,
  Pencil,
  Play,
  Plus,
  Trash2,
  XCircle,
} from 'lucide-react';
import { toast } from 'sonner';
import type { ItemWithRuns, Strategy } from '@vitalspulse/shared';
import { HistoryDrawer } from '@/components/items/history-drawer';
import { ItemFormSheet } from '@/components/items/item-form';
import { ScoreBadge } from '@/components/score-badge';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent } from '@/components/ui/card';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { Skeleton } from '@/components/ui/skeleton';
import { Switch } from '@/components/ui/switch';
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@/components/ui/table';
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip';
import { useNow } from '@/hooks/use-now';
import { normalizeError } from '@/lib/api';
import { formatDateTimeInZone, formatRelative, formatScoreRange } from '@/lib/format';
import { useDeleteItem, usePendingToggles, useRunItem, useToggleItem } from '@/lib/queries/items';
import { useProjectItems } from '@/lib/queries/projects';
import { cn } from '@/lib/utils';

const STRATEGY_LABEL: Record<Strategy, string> = {
  MOBILE: 'Mobile',
  DESKTOP: 'Desktop',
  BOTH: 'Mobile + Desktop',
};

interface ItemsTabProps {
  slug: string;
  /** True when the page was opened with ?new=1 (overview empty-state CTA): opens the form. */
  openNew?: boolean;
  /** Called once the ?new=1 flag has been consumed so the caller can drop it from the URL. */
  onNewHandled?: () => void;
}

export function ItemsTab({ slug, openNew = false, onNewHandled }: ItemsTabProps) {
  const { data: cachedItems, isPending, error, refetch, isFetching } = useProjectItems(slug);
  const [formTarget, setFormTarget] = useState<ItemWithRuns | 'new' | null>(openNew ? 'new' : null);
  const [historyId, setHistoryId] = useState<string | null>(null);
  const [deleteId, setDeleteId] = useState<string | null>(null);
  const run = useRunItem(slug);
  const toggle = useToggleItem(slug);
  const pendingToggles = usePendingToggles();
  const now = useNow();

  useEffect(() => {
    if (openNew) onNewHandled?.();
  }, [openNew, onNewHandled]);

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

  // Optimistic Ativo/Pausado: in-flight toggles override the cached value.
  const items = cachedItems.map((i) =>
    pendingToggles.has(i.id) ? { ...i, isActive: pendingToggles.get(i.id)! } : i,
  );
  const historyItem = items.find((i) => i.id === historyId) ?? null;
  const deleteItem = items.find((i) => i.id === deleteId) ?? null;

  const actions = (item: ItemWithRuns) => (
    <ItemActions
      item={item}
      running={item.lastStatus === 'RUNNING' || (run.isPending && run.variables === item.id)}
      onRun={() => run.mutate(item.id)}
      onHistory={() => setHistoryId(item.id)}
      onEdit={() => setFormTarget(item)}
      onDelete={() => setDeleteId(item.id)}
    />
  );
  const activeSwitch = (item: ItemWithRuns) => (
    <Switch
      checked={item.isActive}
      onCheckedChange={(isActive) => toggle.mutate({ id: item.id, isActive })}
      aria-label={`Ativo: ${item.label}`}
      data-testid="item-active-switch"
    />
  );

  return (
    <div className="space-y-4">
      {items.length === 0 ? (
        <Card data-testid="items-empty">
          <CardContent className="flex flex-col items-center gap-3 py-12 text-center">
            <Link2 className="text-muted-foreground size-8" aria-hidden />
            <div className="space-y-1">
              <h2 className="text-lg font-semibold">Nenhuma URL monitorada ainda</h2>
              <p className="text-muted-foreground max-w-md text-sm">
                Cadastre a primeira URL, escolha os dias e horários da coleta e acompanhe as
                pontuações Lighthouse deste projeto.
              </p>
            </div>
            <Button onClick={() => setFormTarget('new')}>Cadastre a primeira URL</Button>
          </CardContent>
        </Card>
      ) : (
        <>
          <div className="flex items-center justify-between gap-3">
            <p className="text-muted-foreground text-sm">
              {items.length} {items.length === 1 ? 'URL monitorada' : 'URLs monitoradas'}
            </p>
            <Button size="sm" onClick={() => setFormTarget('new')} data-testid="new-item">
              <Plus /> Nova URL
            </Button>
          </div>

          {/* Desktop: table */}
          <div className="bg-card hidden rounded-xl border md:block" data-testid="items-table">
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead className="pl-4">URL</TableHead>
                  <TableHead>Agendamento</TableHead>
                  <TableHead>Última coleta</TableHead>
                  <TableHead>Ativo</TableHead>
                  <TableHead className="pr-4 text-right">Ações</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {items.map((item) => (
                  <TableRow
                    key={item.id}
                    data-testid="item-row"
                    data-item-id={item.id}
                    data-status={item.lastStatus ?? 'none'}
                  >
                    <TableCell className="max-w-56 pl-4">
                      <UrlBlock item={item} />
                    </TableCell>
                    <TableCell className="max-w-60 whitespace-normal">
                      <div className="space-y-1.5">
                        <Schedule item={item} />
                        <div className="text-xs">
                          <p className="text-muted-foreground">Próxima execução</p>
                          <NextRun item={item} now={now} />
                        </div>
                      </div>
                    </TableCell>
                    <TableCell>
                      <div className="space-y-1.5">
                        <div className="flex items-center gap-2">
                          <StatusBadge status={item.lastStatus} queuedCount={item.queuedCount} />
                          {item.lastRunAt ? (
                            <span className="text-muted-foreground text-xs">
                              {formatRelative(item.lastRunAt, now)}
                            </span>
                          ) : null}
                        </div>
                        <Scores item={item} />
                      </div>
                    </TableCell>
                    <TableCell>{activeSwitch(item)}</TableCell>
                    <TableCell className="pr-4">{actions(item)}</TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </div>

          {/* Mobile: cards */}
          <ul className="space-y-3 md:hidden" data-testid="items-cards">
            {items.map((item) => (
              <li
                key={item.id}
                data-testid="item-card"
                data-item-id={item.id}
                data-status={item.lastStatus ?? 'none'}
                className="bg-card space-y-3 rounded-xl border p-4"
              >
                <div className="flex items-start justify-between gap-3">
                  <div className="min-w-0 flex-1">
                    <UrlBlock item={item} />
                  </div>
                  {activeSwitch(item)}
                </div>
                <div className="grid grid-cols-2 gap-3 text-sm">
                  <div className="col-span-2">
                    <Schedule item={item} />
                  </div>
                  <div>
                    <p className="text-muted-foreground mb-1 text-xs">Próxima execução</p>
                    <NextRun item={item} now={now} />
                  </div>
                  <div>
                    <p className="text-muted-foreground mb-1 text-xs">Última coleta</p>
                    <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
                      <StatusBadge status={item.lastStatus} queuedCount={item.queuedCount} />
                      {item.lastRunAt ? (
                        <span className="text-muted-foreground text-xs">
                          {formatRelative(item.lastRunAt, now)}
                        </span>
                      ) : null}
                    </div>
                  </div>
                  <div className="col-span-2">
                    <Scores item={item} />
                  </div>
                </div>
                {actions(item)}
              </li>
            ))}
          </ul>
        </>
      )}

      <ItemFormSheet slug={slug} target={formTarget} onClose={() => setFormTarget(null)} />
      <HistoryDrawer item={historyItem} onClose={() => setHistoryId(null)} />
      <DeleteDialog slug={slug} item={deleteItem} onClose={() => setDeleteId(null)} />
    </div>
  );
}

function UrlBlock({ item }: { item: ItemWithRuns }) {
  return (
    <div className="min-w-0 space-y-1">
      <p className="truncate font-medium" title={item.label}>
        {item.label}
      </p>
      <Tooltip>
        <TooltipTrigger asChild>
          <a
            href={item.url}
            target="_blank"
            rel="noopener noreferrer"
            className="text-muted-foreground hover:text-foreground flex max-w-full items-center gap-1 font-mono text-xs"
          >
            <span className="truncate">{item.url}</span>
            <ExternalLink className="size-3 shrink-0" aria-hidden />
            <span className="sr-only">(abre em nova aba)</span>
          </a>
        </TooltipTrigger>
        <TooltipContent className="max-w-sm break-all">{item.url}</TooltipContent>
      </Tooltip>
      <Badge variant="outline" className="text-muted-foreground">
        {STRATEGY_LABEL[item.strategy]}
      </Badge>
    </div>
  );
}

function Schedule({ item }: { item: ItemWithRuns }) {
  return (
    <div className="space-y-0.5">
      <p className="text-sm" data-testid="item-schedule">
        {item.scheduleSummary ?? item.cronExpression}
      </p>
      <code className="text-muted-foreground font-mono text-xs" data-testid="item-cron">
        {item.cronExpression}
      </code>
    </div>
  );
}

function NextRun({ item, now }: { item: ItemWithRuns; now: number }) {
  if (!item.isActive) {
    return (
      <span className="text-muted-foreground inline-flex items-center gap-1 text-sm">
        <CircleSlash className="size-3.5" aria-hidden /> Pausado
      </span>
    );
  }
  if (!item.nextRunAt) return <span className="text-muted-foreground text-sm">—</span>;
  return (
    <span className="inline-flex flex-col">
      <span className="text-sm" data-testid="item-next-run">
        {formatRelative(item.nextRunAt, now)}
      </span>
      <span className="text-muted-foreground text-xs" data-testid="item-next-run-abs">
        {formatDateTimeInZone(item.nextRunAt, item.timezone)}
      </span>
    </span>
  );
}

function StatusBadge({
  status,
  queuedCount,
}: {
  status: ItemWithRuns['lastStatus'];
  queuedCount: number;
}) {
  if (status === 'RUNNING') {
    return (
      <Badge variant="secondary" data-testid="item-status" data-status="RUNNING" role="status">
        <Loader2 className="animate-spin" aria-hidden /> Executando
        {queuedCount > 0 ? ` · +${queuedCount} na fila` : null}
      </Badge>
    );
  }
  if (status === 'QUEUED') {
    return (
      <Badge
        variant="secondary"
        data-testid="item-status"
        data-status="QUEUED"
        role="status"
        title="Aguardando a vez: o site é analisado uma coleta por vez"
      >
        <Clock aria-hidden /> Na fila
        {queuedCount > 1 ? ` · ${queuedCount}` : null}
      </Badge>
    );
  }
  if (status === 'SUCCESS') {
    return (
      <Badge
        variant="secondary"
        className="bg-score-good/15 text-score-good border-0"
        data-testid="item-status"
        data-status="SUCCESS"
      >
        <CheckCircle2 aria-hidden /> Sucesso
      </Badge>
    );
  }
  if (status === 'ERROR') {
    return (
      <Badge
        variant="secondary"
        className="bg-score-poor/15 text-score-poor border-0"
        data-testid="item-status"
        data-status="ERROR"
      >
        <XCircle aria-hidden /> Erro
      </Badge>
    );
  }
  return (
    <Badge
      variant="outline"
      className="text-muted-foreground"
      data-testid="item-status"
      data-status="none"
    >
      Sem coletas
    </Badge>
  );
}

/** Latest score of one strategy, with the sample range when the run took several samples. */
function StrategyScore({
  label,
  run,
  testId,
}: {
  label: string;
  run: ItemWithRuns['latestRuns']['MOBILE'];
  testId: string;
}) {
  const range = run && run.sampleCount > 1 ? run.performanceRange : null;
  return (
    <span className="flex items-center gap-1 text-xs" data-testid={testId}>
      <span className="text-muted-foreground">{label}</span>
      <ScoreBadge score={run?.performanceScore} />
      {range && run ? (
        <Tooltip>
          <TooltipTrigger asChild>
            <span
              className="text-muted-foreground font-mono tabular-nums"
              data-testid="score-range"
              tabIndex={0}
            >
              {formatScoreRange(range)}
            </span>
          </TooltipTrigger>
          <TooltipContent>Mediana de {run.sampleCount} execuções</TooltipContent>
        </Tooltip>
      ) : null}
    </span>
  );
}

function Scores({ item }: { item: ItemWithRuns }) {
  const show = (s: 'MOBILE' | 'DESKTOP') => item.strategy === 'BOTH' || item.strategy === s;
  return (
    <div className="flex items-center gap-3" data-testid="item-scores">
      {show('MOBILE') ? (
        <StrategyScore label="Mobile" run={item.latestRuns.MOBILE} testId="score-mobile" />
      ) : null}
      {show('DESKTOP') ? (
        <StrategyScore label="Desktop" run={item.latestRuns.DESKTOP} testId="score-desktop" />
      ) : null}
    </div>
  );
}

function ItemActions({
  item,
  running,
  onRun,
  onHistory,
  onEdit,
  onDelete,
}: {
  item: ItemWithRuns;
  running: boolean;
  onRun: () => void;
  onHistory: () => void;
  onEdit: () => void;
  onDelete: () => void;
}) {
  return (
    <div className="flex flex-wrap items-center gap-1 md:justify-end">
      <Button
        size="sm"
        variant="outline"
        onClick={onRun}
        disabled={running}
        data-testid="run-now"
        aria-label={`Rodar agora: ${item.label}`}
      >
        {running ? <Loader2 className="animate-spin" /> : <Play />}
        Rodar Agora
      </Button>
      <IconAction label="Histórico" onClick={onHistory} testId="open-history">
        <History />
      </IconAction>
      <IconAction label="Editar" onClick={onEdit} testId="edit-item">
        <Pencil />
      </IconAction>
      <IconAction label="Excluir" onClick={onDelete} testId="delete-item">
        <Trash2 />
      </IconAction>
    </div>
  );
}

function IconAction({
  label,
  onClick,
  testId,
  children,
}: {
  label: string;
  onClick: () => void;
  testId: string;
  children: React.ReactNode;
}) {
  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <Button
          size="icon"
          variant="ghost"
          className={cn('size-8')}
          onClick={onClick}
          aria-label={label}
          data-testid={testId}
        >
          {children}
        </Button>
      </TooltipTrigger>
      <TooltipContent>{label}</TooltipContent>
    </Tooltip>
  );
}

function DeleteDialog({
  slug,
  item,
  onClose,
}: {
  slug: string;
  item: ItemWithRuns | null;
  onClose: () => void;
}) {
  const del = useDeleteItem(slug);
  return (
    <Dialog open={item !== null} onOpenChange={(open) => !open && !del.isPending && onClose()}>
      <DialogContent data-testid="delete-dialog">
        <DialogHeader>
          <DialogTitle>Excluir URL?</DialogTitle>
          <DialogDescription>
            {item ? `"${item.label}" ` : ''}deixará de ser monitorada e todo o histórico de coletas
            dela será removido. Esta ação não pode ser desfeita.
          </DialogDescription>
        </DialogHeader>
        <DialogFooter>
          <Button variant="outline" onClick={onClose} disabled={del.isPending}>
            Cancelar
          </Button>
          <Button
            variant="destructive"
            disabled={del.isPending || !item}
            data-testid="confirm-delete"
            onClick={() =>
              item &&
              del.mutate(item.id, {
                onSuccess: () => {
                  toast.success('URL excluída.');
                  onClose();
                },
                onError: (e) => toast.error(normalizeError(e).message),
              })
            }
          >
            {del.isPending ? <Loader2 className="animate-spin" /> : null}
            Excluir
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
