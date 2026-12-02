import { z } from 'zod';
import { idSchema } from './common.js';

const dateTime = z.string();
const count = z.number().int().min(0);

/** Sidebar / list entry: GET /api/projects. */
export const projectSummarySchema = z.object({
  id: idSchema,
  name: z.string(),
  slug: z.string(),
  description: z.string().nullable(),
  itemsCount: count,
  /** Mean performanceScore of each item's latest SUCCESS run (rounded), null when none. */
  lastPerformanceAvg: z.number().int().min(0).max(100).nullable(),
  createdAt: dateTime,
});
export type ProjectSummary = z.infer<typeof projectSummarySchema>;

/** Detail returned by POST/GET/PATCH /api/projects[/:slug]. */
export const projectDetailSchema = projectSummarySchema.extend({
  createdById: idSchema,
  updatedAt: dateTime,
});
export type ProjectDetail = z.infer<typeof projectDetailSchema>;

export const globalDashboardSchema = z.object({
  projectsCount: count,
  itemsCount: count,
  activeItemsCount: count,
  runs: z.object({ total: count, success: count, error: count }),
  psiUsage: z.object({ today: count, month: count, dailyLimit: z.number().int() }),
  mcpCalls: z.object({ today: count, month: count }),
  series: z.array(z.object({ date: z.string(), runs: count, errors: count, mcpCalls: count })),
  projects: z.array(
    z.object({
      slug: z.string(),
      name: z.string(),
      itemsCount: count,
      lastPerformanceAvg: z.number().int().nullable(),
    }),
  ),
  /** ADMIN only (R5): omitted for MEMBER. */
  activeUsers: count.optional(),
});
export type GlobalDashboard = z.infer<typeof globalDashboardSchema>;

export const usageResponseSchema = z.object({
  psi: z.object({
    total: count,
    success: count,
    errors: count,
    rateLimited: count,
    byTrigger: z.object({ CRON: count, MANUAL: count }),
    byDay: z.array(
      z.object({
        date: z.string(),
        total: count,
        success: count,
        errors: count,
        rateLimited: count,
      }),
    ),
  }),
  mcp: z.object({
    total: count,
    byTool: z.array(z.object({ actionName: z.string(), count })),
    byProject: z.array(z.object({ projectSlug: z.string(), count })),
    byToken: z.array(
      z.object({ tokenId: idSchema, tokenName: z.string(), tokenPrefix: z.string(), count }),
    ),
  }),
  dailyLimit: z.number().int(),
  today: count,
});
export type UsageResponse = z.infer<typeof usageResponseSchema>;
