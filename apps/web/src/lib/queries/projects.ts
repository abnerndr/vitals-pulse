'use client';

import { keepPreviousData, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import type {
  CreateProjectInput,
  ItemWithRuns,
  ProjectDetail,
  ProjectMetrics,
  ProjectSummary,
  UpdateProjectInput,
} from '@vitalspulse/shared';
import { api } from '@/lib/api';
import { invalidateDashboard } from '@/lib/queries/dashboard';
import { metricsRequestParams, type ProjectFilters } from '@/lib/project-filters';

export const PROJECTS_KEY = ['projects'] as const;

export function useProjects() {
  return useQuery({
    queryKey: PROJECTS_KEY,
    queryFn: async () =>
      (await api.get<{ projects: ProjectSummary[] }>('/api/projects')).data.projects,
  });
}

export function useProject(slug: string, enabled = true) {
  return useQuery({
    enabled,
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
    onSuccess: (project) => {
      // A slug may be reused after a delete: never show another project's cached data.
      queryClient.removeQueries({ queryKey: projectKey(project.slug) });
      return Promise.all([
        queryClient.invalidateQueries({ queryKey: PROJECTS_KEY }),
        invalidateDashboard(queryClient),
      ]);
    },
  });
}

export const ITEMS_POLL_MS = 3000;

/** A collection is still to come for this item: waiting in the queue or running now. */
export const isInFlight = (status: ItemWithRuns['lastStatus']) =>
  status === 'QUEUED' || status === 'RUNNING';

export const projectKey = (slug: string) => ['project', slug] as const;
export const projectItemsKey = (slug: string) => [...projectKey(slug), 'items'] as const;
export const projectMetricsKey = (slug: string, filters: ProjectFilters) =>
  [...projectKey(slug), 'metrics', filters] as const;

/** GET /api/projects/:slug/items (items + latest run per strategy). */
export function useProjectItems(slug: string, enabled = true) {
  return useQuery({
    enabled,
    queryKey: projectItemsKey(slug),
    queryFn: async () =>
      (await api.get<{ items: ItemWithRuns[] }>(`/api/projects/${encodeURIComponent(slug)}/items`))
        .data.items,
    // Short polling only while some collection is queued or running (manual or cron); idle otherwise.
    refetchInterval: (query) =>
      query.state.data?.some((i) => isInFlight(i.lastStatus)) ? ITEMS_POLL_MS : false,
  });
}

/** GET /api/projects/:slug/metrics; keeps the previous data on screen while filters change. */
export function useProjectMetrics(slug: string, filters: ProjectFilters, enabled = true) {
  return useQuery({
    queryKey: projectMetricsKey(slug, filters),
    queryFn: async ({ signal }) =>
      (
        await api.get<ProjectMetrics>(`/api/projects/${encodeURIComponent(slug)}/metrics`, {
          params: metricsRequestParams(filters),
          signal,
        })
      ).data,
    placeholderData: keepPreviousData,
    refetchOnWindowFocus: false,
    enabled,
  });
}

export function useUpdateProject(slug: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async (input: UpdateProjectInput) =>
      (
        await api.patch<{ project: ProjectDetail }>(
          `/api/projects/${encodeURIComponent(slug)}`,
          input,
        )
      ).data.project,
    onSuccess: () =>
      Promise.all([
        queryClient.invalidateQueries({ queryKey: PROJECTS_KEY }),
        queryClient.invalidateQueries({ queryKey: projectKey(slug), exact: true }),
        invalidateDashboard(queryClient),
      ]),
  });
}

export function useDeleteProject(slug: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async () => {
      await api.delete(`/api/projects/${encodeURIComponent(slug)}`);
    },
    // The caller drops the cached detail/items/metrics once its observers are disabled
    // (ProjectView), so the page never refetches a 404 or shows stale data for a reused slug.
    onSuccess: () =>
      Promise.all([
        queryClient.invalidateQueries({ queryKey: PROJECTS_KEY }),
        invalidateDashboard(queryClient),
      ]),
  });
}
