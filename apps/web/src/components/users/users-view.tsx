'use client';

import { useMemo, useState } from 'react';
import { KeyRound, Pencil, Plus, Power, PowerOff, Search, Users } from 'lucide-react';
import type { UserResponse } from '@vitalspulse/shared';
import { ErrorStateCard } from '@/components/error-state-card';
import { RelativeTime } from '@/components/relative-time';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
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
import { formatDate } from '@/lib/format';
import { useMe } from '@/lib/queries/auth';
import { useInvitations, useOrganizations, useUsers } from '@/lib/queries/users';
import { cn } from '@/lib/utils';
import {
  EditUserDialog,
  NewUserDialog,
  ResetPasswordDialog,
  ToggleActiveDialog,
} from './user-dialogs';

/** Case/accent-insensitive match on name or e-mail. */
export function filterUsers(users: UserResponse[], query: string): UserResponse[] {
  const norm = (s: string) => s.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase();
  const q = norm(query.trim());
  if (!q) return users;
  return users.filter((u) => norm(u.name).includes(q) || norm(u.email).includes(q));
}

function IconAction({
  label,
  icon: Icon,
  onClick,
  disabledReason,
  testId,
}: {
  label: string;
  icon: React.ComponentType<{ className?: string; 'aria-hidden'?: boolean }>;
  onClick: () => void;
  /** When set the action is disabled and the tooltip explains why. */
  disabledReason?: string | undefined;
  testId: string;
}) {
  const button = (
    <Button
      type="button"
      variant="ghost"
      size="icon-sm"
      aria-label={label}
      aria-disabled={disabledReason ? true : undefined}
      data-testid={testId}
      className={cn(disabledReason && 'opacity-50')}
      onClick={() => {
        if (!disabledReason) onClick();
      }}
    >
      <Icon aria-hidden />
    </Button>
  );
  return (
    <Tooltip>
      <TooltipTrigger asChild>{button}</TooltipTrigger>
      <TooltipContent>{disabledReason ?? label}</TooltipContent>
    </Tooltip>
  );
}

function RoleBadge({ role }: { role: UserResponse['role'] }) {
  return role === 'ADMIN' ? (
    <Badge data-testid="role-badge">Administrador</Badge>
  ) : (
    <Badge variant="secondary" data-testid="role-badge">
      Membro
    </Badge>
  );
}

function StatusBadge({ active }: { active: boolean }) {
  return (
    <Badge
      variant="outline"
      data-testid="status-badge"
      data-active={active}
      className={cn(
        active
          ? 'border-score-good/40 text-score-good'
          : 'border-muted-foreground/30 text-muted-foreground',
      )}
    >
      <span
        aria-hidden
        className={cn('size-1.5 rounded-full', active ? 'bg-score-good' : 'bg-muted-foreground')}
      />
      {active ? 'Ativo' : 'Inativo'}
    </Badge>
  );
}

function UsersTableSkeleton() {
  return (
    <Card aria-busy="true" aria-label="Carregando usuários" data-testid="users-skeleton">
      <CardContent className="space-y-3 px-5">
        {Array.from({ length: 4 }, (_, i) => (
          <Skeleton key={i} className="h-10 w-full" />
        ))}
      </CardContent>
    </Card>
  );
}

function UsersContent() {
  const { data: me } = useMe();
  const isAdmin = me?.role === 'ADMIN';
  const { data: users, isError, error, refetch, isFetching } = useUsers();
  const invitations = useInvitations();
  const organizations = useOrganizations(isAdmin);
  const [query, setQuery] = useState('');
  const [newOpen, setNewOpen] = useState(false);
  const [editing, setEditing] = useState<UserResponse | null>(null);
  const [resetting, setResetting] = useState<UserResponse | null>(null);
  const [toggling, setToggling] = useState<UserResponse | null>(null);

  const filtered = useMemo(() => filterUsers(users ?? [], query), [users, query]);

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="space-y-1">
          <h1 className="text-xl font-semibold tracking-tight">Usuários</h1>
          <p className="text-muted-foreground text-sm">
            {isAdmin
              ? 'Você vê todas as organizações. Inclua alguém na sua ou envie um convite.'
              : `Pessoas da organização ${me?.organization.name ?? ''}. Inclua alguém ou envie um convite.`}
          </p>
        </div>
        <Button onClick={() => setNewOpen(true)} data-testid="new-user">
          <Plus aria-hidden /> Novo usuário
        </Button>
      </div>

      {isError && !users ? (
        <ErrorStateCard
          title="Não foi possível carregar os usuários"
          error={error}
          onRetry={() => refetch()}
          isFetching={isFetching}
        />
      ) : !users ? (
        <UsersTableSkeleton />
      ) : (
        <Card className="gap-4 py-4">
          <CardContent className="space-y-4 px-4">
            <div className="relative max-w-sm">
              <Search
                className="text-muted-foreground pointer-events-none absolute top-2.5 left-3 size-4"
                aria-hidden
              />
              <Input
                type="search"
                aria-label="Buscar usuário por nome ou e-mail"
                placeholder="Buscar por nome ou e-mail"
                className="pl-9"
                value={query}
                onChange={(e) => setQuery(e.target.value)}
              />
            </div>
            {filtered.length === 0 ? (
              <div
                className="flex flex-col items-center gap-2 py-10 text-center"
                data-testid="users-empty"
              >
                <Users className="text-muted-foreground size-8" aria-hidden />
                <p className="font-medium">
                  {users.length === 0 ? 'Nenhum usuário cadastrado' : 'Nenhum usuário encontrado'}
                </p>
                <p className="text-muted-foreground text-sm">
                  {users.length === 0
                    ? 'Crie o primeiro usuário para dar acesso ao painel.'
                    : 'Ajuste a busca para ver outros usuários.'}
                </p>
              </div>
            ) : (
              <Table data-testid="users-table">
                <TableHeader>
                  <TableRow>
                    <TableHead>Nome</TableHead>
                    <TableHead>E-mail</TableHead>
                    {isAdmin ? <TableHead>Organização</TableHead> : null}
                    <TableHead>Papel</TableHead>
                    <TableHead>Status</TableHead>
                    <TableHead>Último login</TableHead>
                    <TableHead>Criado em</TableHead>
                    {isAdmin ? <TableHead className="text-right">Ações</TableHead> : null}
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {filtered.map((u) => {
                    const isSelf = u.id === me?.id;
                    return (
                      <TableRow key={u.id} data-testid="user-row" data-email={u.email}>
                        <TableCell className="font-medium whitespace-nowrap">
                          {u.name}
                          {isSelf ? (
                            <span className="text-muted-foreground ml-2 text-xs font-normal">
                              (você)
                            </span>
                          ) : null}
                        </TableCell>
                        <TableCell className="text-muted-foreground">{u.email}</TableCell>
                        {isAdmin ? <TableCell>{u.organization.name}</TableCell> : null}
                        <TableCell>
                          <RoleBadge role={u.role} />
                        </TableCell>
                        <TableCell>
                          <StatusBadge active={u.isActive} />
                        </TableCell>
                        <TableCell className="whitespace-nowrap">
                          <RelativeTime iso={u.lastLoginAt} empty="Nunca" />
                        </TableCell>
                        <TableCell className="whitespace-nowrap">
                          {formatDate(u.createdAt)}
                        </TableCell>
                        {isAdmin ? (
                          <TableCell>
                            <div className="flex justify-end gap-0.5">
                              <IconAction
                                label={`Editar ${u.name}`}
                                icon={Pencil}
                                testId="edit-user"
                                onClick={() => setEditing(u)}
                              />
                              <IconAction
                                label={`Redefinir senha de ${u.name}`}
                                icon={KeyRound}
                                testId="reset-password"
                                onClick={() => setResetting(u)}
                              />
                              <IconAction
                                label={`${u.isActive ? 'Desativar' : 'Reativar'} ${u.name}`}
                                icon={u.isActive ? PowerOff : Power}
                                testId="toggle-active"
                                disabledReason={
                                  isSelf && u.isActive
                                    ? 'Você não pode desativar a si mesmo'
                                    : undefined
                                }
                                onClick={() => setToggling(u)}
                              />
                            </div>
                          </TableCell>
                        ) : null}
                      </TableRow>
                    );
                  })}
                </TableBody>
              </Table>
            )}
          </CardContent>
        </Card>
      )}

      {invitations.data && invitations.data.length > 0 ? (
        <Card>
          <CardContent className="space-y-2 px-4">
            <h2 className="text-sm font-semibold">Convites pendentes</h2>
            <ul className="space-y-1 text-sm">
              {invitations.data.map((invite) => (
                <li key={invite.id} className="flex flex-wrap justify-between gap-2">
                  <span>{invite.email}</span>
                  <span className="text-muted-foreground">
                    {invite.joinOrganization
                      ? `entra em ${invite.organization?.name ?? 'sua organização'}`
                      : 'cria a própria organização'}
                  </span>
                </li>
              ))}
            </ul>
          </CardContent>
        </Card>
      ) : null}

      {isAdmin && organizations.data ? (
        <Card>
          <CardContent className="space-y-2 px-4">
            <h2 className="text-sm font-semibold">Organizações</h2>
            <ul className="space-y-1 text-sm" data-testid="organizations">
              {organizations.data.map((org) => (
                <li key={org.id} className="flex flex-wrap justify-between gap-2">
                  <span>{org.name}</span>
                  <span className="text-muted-foreground">
                    {org.usersCount} {org.usersCount === 1 ? 'usuário' : 'usuários'} ·{' '}
                    {org.projectsCount} {org.projectsCount === 1 ? 'projeto' : 'projetos'}
                  </span>
                </li>
              ))}
            </ul>
          </CardContent>
        </Card>
      ) : null}

      <NewUserDialog open={newOpen} onOpenChange={setNewOpen} />
      <EditUserDialog user={editing} meId={me?.id} onClose={() => setEditing(null)} />
      <ResetPasswordDialog user={resetting} onClose={() => setResetting(null)} />
      <ToggleActiveDialog user={toggling} onClose={() => setToggling(null)} />
    </div>
  );
}

export { UsersContent as UsersView };
