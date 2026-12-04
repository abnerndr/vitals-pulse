'use client';

import { useState } from 'react';
import { Controller, useForm, type Resolver } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { Eye, EyeOff, Loader2, Wand2 } from 'lucide-react';
import { toast } from 'sonner';
import { createUserSchema, type CreateUserInput, type UserResponse } from '@vitalspulse/shared';
import { CopyButton } from '@/components/copy-button';
import { Button } from '@/components/ui/button';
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
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import { useOpenSession, useRetained } from '@/hooks/use-dialog-state';
import { issueFieldName, normalizeError } from '@/lib/api';
import { generateStrongPassword } from '@/lib/password';
import { useMe } from '@/lib/queries/auth';
import { useCreateInvitation, useCreateUser, useUpdateUser } from '@/lib/queries/users';
import { Switch } from '@/components/ui/switch';

/** The shared schemas speak English: forms show these pt-BR messages per field instead. */
const FIELD_MESSAGES = {
  name: 'Informe um nome com 2 a 120 caracteres.',
  email: 'Informe um e-mail válido.',
  password: 'A senha deve ter de 8 a 200 caracteres.',
  role: 'Escolha o papel.',
} as const;

type Field = keyof typeof FIELD_MESSAGES;

/** Message of a field error: backend ('server') messages are pt-BR already, schema ones are English. */
function fieldMessage(error: { type?: string; message?: string } | undefined, field: Field) {
  if (!error) return undefined;
  return error.type === 'server' ? error.message : FIELD_MESSAGES[field];
}

function FieldError({ id, text }: { id: string; text: string | undefined }) {
  if (!text) return null;
  return (
    <p id={id} role="alert" className="text-destructive text-xs">
      {text}
    </p>
  );
}

const ROLES = [
  { value: 'MEMBER', label: 'Membro' },
  { value: 'ADMIN', label: 'Administrador' },
] as const;

function RoleSelect({
  id,
  value,
  onChange,
  disabled,
  describedBy,
}: {
  id: string;
  value: string;
  onChange: (v: 'ADMIN' | 'MEMBER') => void;
  disabled?: boolean;
  describedBy?: string;
}) {
  return (
    <Select
      value={value}
      onValueChange={(v) => onChange(v as 'ADMIN' | 'MEMBER')}
      disabled={disabled}
    >
      <SelectTrigger id={id} className="w-full" aria-describedby={describedBy}>
        <SelectValue />
      </SelectTrigger>
      <SelectContent>
        {ROLES.map((r) => (
          <SelectItem key={r.value} value={r.value}>
            {r.label}
          </SelectItem>
        ))}
      </SelectContent>
    </Select>
  );
}

/** Password input with show/hide, "Gerar senha forte" and copy. */
function PasswordField({
  id,
  value,
  onChange,
  invalid,
  describedBy,
  autoFocus,
}: {
  id: string;
  value: string;
  onChange: (v: string) => void;
  invalid: boolean;
  describedBy?: string | undefined;
  autoFocus?: boolean;
}) {
  const [visible, setVisible] = useState(false);
  return (
    <div className="space-y-2">
      <div className="relative">
        <Input
          id={id}
          type={visible ? 'text' : 'password'}
          autoComplete="new-password"
          spellCheck={false}
          autoFocus={autoFocus}
          aria-invalid={invalid}
          aria-describedby={describedBy}
          className="pr-10 font-mono"
          value={value}
          onChange={(e) => onChange(e.target.value)}
        />
        <Button
          type="button"
          variant="ghost"
          size="icon-sm"
          className="absolute top-0.5 right-0.5"
          aria-label={visible ? 'Ocultar senha' : 'Mostrar senha'}
          aria-pressed={visible}
          onClick={() => setVisible((v) => !v)}
        >
          {visible ? <EyeOff aria-hidden /> : <Eye aria-hidden />}
        </Button>
      </div>
      <div className="flex flex-wrap gap-2">
        <Button
          type="button"
          variant="outline"
          size="sm"
          onClick={() => {
            onChange(generateStrongPassword());
            setVisible(true);
          }}
        >
          <Wand2 aria-hidden /> Gerar senha forte
        </Button>
        {value ? <CopyButton value={value} label="Copiar senha" /> : null}
      </div>
    </div>
  );
}

// ---------------------------------------------------------------------------------------------
// Create
// ---------------------------------------------------------------------------------------------

export function NewUserDialog({
  open,
  onOpenChange,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
}) {
  const create = useCreateUser();
  const invite = useCreateInvitation();
  const session = useOpenSession(open);
  const [mode, setMode] = useState<'account' | 'invite'>('account');
  const busy = create.isPending || invite.isPending;
  return (
    <Dialog open={open} onOpenChange={(o) => !(busy && !o) && onOpenChange(o)}>
      <DialogContent className="sm:max-w-md" data-testid="new-user-dialog">
        <div className="flex flex-wrap gap-2">
          <Button
            type="button"
            size="sm"
            variant={mode === 'account' ? 'default' : 'outline'}
            onClick={() => setMode('account')}
          >
            Na minha organização
          </Button>
          <Button
            type="button"
            size="sm"
            variant={mode === 'invite' ? 'default' : 'outline'}
            onClick={() => setMode('invite')}
          >
            Enviar convite
          </Button>
        </div>
        {mode === 'account' ? (
          <NewUserForm key={session} create={create} onClose={() => onOpenChange(false)} />
        ) : (
          <InviteUserForm key={session} create={invite} onClose={() => onOpenChange(false)} />
        )}
      </DialogContent>
    </Dialog>
  );
}

function NewUserForm({
  create,
  onClose,
}: {
  create: ReturnType<typeof useCreateUser>;
  onClose: () => void;
}) {
  const { data: me } = useMe();
  const [formError, setFormError] = useState<string | null>(null);
  const {
    register,
    control,
    handleSubmit,
    setError,
    formState: { errors },
  } = useForm<CreateUserInput>({
    resolver: zodResolver(createUserSchema) as Resolver<CreateUserInput>,
    defaultValues: { name: '', email: '', password: '', role: 'MEMBER' },
  });

  function onServerError(error: unknown) {
    const { message, issues, status } = normalizeError(error);
    const issuePath = issueFieldName(issues);
    const field = (['name', 'email', 'password', 'role'] as const).find((f) => f === issuePath);
    if (field) setError(field, { type: 'server', message });
    else if (status === 409) setError('email', { type: 'server', message });
    else setFormError(message);
  }

  const onSubmit = handleSubmit((values) => {
    setFormError(null);
    create.mutate(values, {
      onSuccess: (user) => {
        toast.success(`Usuário "${user.name}" criado.`);
        onClose();
      },
      onError: onServerError,
    });
  });

  const msg = (f: Field) => fieldMessage(errors[f], f);

  return (
    <>
      <DialogHeader>
        <DialogTitle>Novo usuário</DialogTitle>
        <DialogDescription>
          A conta já entra na sua organização. Repasse a senha inicial por um canal seguro.
        </DialogDescription>
      </DialogHeader>
      <form onSubmit={onSubmit} className="grid gap-4" noValidate>
        <div className="grid gap-2">
          <Label htmlFor="user-name">Nome</Label>
          <Input
            id="user-name"
            autoComplete="off"
            placeholder="Maria Souza"
            aria-invalid={!!errors.name}
            aria-describedby={errors.name ? 'user-name-error' : undefined}
            {...register('name')}
          />
          <FieldError id="user-name-error" text={msg('name')} />
        </div>
        <div className="grid gap-2">
          <Label htmlFor="user-email">E-mail</Label>
          <Input
            id="user-email"
            type="email"
            autoComplete="off"
            placeholder="maria@empresa.com"
            aria-invalid={!!errors.email}
            aria-describedby={errors.email ? 'user-email-error' : undefined}
            {...register('email')}
          />
          <FieldError id="user-email-error" text={msg('email')} />
        </div>
        <div className="grid gap-2">
          <Label htmlFor="user-password">Senha inicial</Label>
          <Controller
            control={control}
            name="password"
            render={({ field }) => (
              <PasswordField
                id="user-password"
                value={field.value}
                onChange={field.onChange}
                invalid={!!errors.password}
                describedBy={errors.password ? 'user-password-error' : undefined}
              />
            )}
          />
          <FieldError id="user-password-error" text={msg('password')} />
        </div>
        {me?.role === 'ADMIN' ? (
          <div className="grid gap-2">
            <Label htmlFor="user-role">Papel</Label>
            <Controller
              control={control}
              name="role"
              render={({ field }) => (
                <RoleSelect id="user-role" value={field.value} onChange={field.onChange} />
              )}
            />
            <p className="text-muted-foreground text-xs">
              Administradores da plataforma veem todas as organizações. Membros ficam na sua.
            </p>
          </div>
        ) : null}
        {formError ? (
          <p role="alert" className="text-destructive text-sm">
            {formError}
          </p>
        ) : null}
        <DialogFooter>
          <Button type="button" variant="outline" onClick={onClose} disabled={create.isPending}>
            Cancelar
          </Button>
          <Button type="submit" disabled={create.isPending}>
            {create.isPending ? <Loader2 className="animate-spin" aria-hidden /> : null}
            {create.isPending ? 'Criando…' : 'Criar usuário'}
          </Button>
        </DialogFooter>
      </form>
    </>
  );
}

function InviteUserForm({
  create,
  onClose,
}: {
  create: ReturnType<typeof useCreateInvitation>;
  onClose: () => void;
}) {
  const [email, setEmail] = useState('');
  const [joinOrganization, setJoinOrganization] = useState(true);
  const [link, setLink] = useState<string | null>(null);
  const [formError, setFormError] = useState<string | null>(null);

  function submit(event: React.FormEvent) {
    event.preventDefault();
    setFormError(null);
    create.mutate(
      { email, joinOrganization },
      {
        onSuccess: ({ token }) => {
          setLink(`${window.location.origin}/convite?token=${encodeURIComponent(token)}`);
        },
        onError: (error) => setFormError(normalizeError(error).message),
      },
    );
  }

  return (
    <>
      <DialogHeader>
        <DialogTitle>Enviar convite</DialogTitle>
        <DialogDescription>
          {joinOrganization
            ? 'Quem aceitar entra na sua organização.'
            : 'Quem aceitar cria a própria organização e pode convidar pessoas por lá.'}
        </DialogDescription>
      </DialogHeader>
      {link ? (
        <div className="grid gap-3">
          <p className="text-sm">Envie este link. Ele vale por 7 dias e só aparece agora.</p>
          <Input readOnly value={link} aria-label="Link do convite" data-testid="invite-link" />
          <div className="flex justify-end gap-2">
            <CopyButton value={link} />
            <Button type="button" onClick={onClose}>
              Concluir
            </Button>
          </div>
        </div>
      ) : (
        <form onSubmit={submit} className="grid gap-4" noValidate>
          <div className="grid gap-2">
            <Label htmlFor="invite-email">E-mail</Label>
            <Input
              id="invite-email"
              type="email"
              required
              value={email}
              onChange={(event) => setEmail(event.target.value)}
              placeholder="maria@empresa.com"
            />
          </div>
          <div className="flex items-center justify-between gap-3">
            <Label htmlFor="invite-join">Incluir na minha organização</Label>
            <Switch
              id="invite-join"
              checked={joinOrganization}
              onCheckedChange={setJoinOrganization}
            />
          </div>
          {formError ? (
            <p role="alert" className="text-destructive text-sm">
              {formError}
            </p>
          ) : null}
          <DialogFooter>
            <Button type="button" variant="outline" onClick={onClose} disabled={create.isPending}>
              Cancelar
            </Button>
            <Button type="submit" disabled={create.isPending || email.trim() === ''}>
              {create.isPending ? <Loader2 className="animate-spin" aria-hidden /> : null}
              Gerar convite
            </Button>
          </DialogFooter>
        </form>
      )}
    </>
  );
}

// ---------------------------------------------------------------------------------------------
// Edit (name / role)
// ---------------------------------------------------------------------------------------------

const editSchema = createUserSchema.pick({ name: true, role: true });
type EditValues = Pick<CreateUserInput, 'name' | 'role'>;

export function EditUserDialog({
  user,
  meId,
  onClose,
}: {
  user: UserResponse | null;
  meId: string | undefined;
  onClose: () => void;
}) {
  const update = useUpdateUser();
  const shown = useRetained(user);
  return (
    <Dialog open={user !== null} onOpenChange={(o) => !o && !update.isPending && onClose()}>
      <DialogContent className="sm:max-w-md" data-testid="edit-user-dialog">
        {shown ? (
          <EditUserForm
            key={shown.id}
            user={shown}
            isSelf={shown.id === meId}
            update={update}
            onClose={onClose}
          />
        ) : null}
      </DialogContent>
    </Dialog>
  );
}

function EditUserForm({
  user,
  isSelf,
  update,
  onClose,
}: {
  user: UserResponse;
  isSelf: boolean;
  update: ReturnType<typeof useUpdateUser>;
  onClose: () => void;
}) {
  const [formError, setFormError] = useState<string | null>(null);
  const {
    register,
    control,
    handleSubmit,
    setError,
    formState: { errors, dirtyFields },
  } = useForm<EditValues>({
    resolver: zodResolver(editSchema) as Resolver<EditValues>,
    defaultValues: { name: user.name, role: user.role },
  });

  const onSubmit = handleSubmit((values) => {
    setFormError(null);
    const patch: Partial<EditValues> = {};
    if (dirtyFields.name) patch.name = values.name;
    if (dirtyFields.role) patch.role = values.role;
    if (Object.keys(patch).length === 0) {
      toast.info('Nenhuma alteração para salvar.');
      onClose();
      return;
    }
    update.mutate(
      { id: user.id, patch },
      {
        onSuccess: () => {
          toast.success('Usuário atualizado.');
          onClose();
        },
        onError: (error) => {
          const { message, issues } = normalizeError(error);
          const field = (['name', 'role'] as const).find((f) => f === issueFieldName(issues));
          if (field) setError(field, { type: 'server', message });
          else setFormError(message);
        },
      },
    );
  });

  return (
    <>
      <DialogHeader>
        <DialogTitle>Editar usuário</DialogTitle>
        <DialogDescription>{user.email}</DialogDescription>
      </DialogHeader>
      <form onSubmit={onSubmit} className="grid gap-4" noValidate>
        <div className="grid gap-2">
          <Label htmlFor="edit-user-name">Nome</Label>
          <Input
            id="edit-user-name"
            autoComplete="off"
            aria-invalid={!!errors.name}
            aria-describedby={errors.name ? 'edit-user-name-error' : undefined}
            {...register('name')}
          />
          <FieldError id="edit-user-name-error" text={fieldMessage(errors.name, 'name')} />
        </div>
        <div className="grid gap-2">
          <Label htmlFor="edit-user-role">Papel</Label>
          <Controller
            control={control}
            name="role"
            render={({ field }) => (
              <RoleSelect
                id="edit-user-role"
                value={field.value}
                onChange={field.onChange}
                disabled={isSelf}
                describedBy={isSelf ? 'edit-user-role-hint' : undefined}
              />
            )}
          />
          {isSelf ? (
            <p id="edit-user-role-hint" className="text-muted-foreground text-xs">
              Você não pode alterar o seu próprio papel.
            </p>
          ) : null}
        </div>
        {formError ? (
          <p role="alert" className="text-destructive text-sm">
            {formError}
          </p>
        ) : null}
        <DialogFooter>
          <Button type="button" variant="outline" onClick={onClose} disabled={update.isPending}>
            Cancelar
          </Button>
          <Button type="submit" disabled={update.isPending}>
            {update.isPending ? <Loader2 className="animate-spin" aria-hidden /> : null}
            Salvar
          </Button>
        </DialogFooter>
      </form>
    </>
  );
}

// ---------------------------------------------------------------------------------------------
// Reset password
// ---------------------------------------------------------------------------------------------

const resetSchema = createUserSchema.pick({ password: true });

export function ResetPasswordDialog({
  user,
  onClose,
}: {
  user: UserResponse | null;
  onClose: () => void;
}) {
  const update = useUpdateUser();
  const shown = useRetained(user);
  return (
    <Dialog open={user !== null} onOpenChange={(o) => !o && !update.isPending && onClose()}>
      <DialogContent className="sm:max-w-md" data-testid="reset-password-dialog">
        {shown ? (
          <ResetPasswordForm key={shown.id} user={shown} update={update} onClose={onClose} />
        ) : null}
      </DialogContent>
    </Dialog>
  );
}

function ResetPasswordForm({
  user,
  update,
  onClose,
}: {
  user: UserResponse;
  update: ReturnType<typeof useUpdateUser>;
  onClose: () => void;
}) {
  const [formError, setFormError] = useState<string | null>(null);
  const {
    control,
    handleSubmit,
    setError,
    formState: { errors },
  } = useForm<{ password: string }>({
    resolver: zodResolver(resetSchema) as Resolver<{ password: string }>,
    defaultValues: { password: '' },
  });

  const onSubmit = handleSubmit(({ password }) => {
    setFormError(null);
    update.mutate(
      { id: user.id, patch: { password } },
      {
        onSuccess: () => {
          toast.success(`Senha de "${user.name}" redefinida.`);
          onClose();
        },
        onError: (error) => {
          const { message, issues } = normalizeError(error);
          if (issueFieldName(issues) === 'password')
            setError('password', { type: 'server', message });
          else setFormError(message);
        },
      },
    );
  });

  return (
    <>
      <DialogHeader>
        <DialogTitle>Redefinir senha</DialogTitle>
        <DialogDescription>
          Defina uma nova senha para {user.name}. Repasse-a por um canal seguro.
        </DialogDescription>
      </DialogHeader>
      <form onSubmit={onSubmit} className="grid gap-4" noValidate>
        <div className="grid gap-2">
          <Label htmlFor="reset-password">Nova senha</Label>
          <Controller
            control={control}
            name="password"
            render={({ field }) => (
              <PasswordField
                id="reset-password"
                autoFocus
                value={field.value}
                onChange={field.onChange}
                invalid={!!errors.password}
                describedBy={errors.password ? 'reset-password-error' : undefined}
              />
            )}
          />
          <FieldError id="reset-password-error" text={fieldMessage(errors.password, 'password')} />
        </div>
        {formError ? (
          <p role="alert" className="text-destructive text-sm">
            {formError}
          </p>
        ) : null}
        <DialogFooter>
          <Button type="button" variant="outline" onClick={onClose} disabled={update.isPending}>
            Cancelar
          </Button>
          <Button type="submit" disabled={update.isPending}>
            {update.isPending ? <Loader2 className="animate-spin" aria-hidden /> : null}
            Redefinir senha
          </Button>
        </DialogFooter>
      </form>
    </>
  );
}

// ---------------------------------------------------------------------------------------------
// Activate / deactivate (confirm)
// ---------------------------------------------------------------------------------------------

export function ToggleActiveDialog({
  user,
  onClose,
}: {
  user: UserResponse | null;
  onClose: () => void;
}) {
  const update = useUpdateUser();
  const shown = useRetained(user);
  const deactivating = shown?.isActive ?? true;
  return (
    <Dialog open={user !== null} onOpenChange={(o) => !o && !update.isPending && onClose()}>
      <DialogContent data-testid="toggle-active-dialog">
        <DialogHeader>
          <DialogTitle>{deactivating ? 'Desativar usuário?' : 'Reativar usuário?'}</DialogTitle>
          <DialogDescription>
            {deactivating
              ? `${shown?.name ?? ''} não conseguirá mais entrar no painel. Os dados dele são mantidos e você pode reativá-lo depois.`
              : `${shown?.name ?? ''} voltará a poder entrar no painel.`}
          </DialogDescription>
        </DialogHeader>
        <DialogFooter>
          <Button variant="outline" onClick={onClose} disabled={update.isPending}>
            Cancelar
          </Button>
          <Button
            variant={deactivating ? 'destructive' : 'default'}
            disabled={update.isPending || !user}
            data-testid="confirm-toggle-active"
            onClick={() =>
              user &&
              update.mutate(
                { id: user.id, patch: { isActive: !user.isActive } },
                {
                  onSuccess: () => {
                    toast.success(deactivating ? 'Usuário desativado.' : 'Usuário reativado.');
                    onClose();
                  },
                  onError: (e) => toast.error(normalizeError(e).message),
                },
              )
            }
          >
            {update.isPending ? <Loader2 className="animate-spin" aria-hidden /> : null}
            {deactivating ? 'Desativar' : 'Reativar'}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
