'use client';

import { useEffect, useRef, useState } from 'react';
import {
  keepPreviousData,
  useMutation,
  useMutationState,
  useQuery,
  useQueryClient,
  type QueryClient,
} from '@tanstack/react-query';
import { toast } from 'sonner';
import type {
  CreateItemInput,
  CronPreview,
  ItemResponse,
  ItemRunsResponse,
  ItemWithRuns,
  MetricsStrategy,
  UpdateItemInput,
} from '@vitalspulse/shared';
import { api, isApiError, normalizeError } from '@/lib/api';
import { invalidateDashboard } from '@/lib/queries/dashboard';
import { isInFlight, PROJECTS_KEY, projectItemsKey, projectKey } from '@/lib/queries/projects';

/** Invalidates everything that depends on the project's items/runs (detail, items, metrics, sidebar, dashboard). */
function invalidateProjectData(queryClient: QueryClient, slug: string) {
  return Promise.all([
    queryClient.invalidateQueries({ queryKey: projectKey(slug) }),
    queryClient.invalidateQueries({ queryKey: PROJECTS_KEY }),
    invalidateDashboard(queryClient),
  ]);
}

export function useCreateItem(slug: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async (input: CreateItemInput) =>
      (
        await api.post<{ item: ItemResponse }>(
          `/api/projects/${encodeURIComponent(slug)}/items`,
          input,
        )
      ).data.item,
    onSuccess: () => invalidateProjectData(queryClient, slug),
  });
}

export function useUpdateItem(slug: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async ({ id, patch }: { id: string; patch: UpdateItemInput }) =>
      (await api.patch<{ item: ItemResponse }>(`/api/items/${id}`, patch)).data.item,
    onSuccess: () => invalidateProjectData(queryClient, slug),
  });
}

export function useDeleteItem(slug: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async (id: string) => {
      await api.delete(`/api/items/${id}`);
    },
    onSuccess: (_data, id) => {
      queryClient.removeQueries({ queryKey: itemRunsKeyPrefix(id) });
      return invalidateProjectData(queryClient, slug);
    },
  });
}

export const TOGGLE_MUTATION_KEY = ['toggle-item'] as const;

/** Active/paused switch. The optimistic value lives in the mutation variables (see usePendingToggles):
 *  the cache is never edited, so polling cannot flicker it and an error needs no rollback. */
export function useToggleItem(slug: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationKey: TOGGLE_MUTATION_KEY,
    mutationFn: async ({ id, isActive }: { id: string; isActive: boolean }) =>
      (await api.patch<{ item: ItemResponse }>(`/api/items/${id}`, { isActive })).data.item,
    onError: (error) => {
      toast.error(normalizeError(error).message || 'Não foi possível alterar o status');
    },
    onSettled: () => invalidateProjectData(queryClient, slug),
  });
}

/** id -> isActive for toggles still in flight; the UI shows these over the cached items. */
export function usePendingToggles(): Map<string, boolean> {
  const pending = useMutationState({
    filters: { mutationKey: TOGGLE_MUTATION_KEY, status: 'pending' },
    select: (m) => m.state.variables as { id: string; isActive: boolean },
  });
  return new Map(pending.map((v) => [v.id, v.isActive]));
}

/**
 * POST /api/items/:id/run: the item shows "Na fila" right away (a running item stays RUNNING);
 * polling takes over from there. Repeated clicks reuse the waiting run (still 202).
 */
export function useRunItem(slug: string) {
  const queryClient = useQueryClient();
  const key = projectItemsKey(slug);
  return useMutation({
    mutationFn: async (id: string) => {
      await api.post(`/api/items/${id}/run`);
    },
    onMutate: async (id) => {
      // An in-flight items fetch started before the click would land after this and restore the
      // old status: cancel it first.
      await queryClient.cancelQueries({ queryKey: key });
      const previous = queryClient.getQueryData<ItemWithRuns[]>(key);
      queryClient.setQueryData<ItemWithRuns[]>(key, (old) =>
        old?.map((i) =>
          i.id === id && i.lastStatus !== 'RUNNING' ? { ...i, lastStatus: 'QUEUED' } : i,
        ),
      );
      return { previous };
    },
    onSuccess: () => {
      toast.info('Coleta na fila. Ela roda assim que o site estiver livre.');
    },
    onError: (error, _id, context) => {
      if (context?.previous) queryClient.setQueryData(key, context.previous);
      toast.error(normalizeError(error).message || 'Não foi possível iniciar a coleta');
    },
    onSettled: () => queryClient.invalidateQueries({ queryKey: key }),
  });
}

/**
 * Watches the items list: when an item goes QUEUED/RUNNING -> SUCCESS/ERROR it toasts and invalidates the
 * metrics/dashboard/sidebar so the overview reflects the new run. Mounted once, at the project level
 * (the Items tab can be unmounted while a run finishes).
 */
export function useRunCompletionWatcher(slug: string, items: ItemWithRuns[] | undefined) {
  const queryClient = useQueryClient();
  // id -> lastRunAt seen when the item was first observed QUEUED/RUNNING. A run is only finished once
  // the item has nothing in flight AND lastRunAt moved (a stale refetch of the old state changes
  // neither). Several queued collections in a row toast once, when the last one ends.
  const running = useRef<Map<string, string | null>>(new Map());
  useEffect(() => {
    if (!items) return;
    const finished: ItemWithRuns[] = [];
    const ids = new Set(items.map((i) => i.id));
    for (const id of running.current.keys()) if (!ids.has(id)) running.current.delete(id);
    for (const item of items) {
      if (isInFlight(item.lastStatus)) {
        if (!running.current.has(item.id)) running.current.set(item.id, item.lastRunAt);
      } else if (running.current.has(item.id) && running.current.get(item.id) !== item.lastRunAt) {
        running.current.delete(item.id);
        finished.push(item);
      }
    }
    if (finished.length === 0) return;
    for (const item of finished) {
      if (item.lastStatus === 'ERROR') {
        toast.error(`A coleta de "${item.label}" falhou. Veja o histórico para detalhes.`);
      } else {
        toast.success(`Coleta de "${item.label}" concluída.`);
      }
      void queryClient.invalidateQueries({ queryKey: itemRunsKeyPrefix(item.id) });
    }
    void queryClient.invalidateQueries({ queryKey: [...projectKey(slug), 'metrics'] });
    void queryClient.invalidateQueries({ queryKey: PROJECTS_KEY });
    void invalidateDashboard(queryClient);
  }, [items, slug, queryClient]);
}

export const itemRunsKeyPrefix = (itemId: string) => ['item', itemId, 'runs'] as const;

export type RunsPeriod = '7d' | '30d' | '90d';

/** GET /api/items/:id/runs (newest first, with Lighthouse opportunities). */
export function useItemRuns(
  itemId: string | null,
  filters: { period: RunsPeriod; strategy: MetricsStrategy },
) {
  return useQuery({
    enabled: itemId !== null,
    queryKey: [...itemRunsKeyPrefix(itemId ?? ''), filters] as const,
    queryFn: async () =>
      (
        await api.get<ItemRunsResponse>(`/api/items/${itemId}/runs`, {
          params: { ...filters, limit: 100 },
        })
      ).data.runs,
    placeholderData: keepPreviousData,
  });
}

export function useDebouncedValue<T>(value: T, delayMs: number): T {
  const [debounced, setDebounced] = useState(value);
  useEffect(() => {
    const t = setTimeout(() => setDebounced(value), delayMs);
    return () => clearTimeout(t);
  }, [value, delayMs]);
  return debounced;
}

/** GET /api/cron/preview: summary + next 3 runs; a 400 carries the backend validation message. */
export function useCronPreview(expression: string, timezone: string) {
  return useQuery({
    enabled: expression.trim() !== '',
    queryKey: ['cron-preview', expression, timezone] as const,
    queryFn: async () =>
      (await api.get<CronPreview>('/api/cron/preview', { params: { expression, timezone } })).data,
    staleTime: 5 * 60_000,
    retry: false,
  });
}

/** Message to show for a failed preview request; validation errors come from the backend. */
export function previewErrorMessage(error: unknown): string {
  const err = normalizeError(error);
  return isApiError(err) && err.status === 400 ? err.message : 'Não foi possível gerar a prévia.';
}
