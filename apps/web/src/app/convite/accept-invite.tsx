'use client';

import { useState } from 'react';
import { useRouter, useSearchParams } from 'next/navigation';
import { useQuery } from '@tanstack/react-query';
import { Activity } from 'lucide-react';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { api, normalizeError } from '@/lib/api';
import { ME_KEY } from '@/lib/queries/auth';
import { useQueryClient } from '@tanstack/react-query';
import type { UserResponse } from '@vitalspulse/shared';

interface InvitePreview {
  email: string;
  organizationName: string | null;
  expiresAt: string;
}

export function AcceptInvite() {
  const token = useSearchParams().get('token') ?? '';
  const router = useRouter();
  const queryClient = useQueryClient();
  const preview = useQuery({
    queryKey: ['invite-preview', token],
    enabled: token.length > 0,
    retry: false,
    queryFn: async () =>
      (await api.get<InvitePreview>('/api/invitations/preview', { params: { token } })).data,
  });
  const [name, setName] = useState('');
  const [password, setPassword] = useState('');
  const [organizationName, setOrganizationName] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [pending, setPending] = useState(false);

  async function submit(event: React.FormEvent) {
    event.preventDefault();
    setPending(true);
    setError(null);
    try {
      const { data } = await api.post<{ user: UserResponse }>('/api/invitations/accept', {
        token,
        name,
        password,
        ...(preview.data?.organizationName ? {} : { organizationName }),
      });
      queryClient.setQueryData(ME_KEY, data.user);
      toast.success('Conta criada');
      router.replace('/');
    } catch (err) {
      setError(normalizeError(err).message);
    } finally {
      setPending(false);
    }
  }

  return (
    <Card className="w-full max-w-sm">
      <CardHeader className="items-center text-center">
        <span className="bg-primary text-primary-foreground flex size-11 items-center justify-center rounded-xl">
          <Activity className="size-6" />
        </span>
        <CardTitle>Criar conta</CardTitle>
        <CardDescription>
          {preview.data?.organizationName
            ? `Você vai entrar em ${preview.data.organizationName}.`
            : 'Você vai criar a sua organização e poderá convidar pessoas por ela.'}
        </CardDescription>
      </CardHeader>
      <CardContent>
        {!token ? (
          <p className="text-sm">Este convite não tem um token.</p>
        ) : preview.isPending ? (
          <p className="text-muted-foreground text-sm">Carregando convite…</p>
        ) : preview.isError ? (
          <p role="alert" className="text-sm">
            {normalizeError(preview.error).message}
          </p>
        ) : (
          <form onSubmit={submit} className="grid gap-4">
            <p className="text-muted-foreground text-sm">{preview.data.email}</p>
            <div className="grid gap-2">
              <Label htmlFor="invite-name">Nome</Label>
              <Input
                id="invite-name"
                required
                value={name}
                onChange={(e) => setName(e.target.value)}
              />
            </div>
            <div className="grid gap-2">
              <Label htmlFor="invite-password">Senha</Label>
              <Input
                id="invite-password"
                type="password"
                required
                minLength={8}
                autoComplete="new-password"
                value={password}
                onChange={(e) => setPassword(e.target.value)}
              />
            </div>
            {preview.data.organizationName ? null : (
              <div className="grid gap-2">
                <Label htmlFor="invite-org">Nome da organização</Label>
                <Input
                  id="invite-org"
                  required
                  value={organizationName}
                  onChange={(e) => setOrganizationName(e.target.value)}
                />
              </div>
            )}
            {error ? (
              <p role="alert" className="text-destructive text-sm">
                {error}
              </p>
            ) : null}
            <Button type="submit" disabled={pending}>
              {pending ? 'Criando…' : 'Criar conta'}
            </Button>
          </form>
        )}
      </CardContent>
    </Card>
  );
}
