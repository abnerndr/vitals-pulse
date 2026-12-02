'use client';

import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import type { CreateUserInput, UpdateUserInput, UserResponse } from '@vitalspulse/shared';
import { api } from '@/lib/api';
import { ME_KEY } from '@/lib/queries/auth';
import { invalidateDashboard } from '@/lib/queries/dashboard';

export const USERS_KEY = ['users'] as const;

/** GET /api/users (ADMIN only; enable only for admins). */
export function useUsers(enabled = true) {
  return useQuery({
    enabled,
    queryKey: USERS_KEY,
    queryFn: async () => (await api.get<{ users: UserResponse[] }>('/api/users')).data.users,
  });
}

export function useCreateUser() {
  const queryClient = useQueryClient();
  return useMutation({
    gcTime: 0, // variables carry the initial password
    mutationFn: async (input: CreateUserInput) =>
      (await api.post<{ user: UserResponse }>('/api/users', input)).data.user,
    onSuccess: () =>
      Promise.all([
        queryClient.invalidateQueries({ queryKey: USERS_KEY }),
        invalidateDashboard(queryClient), // activeUsers
      ]),
  });
}

export function useUpdateUser() {
  const queryClient = useQueryClient();
  return useMutation({
    gcTime: 0, // variables may carry a new password
    mutationFn: async ({ id, patch }: { id: string; patch: UpdateUserInput }) =>
      (await api.patch<{ user: UserResponse }>(`/api/users/${encodeURIComponent(id)}`, patch)).data
        .user,
    onSuccess: (user) =>
      Promise.all([
        queryClient.invalidateQueries({ queryKey: USERS_KEY }),
        invalidateDashboard(queryClient),
        // Editing yourself changes the name shown in the header/sidebar.
        queryClient.getQueryData<UserResponse>(ME_KEY)?.id === user.id
          ? queryClient.invalidateQueries({ queryKey: ME_KEY })
          : Promise.resolve(),
      ]),
  });
}
