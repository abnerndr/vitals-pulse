'use client';

import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useRouter } from 'next/navigation';
import { toast } from 'sonner';
import type { LoginInput, UserResponse } from '@vitalspulse/shared';
import { api } from '@/lib/api';

export const ME_KEY = ['me'] as const;

export function useMe() {
  return useQuery({
    queryKey: ME_KEY,
    queryFn: async () => (await api.get<{ user: UserResponse }>('/api/auth/me')).data.user,
    staleTime: 5 * 60_000,
  });
}

export function useLogin() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async (input: LoginInput) =>
      (await api.post<{ user: UserResponse }>('/api/auth/login', input)).data.user,
    onSuccess: (user) => queryClient.setQueryData(ME_KEY, user),
  });
}

export function useLogout() {
  const queryClient = useQueryClient();
  const router = useRouter();
  return useMutation({
    // One retry on failure. If it still fails the session cookie is still valid, so navigating to
    // /login would bounce straight back (proxy.ts): stay on the page and tell the user instead.
    mutationFn: async () => {
      try {
        await api.post('/api/auth/logout');
      } catch {
        await api.post('/api/auth/logout');
      }
    },
    onSuccess: () => {
      queryClient.clear();
      router.replace('/login');
    },
    onError: () => {
      toast.error('Não foi possível encerrar a sessão. Tente novamente.');
    },
  });
}
