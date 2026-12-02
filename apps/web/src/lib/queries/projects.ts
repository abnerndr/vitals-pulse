'use client';

import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import type { CreateProjectInput, ProjectDetail, ProjectSummary } from '@vitalspulse/shared';
import { api } from '@/lib/api';
import { invalidateDashboard } from '@/lib/queries/dashboard';

export const PROJECTS_KEY = ['projects'] as const;

export function useProjects() {
  return useQuery({
    queryKey: PROJECTS_KEY,
    queryFn: async () =>
      (await api.get<{ projects: ProjectSummary[] }>('/api/projects')).data.projects,
  });
}

export function useProject(slug: string) {
  return useQuery({
    queryKey: ['project', slug],
    queryFn: async () =>
      (await api.get<{ project: ProjectDetail }>(`/api/projects/${encodeURIComponent(slug)}`)).data
        .project,
  });
}

export function useCreateProject() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async (input: CreateProjectInput) =>
      (await api.post<{ project: ProjectDetail }>('/api/projects', input)).data.project,
    onSuccess: () =>
      Promise.all([
        queryClient.invalidateQueries({ queryKey: PROJECTS_KEY }),
        invalidateDashboard(queryClient),
      ]),
  });
}
