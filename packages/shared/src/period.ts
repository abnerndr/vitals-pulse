import { z } from 'zod';
import { idSchema } from './common.js';

export const PERIODS = ['7d', '30d', '90d', '180d', '365d', 'custom'] as const;
export const periodSchema = z.enum(PERIODS);
export type Period = z.infer<typeof periodSchema>;

const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/;

/** Real calendar date, YYYY-MM-DD only. */
export const isoDateOnlySchema = z.string().refine(
  (value) => {
    if (!ISO_DATE.test(value)) return false;
    const d = new Date(`${value}T00:00:00Z`);
    return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === value;
  },
  { message: 'Use uma data ISO (YYYY-MM-DD)' },
);

/** ISO date (YYYY-MM-DD, must be a real calendar date) or full ISO datetime. */
export const isoDateSchema = z
  .string()
  .refine(
    (value) =>
      ISO_DATE.test(value)
        ? isoDateOnlySchema.safeParse(value).success
        : z.iso.datetime({ offset: true }).safeParse(value).success,
    { message: 'Use uma data ISO (YYYY-MM-DD) ou data/hora ISO' },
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
      message: 'startDate é obrigatório no período custom',
    });
  }
  if (!value.endDate) {
    ctx.addIssue({
      code: 'custom',
      path: ['endDate'],
      message: 'endDate é obrigatório no período custom',
    });
  }
  if (value.startDate && value.endDate && Date.parse(value.startDate) > Date.parse(value.endDate)) {
    ctx.addIssue({
      code: 'custom',
      path: ['endDate'],
      message: 'startDate deve ser anterior ou igual a endDate',
    });
  }
}

export const periodFilterSchema = z.object(periodFields).superRefine(refineCustomPeriod);
export type PeriodFilter = z.infer<typeof periodFilterSchema>;

/** Strategy filter of run lists and MCP tools ("all" lists both, never averaged together). */
export const metricsStrategySchema = z.enum(['mobile', 'desktop', 'all']);
export type MetricsStrategy = z.infer<typeof metricsStrategySchema>;

/** Strategy of aggregated scores: Mobile and Desktop are never averaged together (as in PageSpeed). */
export const scoreStrategySchema = z.enum(['mobile', 'desktop']);
export type ScoreStrategy = z.infer<typeof scoreStrategySchema>;

export const metricsQuerySchema = z
  .object({
    ...periodFields,
    period: periodSchema.default('30d'),
    // Old links may still carry ?strategy=all: they fall back to Mobile.
    strategy: z
      .preprocess((v) => (v === 'all' ? 'mobile' : v), scoreStrategySchema)
      .default('mobile'),
    itemId: idSchema.optional(),
  })
  .superRefine(refineCustomPeriod);
export type MetricsQuery = z.infer<typeof metricsQuerySchema>;
