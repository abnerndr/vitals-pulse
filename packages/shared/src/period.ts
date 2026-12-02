import { z } from 'zod';
import { idSchema } from './common.js';

export const PERIODS = ['7d', '30d', '90d', '180d', '365d', 'custom'] as const;
export const periodSchema = z.enum(PERIODS);
export type Period = z.infer<typeof periodSchema>;

const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/;

/** ISO date (YYYY-MM-DD, must be a real calendar date) or full ISO datetime. */
export const isoDateSchema = z.string().refine(
  (value) => {
    if (ISO_DATE.test(value)) {
      const d = new Date(`${value}T00:00:00Z`);
      return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === value;
    }
    return z.iso.datetime({ offset: true }).safeParse(value).success;
  },
  { message: 'Expected an ISO date (YYYY-MM-DD) or ISO datetime' },
);

export const periodFields = {
  period: periodSchema,
  startDate: isoDateSchema.optional(),
  endDate: isoDateSchema.optional(),
};

/** Shared refinement: `custom` requires startDate <= endDate. Reusable on any object with period fields. */
export function refineCustomPeriod(
  value: { period: Period; startDate?: string | undefined; endDate?: string | undefined },
  ctx: z.RefinementCtx,
): void {
  if (value.period !== 'custom') return;
  if (!value.startDate) {
    ctx.addIssue({
      code: 'custom',
      path: ['startDate'],
      message: 'startDate is required for custom period',
    });
  }
  if (!value.endDate) {
    ctx.addIssue({
      code: 'custom',
      path: ['endDate'],
      message: 'endDate is required for custom period',
    });
  }
  if (value.startDate && value.endDate && Date.parse(value.startDate) > Date.parse(value.endDate)) {
    ctx.addIssue({
      code: 'custom',
      path: ['endDate'],
      message: 'startDate must be on or before endDate',
    });
  }
}

export const periodFilterSchema = z.object(periodFields).superRefine(refineCustomPeriod);
export type PeriodFilter = z.infer<typeof periodFilterSchema>;

export const metricsStrategySchema = z.enum(['mobile', 'desktop', 'all']);
export type MetricsStrategy = z.infer<typeof metricsStrategySchema>;

export const metricsQuerySchema = z
  .object({
    ...periodFields,
    period: periodSchema.default('30d'),
    strategy: metricsStrategySchema.default('all'),
    itemId: idSchema.optional(),
  })
  .superRefine(refineCustomPeriod);
export type MetricsQuery = z.infer<typeof metricsQuerySchema>;
