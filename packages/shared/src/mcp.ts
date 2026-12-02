import { z } from 'zod';
import { idSchema, httpUrlSchema } from './common.js';
import { metricsStrategySchema, periodFields, periodSchema, refineCustomPeriod } from './period.js';

const projectScope = {
  projectName: z.string().trim().min(1).max(80).optional(),
  projectSlug: z.string().trim().min(1).max(80).optional(),
};

const hasItemRef = (v: { itemId?: string | undefined; url?: string | undefined }) =>
  v.itemId !== undefined || v.url !== undefined;
// A factory, not a shared object: zod's .refine() normalizes (mutates) the params it receives.
const itemRefIssue = () => ({ message: 'Informe itemId ou url', path: ['itemId'] });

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
  .refine(hasItemRef, itemRefIssue());
export type GetItemHistoryArgs = z.infer<typeof getItemHistoryArgsSchema>;

export const WEB_VITALS = ['LCP', 'INP', 'CLS', 'FCP', 'TTFB'] as const;
export const webVitalSchema = z.enum(WEB_VITALS);

const dateRangeSchema = z
  .object({ startDate: periodFields.startDate.unwrap(), endDate: periodFields.endDate.unwrap() })
  .refine((r) => Date.parse(r.startDate) <= Date.parse(r.endDate), {
    message: 'startDate deve ser anterior ou igual a endDate',
    path: ['endDate'],
  });

export const COMPARE_MODES = ['strategies', 'periods'] as const;

/**
 * One flat object (no root oneOf/anyOf: LLM tool APIs reject those), rules enforced per mode:
 * - "strategies": Mobile vs Desktop of one URL; itemId or url required; period/startDate/endDate.
 * - "periods": two date ranges, `baseline` and `current` required. itemId/url optional: omitting
 *   both means a project-wide comparison (spec 4.2, tool 4); otherwise scoped to that item.
 */
export const compareArgsSchema = z
  .object({
    mode: z.enum(COMPARE_MODES),
    ...projectScope,
    itemId: idSchema.optional(),
    url: httpUrlSchema.optional(),
    ...periodArgs,
    strategy: metricsStrategySchema.default('all'),
    baseline: dateRangeSchema.optional(),
    current: dateRangeSchema.optional(),
  })
  .superRefine((v, ctx) => {
    if (v.mode === 'strategies') {
      refineCustomPeriod(v, ctx);
      if (!hasItemRef(v)) ctx.addIssue({ code: 'custom', ...itemRefIssue() });
      return;
    }
    for (const key of ['baseline', 'current'] as const) {
      if (!v[key]) {
        ctx.addIssue({
          code: 'custom',
          path: [key],
          message: `Informe ${key} ({ startDate, endDate }) no modo periods`,
        });
      }
    }
  });
export type CompareArgs = z.infer<typeof compareArgsSchema>;
