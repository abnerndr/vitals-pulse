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

export const itemStatusSchema = z.enum(['SUCCESS', 'ERROR', 'RUNNING']);
export type ItemStatus = z.infer<typeof itemStatusSchema>;

export const usageSourceSchema = z.enum(['PAGESPEED_API', 'MCP_TOOL']);
export type UsageSource = z.infer<typeof usageSourceSchema>;
