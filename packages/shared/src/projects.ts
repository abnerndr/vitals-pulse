import { z } from 'zod';

const nameSchema = z.string().trim().min(2).max(80);
const descriptionSchema = z.string().trim().max(500);

export const createProjectSchema = z.object({
  name: nameSchema,
  description: descriptionSchema.optional(),
});
export type CreateProjectInput = z.infer<typeof createProjectSchema>;

export const updateProjectSchema = z
  .object({
    name: nameSchema.optional(),
    description: descriptionSchema.nullable().optional(),
  })
  .refine((v) => Object.keys(v).length > 0, { message: 'At least one field is required' });
export type UpdateProjectInput = z.infer<typeof updateProjectSchema>;

/** Optional `days` window shared by /api/dashboard/global and /api/usage. */
export const DEFAULT_STATS_DAYS = 30;
export const MAX_STATS_DAYS = 365;
export const statsQuerySchema = z.object({
  days: z.coerce.number().int().min(1).max(MAX_STATS_DAYS).default(DEFAULT_STATS_DAYS),
});
export type StatsQuery = z.infer<typeof statsQuerySchema>;
