'use client';

import { keepPreviousData, useQuery } from '@tanstack/react-query';
import type { UsageResponse } from '@vitalspulse/shared';
import { api } from '@/lib/api';

export const USAGE_KEY = ['usage'] as const;

/** GET /api/usage?days=N (ADMIN only; the API returns the object unwrapped). */
export function useUsage(days: number, enabled = true) {
  return useQuery({
    enabled,
    queryKey: [...USAGE_KEY, days] as const,
    queryFn: async () => (await api.get<UsageResponse>('/api/usage', { params: { days } })).data,
    placeholderData: keepPreviousData,
    refetchOnWindowFocus: false,
  });
}
