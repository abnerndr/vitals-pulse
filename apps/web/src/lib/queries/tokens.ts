'use client';

import { useMutation, useQuery, useQueryClient, type QueryClient } from '@tanstack/react-query';
import type {
  CreateTokenInput,
  TokenCreatedResponse,
  TokenListResponse,
} from '@vitalspulse/shared';
import { api } from '@/lib/api';

export const TOKENS_KEY = ['tokens'] as const;
export const tokensKey = (projectId: string | undefined) =>
  [...TOKENS_KEY, projectId ?? 'all'] as const;

export const invalidateTokens = (queryClient: QueryClient) =>
  queryClient.invalidateQueries({ queryKey: TOKENS_KEY });

/** GET /api/tokens[?projectId]: masked prefixes only, never a secret. */
export function useTokens(projectId?: string) {
  return useQuery({
    queryKey: tokensKey(projectId),
    queryFn: async () =>
      (
        await api.get<TokenListResponse>('/api/tokens', {
          params: projectId ? { projectId } : undefined,
        })
      ).data.tokens,
  });
}

/**
 * POST /api/tokens. Deliberately NOT a useMutation: the response carries the one-time secret and
 * mutation state (data/variables) lives in the React Query MutationCache. The caller keeps the
 * result in component state only and refreshes the list (which never holds the secret).
 */
export async function createToken(input: CreateTokenInput): Promise<TokenCreatedResponse['token']> {
  return (await api.post<TokenCreatedResponse>('/api/tokens', input)).data.token;
}

export function useRevokeToken() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async (id: string) => {
      await api.delete(`/api/tokens/${encodeURIComponent(id)}`);
    },
    onSuccess: () => invalidateTokens(queryClient),
  });
}
