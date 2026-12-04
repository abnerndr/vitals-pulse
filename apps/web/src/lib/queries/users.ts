'use client';

import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import type {
  CreateInvitationInput,
  CreateUserInput,
  OrganizationResponse,
  UpdateUserInput,
  UserResponse,
} from '@vitalspulse/shared';
import { api } from '@/lib/api';
import { ME_KEY } from '@/lib/queries/auth';
import { invalidateDashboard } from '@/lib/queries/dashboard';

export const USERS_KEY = ['users'] as const;

export interface InvitationResponse {
  id: string;
  email: string;
  joinOrganization: boolean;
  expiresAt: string;
  createdAt: string;
  organization: OrganizationResponse | null;
  invitedBy: { id: string; name: string };
}

export interface OrganizationListItem extends OrganizationResponse {
  usersCount: number;
  projectsCount: number;
  createdAt: string;
}

/** GET /api/users. Members receive only their organization; ADMIN receives every organization. */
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

export const INVITATIONS_KEY = ['invitations'] as const;

export function useInvitations() {
  return useQuery({
    queryKey: INVITATIONS_KEY,
    queryFn: async () =>
      (await api.get<{ invitations: InvitationResponse[] }>('/api/invitations')).data.invitations,
  });
}

export function useCreateInvitation() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async (input: CreateInvitationInput) =>
      (await api.post<{ invitation: InvitationResponse; token: string }>('/api/invitations', input))
        .data,
    onSuccess: () => queryClient.invalidateQueries({ queryKey: INVITATIONS_KEY }),
  });
}

export function useOrganizations(enabled: boolean) {
  return useQuery({
    enabled,
    queryKey: ['organizations'],
    queryFn: async () =>
      (await api.get<{ organizations: OrganizationListItem[] }>('/api/organizations')).data
        .organizations,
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
