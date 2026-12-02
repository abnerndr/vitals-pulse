import { z } from 'zod';
import { idSchema, httpUrlSchema } from './common.js';
import { metricsStrategySchema, periodFields, periodSchema, refineCustomPeriod } from './period.js';

const projectScope = {
  projectName: z.string().trim().min(1).max(80).optional(),
  projectSlug: z.string().trim().min(1).max(80).optional(),
};

const hasItemRef = (v: { itemId?: string | undefined; url?: string | undefined }) =>
  v.itemId !== undefined || v.url !== undefined;
const itemRefIssue = { message: 'Provide itemId or url', path: ['itemId'] };

const periodArgs = {
  period: periodSchema.default('30d'),
  startDate: periodFields.startDate,
  endDate: periodFields.endDate,
};

export const getProjectSummaryArgsSchema = z
  .object({ ...projectScope, ...periodArgs, strategy: metricsStrategySchema.default('all') })
  .superRefine(refineCustomPeriod);
export type GetProjectSummaryArgs = z.infer<typeof getProjectSummaryArgsSchema>;

export const listProjectItemsArgsSchema = z.object({ ...projectScope });
export type ListProjectItemsArgs = z.infer<typeof listProjectItemsArgsSchema>;

export const getItemHistoryArgsSchema = z
  .object({
    ...projectScope,
    itemId: idSchema.optional(),
    url: httpUrlSchema.optional(),
    ...periodArgs,
    strategy: metricsStrategySchema.default('all'),
  })
  .superRefine(refineCustomPeriod)
  .refine(hasItemRef, itemRefIssue);
export type GetItemHistoryArgs = z.infer<typeof getItemHistoryArgsSchema>;

export const WEB_VITALS = ['LCP', 'INP', 'CLS', 'FCP', 'TTFB'] as const;
export const webVitalSchema = z.enum(WEB_VITALS);

const dateRangeSchema = z
  .object({ startDate: periodFields.startDate.unwrap(), endDate: periodFields.endDate.unwrap() })
  .refine((r) => Date.parse(r.startDate) <= Date.parse(r.endDate), {
    message: 'startDate must be on or before endDate',
    path: ['endDate'],
  });

/**
 * Either compare Mobile vs Desktop of one URL (mode "strategies", itemId or url required) or two
 * date ranges (mode "periods"). In "periods" mode itemId/url are optional: omitting both means a
 * project-wide comparison (spec 4.2, tool 4).
 */
export const compareArgsSchema = z.discriminatedUnion('mode', [
  z
    .object({
      mode: z.literal('strategies'),
      ...projectScope,
      itemId: idSchema.optional(),
      url: httpUrlSchema.optional(),
      ...periodArgs,
    })
    .superRefine(refineCustomPeriod)
    .refine((v) => v.itemId !== undefined || v.url !== undefined, {
      message: 'Provide itemId or url',
      path: ['itemId'],
    }),
  z.object({
    mode: z.literal('periods'),
    ...projectScope,
    itemId: idSchema.optional(),
    url: httpUrlSchema.optional(),
    strategy: metricsStrategySchema.default('all'),
    baseline: dateRangeSchema,
    current: dateRangeSchema,
  }),
]);
export type CompareArgs = z.infer<typeof compareArgsSchema>;
