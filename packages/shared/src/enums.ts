import { z } from 'zod';

export const roleSchema = z.enum(['ADMIN', 'MEMBER']);
export type Role = z.infer<typeof roleSchema>;

export const strategySchema = z.enum(['MOBILE', 'DESKTOP', 'BOTH']);
export type Strategy = z.infer<typeof strategySchema>;

export const runStrategySchema = z.enum(['MOBILE', 'DESKTOP']);
export type RunStrategy = z.infer<typeof runStrategySchema>;

export const triggerTypeSchema = z.enum(['CRON', 'MANUAL']);
export type TriggerType = z.infer<typeof triggerTypeSchema>;

export const runStatusSchema = z.enum(['SUCCESS', 'ERROR']);
export type RunStatus = z.infer<typeof runStatusSchema>;

export const itemStatusSchema = z.enum(['SUCCESS', 'ERROR', 'RUNNING', 'QUEUED']);
export type ItemStatus = z.infer<typeof itemStatusSchema>;

/** Whether field (CrUX) data describes the URL itself or its whole origin. */
export const fieldScopeSchema = z.enum(['URL', 'ORIGIN']);
export type FieldScope = z.infer<typeof fieldScopeSchema>;

export const usageSourceSchema = z.enum(['PAGESPEED_API', 'MCP_TOOL']);
export type UsageSource = z.infer<typeof usageSourceSchema>;
