'use client';

import { keepPreviousData, useQuery, type QueryClient } from '@tanstack/react-query';
import type { GlobalDashboard } from '@vitalspulse/shared';
import { api } from '@/lib/api';

export const DASHBOARD_PERIODS = [7, 30, 90] as const;
export type DashboardPeriod = (typeof DASHBOARD_PERIODS)[number];
export const DEFAULT_DASHBOARD_PERIOD: DashboardPeriod = 30;

export function parseDashboardPeriod(raw: string | null | undefined): DashboardPeriod {
  const n = raw && /^\d+$/.test(raw) ? Number(raw) : NaN;
  return (DASHBOARD_PERIODS as readonly number[]).includes(n)
    ? (n as DashboardPeriod)
    : DEFAULT_DASHBOARD_PERIOD;
}

export const DASHBOARD_KEY = ['dashboard'] as const;
export const dashboardGlobalKey = (days: number) => [...DASHBOARD_KEY, 'global', days] as const;

/** Call after any mutation that changes project/item/run counts (projects, items, manual runs). */
export function invalidateDashboard(queryClient: QueryClient) {
  return queryClient.invalidateQueries({ queryKey: DASHBOARD_KEY });
}

/** GET /api/dashboard/global?days=N (the API returns the object unwrapped). */
export function useGlobalDashboard(days: number) {
  return useQuery({
    queryKey: dashboardGlobalKey(days),
    queryFn: async () =>
      (await api.get<GlobalDashboard>('/api/dashboard/global', { params: { days } })).data,
    placeholderData: keepPreviousData,
    refetchOnWindowFocus: false,
  });
}
