import type { RunStrategy, TriggerType } from '@vitalspulse/shared';

/** Google PSI free quota per API key (spec §4.1). */
export const PSI_DAILY_LIMIT = 25000;

/**
 * usage_logs.actionName convention for PageSpeed calls (source PAGESPEED_API):
 *   `runPagespeed:<strategy>:<trigger>`  e.g. `runPagespeed:mobile:CRON`, `runPagespeed:desktop:MANUAL`
 * (strategy lowercase, trigger = TriggerType). /api/usage derives the CRON vs MANUAL split from
 * the third segment, so every PSI call logger (T05) MUST build the name with this function.
 * MCP calls use the tool name as actionName instead.
 */
export function runPagespeedAction(strategy: RunStrategy, trigger: TriggerType): string {
  return `runPagespeed:${strategy.toLowerCase()}:${trigger}`;
}
