'use client';

import { keepPreviousData, useQuery } from '@tanstack/react-query';
import type { GlobalDashboard } from '@vitalspulse/shared';
import { api } from '@/lib/api';

export const DASHBOARD_PERIODS = [7, 30, 90] as const;
export type DashboardPeriod = (typeof DASHBOARD_PERIODS)[number];
export const DEFAULT_DASHBOARD_PERIOD: DashboardPeriod = 30;

export function parseDashboardPeriod(raw: string | null | undefined): DashboardPeriod {
  const n = Number(raw);
  return (DASHBOARD_PERIODS as readonly number[]).includes(n)
    ? (n as DashboardPeriod)
    : DEFAULT_DASHBOARD_PERIOD;
}

export const dashboardGlobalKey = (days: number) => ['dashboard', 'global', days] as const;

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
