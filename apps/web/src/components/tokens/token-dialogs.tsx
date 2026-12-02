'use client';

import { useState } from 'react';
import { Controller, useForm, type Resolver } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { CalendarDays, Loader2, X } from 'lucide-react';
import { toast } from 'sonner';
import {
  createTokenSchema,
  type CreateTokenInput,
  type ProjectSummary,
  type TokenResponse,
} from '@vitalspulse/shared';
import { Button } from '@/components/ui/button';
import { Calendar } from '@/components/ui/calendar';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import { useOpenSession, useRetained } from '@/hooks/use-dialog-state';
import { issueFieldName, normalizeError } from '@/lib/api';
import { formatDate } from '@/lib/format';
import { createToken, invalidateTokens, useRevokeToken } from '@/lib/queries/tokens';
import { useQueryClient } from '@tanstack/react-query';
import type { CreatedToken } from './secret-token-dialog';

const FIELD_MESSAGES = {
  projectId: 'Escolha um projeto.',
  name: 'Informe um nome de até 120 caracteres.',
  expiresAt: 'A expiração deve ser uma data futura.',
} as const;
type Field = keyof typeof FIELD_MESSAGES;

/** End of the chosen local day as an ISO instant ("expires at the end of that day"). */
export function endOfDayIso(day: Date): string {
  const d = new Date(day);
  d.setHours(23, 59, 59, 0);
  return d.toISOString();
}

export function CreateTokenDialog({
  open,
  onOpenChange,
  projects,
  defaultProjectId,
  onCreated,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  projects: ProjectSummary[];
  defaultProjectId: string | undefined;
  onCreated: (token: CreatedToken) => void;
}) {
  const [pending, setPending] = useState(false);
  const session = useOpenSession(open);
  return (
    <Dialog open={open} onOpenChange={(o) => !(pending && !o) && onOpenChange(o)}>
      <DialogContent className="sm:max-w-md" data-testid="create-token-dialog">
        {
          <CreateTokenForm
            key={session}
            projects={projects}
            defaultProjectId={defaultProjectId}
            pending={pending}
            setPending={setPending}
            onClose={() => onOpenChange(false)}
            onCreated={onCreated}
          />
        }
      </DialogContent>
    </Dialog>
  );
}

function CreateTokenForm({
  projects,
  defaultProjectId,
  pending,
  setPending,
  onClose,
  onCreated,
}: {
  projects: ProjectSummary[];
  defaultProjectId: string | undefined;
  pending: boolean;
  setPending: (v: boolean) => void;
  onClose: () => void;
  onCreated: (token: CreatedToken) => void;
}) {
  const queryClient = useQueryClient();
  const [formError, setFormError] = useState<string | null>(null);
  const [calendarOpen, setCalendarOpen] = useState(false);
  const {
    register,
    control,
    handleSubmit,
    setError,
    formState: { errors },
  } = useForm<CreateTokenInput>({
    resolver: zodResolver(createTokenSchema) as Resolver<CreateTokenInput>,
    defaultValues: { projectId: defaultProjectId ?? '', name: '' },
  });

  const onSubmit = handleSubmit(async (values) => {
    setFormError(null);
    setPending(true);
    try {
      const created = await createToken({
        projectId: values.projectId,
        name: values.name,
        ...(values.expiresAt ? { expiresAt: values.expiresAt } : {}),
      });
      // The list never holds the secret; only the masked row is refetched.
      void invalidateTokens(queryClient);
      onClose();
      onCreated(created);
    } catch (error) {
      const { message, issues } = normalizeError(error);
      const field = (['projectId', 'name', 'expiresAt'] as const).find(
        (f) => f === issueFieldName(issues),
      );
      if (field) setError(field, { type: 'server', message });
      else setFormError(message);
    } finally {
      setPending(false);
    }
  });

  const msg = (f: Field) => {
    const e = errors[f];
    if (!e) return undefined;
    return e.type === 'server' ? e.message : FIELD_MESSAGES[f];
  };
  const today = new Date();
  today.setHours(0, 0, 0, 0);

  return (
    <>
      <DialogHeader>
        <DialogTitle>Gerar token</DialogTitle>
        <DialogDescription>
          O token dá acesso de leitura às métricas de um único projeto pelo MCP.
        </DialogDescription>
      </DialogHeader>
      <form onSubmit={onSubmit} className="grid gap-4" noValidate>
        <div className="grid gap-2">
          <Label htmlFor="token-project">Projeto</Label>
          <Controller
            control={control}
            name="projectId"
            render={({ field }) => (
              <Select value={field.value || undefined} onValueChange={field.onChange}>
                <SelectTrigger
                  id="token-project"
                  className="w-full"
                  aria-invalid={!!errors.projectId}
                  aria-describedby={errors.projectId ? 'token-project-error' : undefined}
                >
                  <SelectValue placeholder="Selecione um projeto" />
                </SelectTrigger>
                <SelectContent>
                  {projects.map((p) => (
                    <SelectItem key={p.id} value={p.id}>
                      {p.name}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            )}
          />
          {errors.projectId ? (
            <p id="token-project-error" role="alert" className="text-destructive text-xs">
              {msg('projectId')}
            </p>
          ) : null}
        </div>
        <div className="grid gap-2">
          <Label htmlFor="token-name">Nome do token</Label>
          <Input
            id="token-name"
            placeholder="Cursor - Time Produto"
            autoComplete="off"
            aria-invalid={!!errors.name}
            aria-describedby={errors.name ? 'token-name-error' : undefined}
            {...register('name')}
          />
          {errors.name ? (
            <p id="token-name-error" role="alert" className="text-destructive text-xs">
              {msg('name')}
            </p>
          ) : null}
        </div>
        <div className="grid gap-2">
          <Label htmlFor="token-expires">
            Expira em <span className="text-muted-foreground font-normal">(opcional)</span>
          </Label>
          <Controller
            control={control}
            name="expiresAt"
            render={({ field }) => (
              <div className="flex gap-2">
                <Popover open={calendarOpen} onOpenChange={setCalendarOpen}>
                  <PopoverTrigger asChild>
                    <Button
                      id="token-expires"
                      type="button"
                      aria-label={`Expira em: ${field.value ? formatDate(localDay(field.value)) : 'sem expiração'}`}
                      variant="outline"
                      className="min-w-0 flex-1 justify-start font-normal"
                      aria-invalid={!!errors.expiresAt}
                      aria-describedby={errors.expiresAt ? 'token-expires-error' : undefined}
                    >
                      <CalendarDays aria-hidden />
                      {field.value ? (
                        formatDate(localDay(field.value))
                      ) : (
                        <span className="text-muted-foreground">Sem expiração</span>
                      )}
                    </Button>
                  </PopoverTrigger>
                  <PopoverContent align="start" className="w-auto max-w-[calc(100vw-1rem)] p-0">
                    <Calendar
                      mode="single"
                      selected={field.value ? new Date(field.value) : undefined}
                      onSelect={(d) => {
                        field.onChange(d ? endOfDayIso(d) : undefined);
                        setCalendarOpen(false);
                      }}
                      disabled={{ before: today }}
                      defaultMonth={field.value ? new Date(field.value) : today}
                    />
                  </PopoverContent>
                </Popover>
                {field.value ? (
                  <Button
                    type="button"
                    variant="ghost"
                    size="icon"
                    aria-label="Remover expiração"
                    onClick={() => field.onChange(undefined)}
                  >
                    <X aria-hidden />
                  </Button>
                ) : null}
              </div>
            )}
          />
          {errors.expiresAt ? (
            <p id="token-expires-error" role="alert" className="text-destructive text-xs">
              {msg('expiresAt')}
            </p>
          ) : null}
        </div>
        {formError ? (
          <p role="alert" className="text-destructive text-sm">
            {formError}
          </p>
        ) : null}
        <DialogFooter>
          <Button type="button" variant="outline" onClick={onClose} disabled={pending}>
            Cancelar
          </Button>
          <Button type="submit" disabled={pending} data-testid="submit-token">
            {pending ? <Loader2 className="animate-spin" aria-hidden /> : null}
            {pending ? 'Gerando…' : 'Gerar token'}
          </Button>
        </DialogFooter>
      </form>
    </>
  );
}

/** ISO instant -> local calendar day (YYYY-MM-DD), for display of the chosen expiry. */
function localDay(iso: string): string {
  const d = new Date(iso);
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

export function RevokeTokenDialog({
  token,
  onClose,
}: {
  token: TokenResponse | null;
  onClose: () => void;
}) {
  const revoke = useRevokeToken();
  const shown = useRetained(token);
  return (
    <Dialog open={token !== null} onOpenChange={(o) => !o && !revoke.isPending && onClose()}>
      <DialogContent data-testid="revoke-dialog">
        <DialogHeader>
          <DialogTitle>Revogar token?</DialogTitle>
          <DialogDescription>
            {shown ? `"${shown.name}" ` : ''}deixará de funcionar imediatamente em todos os clientes
            de IA que o usam. Esta ação não pode ser desfeita.
          </DialogDescription>
        </DialogHeader>
        <DialogFooter>
          <Button variant="outline" onClick={onClose} disabled={revoke.isPending}>
            Cancelar
          </Button>
          <Button
            variant="destructive"
            disabled={revoke.isPending || !token}
            data-testid="confirm-revoke"
            onClick={() =>
              token &&
              revoke.mutate(token.id, {
                onSuccess: () => {
                  toast.success('Token revogado.');
                  onClose();
                },
                onError: (e) => toast.error(normalizeError(e).message),
              })
            }
          >
            {revoke.isPending ? <Loader2 className="animate-spin" aria-hidden /> : null}
            Revogar
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
