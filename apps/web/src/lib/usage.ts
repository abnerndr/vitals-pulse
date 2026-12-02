import type { UsageResponse } from '@vitalspulse/shared';

/**
 * `errors` already includes the 429s (success = false), so the stacked bars split them:
 * success + otherErrors + rateLimited = total.
 */
export function psiDaySeries(byDay: UsageResponse['psi']['byDay']) {
  return byDay.map((d) => ({
    date: d.date,
    success: d.success,
    rateLimited: d.rateLimited,
    otherErrors: Math.max(0, d.errors - d.rateLimited),
  }));
}

/** success / total as a 0-1 ratio; null when there were no calls (renders as "—"). */
export function successRatio(psi: Pick<UsageResponse['psi'], 'total' | 'success'>): number | null {
  return psi.total > 0 ? psi.success / psi.total : null;
}
