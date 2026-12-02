import { z } from 'zod';
import { DEFAULT_TIMEZONE, httpUrlSchema, timezoneSchema } from './common.js';
import { cronExpressionSchema } from './cron.js';
import { strategySchema } from './enums.js';

export const createItemSchema = z.object({
  label: z.string().trim().min(1).max(120),
  url: httpUrlSchema,
  strategy: strategySchema,
  cronExpression: cronExpressionSchema,
  timezone: timezoneSchema.default(DEFAULT_TIMEZONE),
  isActive: z.boolean().default(true),
});
export type CreateItemInput = z.infer<typeof createItemSchema>;

export const updateItemSchema = z
  .object({
    label: z.string().trim().min(1).max(120),
    url: httpUrlSchema,
    strategy: strategySchema,
    cronExpression: cronExpressionSchema,
    timezone: timezoneSchema,
    isActive: z.boolean(),
  })
  .partial()
  .refine((v) => Object.keys(v).length > 0, { message: 'At least one field is required' });
export type UpdateItemInput = z.infer<typeof updateItemSchema>;
