'use client';

import { useState } from 'react';
import { AlertTriangle, Info, KeyRound, Plus, Trash2 } from 'lucide-react';
import type { TokenResponse, TokenStatus } from '@vitalspulse/shared';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Label } from '@/components/ui/label';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import { Skeleton } from '@/components/ui/skeleton';
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@/components/ui/table';
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip';
import { useMounted } from '@/hooks/use-mounted';
import { API_URL, normalizeError } from '@/lib/api';
import { formatDate, formatDateTime, formatRelative } from '@/lib/format';
import { mcpEndpoint } from '@/lib/mcp-config';
import { useMe } from '@/lib/queries/auth';
import { useProjects } from '@/lib/queries/projects';
import { useTokens } from '@/lib/queries/tokens';
import { cn } from '@/lib/utils';
import { McpConfigBlock } from './mcp-config-block';
import { SecretTokenDialog, type CreatedToken } from './secret-token-dialog';
import { CreateTokenDialog, RevokeTokenDialog } from './token-dialogs';

const ALL = 'all';

const STATUS: Record<TokenStatus, { label: string; className: string }> = {
  active: { label: 'Ativo', className: 'border-score-good/40 text-score-good' },
  revoked: { label: 'Revogado', className: 'border-score-poor/40 text-score-poor' },
  expired: { label: 'Expirado', className: 'border-score-average/50 text-score-average' },
};

function StatusBadge({ status }: { status: TokenStatus }) {
  const s = STATUS[status];
  return (
    <Badge
      variant="outline"
      data-testid="token-status"
      data-status={status}
      className={s.className}
    >
      {s.label}
    </Badge>
  );
}

function ProjectFilter({
  projects,
  value,
  onChange,
}: {
  projects: { id: string; name: string }[];
  value: string;
  onChange: (v: string) => void;
}) {
  return (
    <div className="flex items-center gap-2">
      <Label htmlFor="tokens-project-filter" className="shrink-0 text-sm">
        Projeto
      </Label>
      <Select value={value} onValueChange={onChange}>
        <SelectTrigger id="tokens-project-filter" className="w-56 max-w-full">
          <SelectValue />
        </SelectTrigger>
        <SelectContent>
          <SelectItem value={ALL}>Todos os projetos</SelectItem>
          {projects.map((p) => (
            <SelectItem key={p.id} value={p.id}>
              {p.name}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
    </div>
  );
}

function Instant({ iso, empty }: { iso: string | null; empty: string }) {
  if (!iso) return <span className="text-muted-foreground">{empty}</span>;
  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <span tabIndex={0}>{formatRelative(iso)}</span>
      </TooltipTrigger>
      <TooltipContent>{formatDateTime(iso)}</TooltipContent>
    </Tooltip>
  );
}

function TokensTable({
  tokens,
  isAdmin,
  onRevoke,
}: {
  tokens: TokenResponse[];
  isAdmin: boolean;
  onRevoke: (t: TokenResponse) => void;
}) {
  return (
    <Table data-testid="tokens-table">
      <TableHeader>
        <TableRow>
          <TableHead>Nome</TableHead>
          <TableHead>Projeto</TableHead>
          <TableHead>Prefixo</TableHead>
          <TableHead>Status</TableHead>
          <TableHead>Último uso</TableHead>
          <TableHead>Expira em</TableHead>
          <TableHead>Criado por</TableHead>
          {isAdmin ? <TableHead className="text-right">Ações</TableHead> : null}
        </TableRow>
      </TableHeader>
      <TableBody>
        {tokens.map((t) => (
          <TableRow key={t.id} data-testid="token-row" data-name={t.name}>
            <TableCell className="font-medium whitespace-nowrap">{t.name}</TableCell>
            <TableCell className="whitespace-nowrap">{t.project.name}</TableCell>
            <TableCell>
              <code className="font-mono text-xs" data-testid="token-prefix">
                {t.tokenPrefix}
              </code>
            </TableCell>
            <TableCell>
              <StatusBadge status={t.status} />
            </TableCell>
            <TableCell className="whitespace-nowrap">
              <Instant iso={t.lastUsedAt} empty="Nunca usado" />
            </TableCell>
            <TableCell className="whitespace-nowrap">
              {t.expiresAt ? (
                formatDate(t.expiresAt)
              ) : (
                <span className="text-muted-foreground">Nunca</span>
              )}
            </TableCell>
            <TableCell className="whitespace-nowrap">{t.createdBy.name}</TableCell>
            {isAdmin ? (
              <TableCell className="text-right">
                {t.status === 'active' ? (
                  <Tooltip>
                    <TooltipTrigger asChild>
                      <Button
                        variant="ghost"
                        size="icon-sm"
                        aria-label={`Revogar ${t.name}`}
                        data-testid="revoke-token"
                        onClick={() => onRevoke(t)}
                      >
                        <Trash2 aria-hidden />
                      </Button>
                    </TooltipTrigger>
                    <TooltipContent>Revogar</TooltipContent>
                  </Tooltip>
                ) : null}
              </TableCell>
            ) : null}
          </TableRow>
        ))}
      </TableBody>
    </Table>
  );
}

/** Generic connection instructions (no secret): placeholder token, project picked locally. */
function ConnectionGuide({
  projects,
  preferredProjectId,
}: {
  projects: { id: string; name: string; slug: string }[];
  preferredProjectId: string | undefined;
}) {
  const [chosen, setChosen] = useState<string | undefined>(undefined);
  const project =
    projects.find((p) => p.id === (chosen ?? preferredProjectId)) ?? projects[0] ?? undefined;
  return (
    <Card data-testid="connection-guide">
      <CardHeader>
        <CardTitle>Conectar um cliente de IA</CardTitle>
        <CardDescription>
          Use a URL, o header e a configuração abaixo no seu cliente MCP. Substitua o token de
          exemplo pelo token do projeto (gerado por um administrador).
        </CardDescription>
      </CardHeader>
      <CardContent className="space-y-4">
        {projects.length > 0 ? (
          <div className="flex items-center gap-2">
            <Label htmlFor="guide-project" className="shrink-0 text-sm">
              Projeto
            </Label>
            <Select value={project?.id} onValueChange={setChosen}>
              <SelectTrigger id="guide-project" className="w-56 max-w-full">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {projects.map((p) => (
                  <SelectItem key={p.id} value={p.id}>
                    {p.name}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
        ) : null}
        <McpConfigBlock
          url={mcpEndpoint(API_URL)}
          projectName={project?.name ?? 'Nome do Projeto'}
          projectSlug={project?.slug}
        />
      </CardContent>
    </Card>
  );
}

function TokensSkeleton() {
  return (
    <Card aria-busy="true" aria-label="Carregando tokens" data-testid="tokens-skeleton">
      <CardContent className="space-y-3 px-5">
        {Array.from({ length: 3 }, (_, i) => (
          <Skeleton key={i} className="h-10 w-full" />
        ))}
      </CardContent>
    </Card>
  );
}

export function TokensView() {
  const mounted = useMounted();
  // Hooks below depend on cached query data: render the skeleton for the SSR/hydration pass.
  if (!mounted) return <TokensPageSkeleton />;
  return <TokensContent />;
}

function TokensPageSkeleton() {
  return (
    <div className="space-y-6">
      <div className="space-y-2">
        <Skeleton className="h-7 w-40" />
        <Skeleton className="h-4 w-72 max-w-full" />
      </div>
      <TokensSkeleton />
    </div>
  );
}

function TokensContent() {
  const { data: me, isPending: mePending } = useMe();
  const isAdmin = me?.role === 'ADMIN';
  const { data: projects = [], isPending: projectsPending } = useProjects();
  const [filter, setFilter] = useState<string>(ALL);
  const projectId = filter === ALL ? undefined : filter;
  const { data: tokens, isError, error, refetch, isFetching } = useTokens(projectId);

  const [createOpen, setCreateOpen] = useState(false);
  const [revoking, setRevoking] = useState<TokenResponse | null>(null);
  // The one-time secret lives ONLY here (component state): never in React Query, URL or storage.
  const [created, setCreated] = useState<CreatedToken | null>(null);

  const canCreate = isAdmin && projects.length > 0;

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="space-y-1">
          <h1 className="text-xl font-semibold tracking-tight">Tokens MCP</h1>
          <p className="text-muted-foreground text-sm">
            Credenciais para conectar clientes de IA ao servidor MCP do VitalsPulse.
          </p>
        </div>
        {isAdmin ? (
          <Button
            onClick={() => setCreateOpen(true)}
            disabled={!canCreate && !projectsPending}
            data-testid="new-token"
          >
            <Plus aria-hidden /> Gerar token
          </Button>
        ) : null}
      </div>

      {!mePending && !isAdmin ? (
        <div
          role="note"
          data-testid="member-banner"
          className="bg-muted/50 flex items-start gap-2 rounded-md border p-3 text-sm"
        >
          <Info className="text-muted-foreground mt-0.5 size-4 shrink-0" aria-hidden />
          <p>
            Somente administradores podem gerar e revogar tokens. Você pode consultar o status dos
            tokens existentes (o segredo nunca é exibido) e ver como conectar um cliente de IA.
          </p>
        </div>
      ) : null}

      <div className="flex flex-wrap items-center justify-between gap-3">
        <ProjectFilter projects={projects} value={filter} onChange={setFilter} />
      </div>

      {isError && !tokens ? (
        <Card role="alert">
          <CardContent className="flex flex-col items-center gap-3 py-10 text-center">
            <AlertTriangle className="text-destructive size-8" aria-hidden />
            <h2 className="text-lg font-semibold">Não foi possível carregar os tokens</h2>
            <p className="text-muted-foreground max-w-md text-sm">
              {normalizeError(error).message}
            </p>
            <Button variant="outline" size="sm" onClick={() => refetch()} disabled={isFetching}>
              {isFetching ? 'Tentando…' : 'Tentar de novo'}
            </Button>
          </CardContent>
        </Card>
      ) : !tokens ? (
        <TokensSkeleton />
      ) : tokens.length === 0 ? (
        <Card data-testid="tokens-empty">
          <CardContent className="flex flex-col items-center gap-2 py-10 text-center">
            <KeyRound className="text-muted-foreground size-8" aria-hidden />
            <p className="font-medium">Nenhum token {projectId ? 'neste projeto' : 'criado'}</p>
            <p className="text-muted-foreground max-w-md text-sm">
              {isAdmin
                ? 'Gere um token para conectar Cursor, Claude Desktop, Windsurf ou Antigravity ao projeto.'
                : 'Peça a um administrador para gerar um token para o seu projeto.'}
            </p>
            {isAdmin && canCreate ? (
              <Button size="sm" className="mt-2" onClick={() => setCreateOpen(true)}>
                <Plus aria-hidden /> Gerar token
              </Button>
            ) : null}
          </CardContent>
        </Card>
      ) : (
        <Card className={cn('min-w-0 gap-0 py-2', isFetching && 'opacity-80 transition-opacity')}>
          <CardContent className="min-w-0 px-2">
            <TokensTable tokens={tokens} isAdmin={isAdmin} onRevoke={setRevoking} />
          </CardContent>
        </Card>
      )}

      {!mePending ? <ConnectionGuide projects={projects} preferredProjectId={projectId} /> : null}

      {isAdmin ? (
        <>
          <CreateTokenDialog
            open={createOpen}
            onOpenChange={setCreateOpen}
            projects={projects}
            defaultProjectId={projectId}
            onCreated={setCreated}
          />
          <RevokeTokenDialog token={revoking} onClose={() => setRevoking(null)} />
          <SecretTokenDialog created={created} onClose={() => setCreated(null)} />
        </>
      ) : null}
    </div>
  );
}
