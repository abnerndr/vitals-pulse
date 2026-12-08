import { z } from 'zod';
import { idSchema } from './common.js';
import { fieldScopeSchema } from './enums.js';
import { itemResponseSchema, runResponseSchema } from './responses.js';

const dateTime = z.string();
const score = z.number().int().min(0).max(100).nullable();

/** Latest run of one strategy shown on an item row (gauges + status). */
export const itemLatestRunSchema = z.object({
  status: z.enum(['SUCCESS', 'ERROR']),
  performanceScore: score,
  accessibilityScore: score,
  bestPracticesScore: score,
  seoScore: score,
  /** Lab (Lighthouse) metrics of the median sample. */
  lcpMs: z.number().nullable(),
  cls: z.number().nullable(),
  fcpMs: z.number().nullable(),
  tbtMs: z.number().nullable(),
  speedIndexMs: z.number().nullable(),
  /** Field (CrUX, 28 days) metrics; scope URL = this page, ORIGIN = whole site, null = none. */
  fieldScope: fieldScopeSchema.nullable(),
  fieldLcpMs: z.number().nullable(),
  fieldInpMs: z.number().nullable(),
  fieldCls: z.number().nullable(),
  fieldFcpMs: z.number().nullable(),
  fieldTtfbMs: z.number().nullable(),
  /** PSI executions behind this run (the stored scores are the median one). */
  sampleCount: z.number().int().min(1),
  /** Lowest and highest performance score among the samples; null with fewer than 2 scored samples. */
  performanceRange: z.object({ min: z.number(), max: z.number() }).nullable(),
  /** Cron tick this run belongs to (null for manual runs and older runs). */
  scheduledFor: dateTime.nullable(),
  executedAt: dateTime,
});
export type ItemLatestRun = z.infer<typeof itemLatestRunSchema>;

/** Item fields + latest run per strategy (null when never run). */
export const itemWithRunsSchema = itemResponseSchema.extend({
  latestRuns: z.object({
    MOBILE: itemLatestRunSchema.nullable(),
    DESKTOP: itemLatestRunSchema.nullable(),
  }),
});
export type ItemWithRuns = z.infer<typeof itemWithRunsSchema>;

/** Response of GET /api/items/:id/runs. */
export const itemRunsResponseSchema = z.object({ runs: z.array(runResponseSchema) });
export type ItemRunsResponse = z.infer<typeof itemRunsResponseSchema>;

/** Response of POST /api/items/:id/run (202). */
export const manualRunResponseSchema = z.object({ status: z.literal('QUEUED') });
export type ManualRunResponse = z.infer<typeof manualRunResponseSchema>;

const avg = z.number().nullable();

/**
 * Lab (Lighthouse) averages over SUCCESS runs of one strategy; scores are 0-100 (decimals), times
 * in ms, cls unitless.
 */
export const metricsAveragesSchema = z.object({
  performance: avg,
  accessibility: avg,
  bestPractices: avg,
  seo: avg,
  lcpMs: avg,
  cls: avg,
  fcpMs: avg,
  tbtMs: avg,
  speedIndexMs: avg,
});
export type MetricsAverages = z.infer<typeof metricsAveragesSchema>;

/**
 * Field (CrUX, real users over 28 days) averages. `scope` says what they describe: URL (only runs
 * with data for the page itself) or ORIGIN (whole site, each origin counted once); never both.
 */
export const fieldAveragesSchema = z.object({
  scope: fieldScopeSchema.nullable(),
  lcpMs: avg,
  inpMs: avg,
  cls: avg,
  fcpMs: avg,
  ttfbMs: avg,
});
export type FieldAverages = z.infer<typeof fieldAveragesSchema>;

export const fieldDeltaSchema = fieldAveragesSchema.omit({ scope: true });
export type FieldDelta = z.infer<typeof fieldDeltaSchema>;

export const metricsGranularitySchema = z.enum(['day', 'week', 'month']);
export type MetricsGranularity = z.infer<typeof metricsGranularitySchema>;

export const metricsSeriesPointSchema = z.object({
  /** Bucket start, YYYY-MM-DD (America/Sao_Paulo). */
  bucket: z.string(),
  performance: avg,
  accessibility: avg,
  bestPractices: avg,
  seo: avg,
  lcpMs: avg,
  cls: avg,
});
export type MetricsSeriesPoint = z.infer<typeof metricsSeriesPointSchema>;

export const metricsByItemSchema = z.object({
  itemId: idSchema,
  label: z.string(),
  url: z.string(),
  performance: avg,
  lcpMs: avg,
  cls: avg,
  tbtMs: avg,
  runsCount: z.number().int().min(0),
});
export type MetricsByItem = z.infer<typeof metricsByItemSchema>;

/** Response of GET /api/projects/:slug/metrics (also reused by the MCP server). */
export const projectMetricsSchema = z.object({
  range: z.object({
    start: dateTime,
    end: dateTime,
    previousStart: dateTime,
    previousEnd: dateTime,
  }),
  /** Lab averages of the selected strategy. */
  current: metricsAveragesSchema,
  /** Same averages plus how many SUCCESS runs they come from. */
  previous: metricsAveragesSchema.extend({ runsCount: z.number().int().min(0) }),
  /** current - previous, null when either side is null. */
  delta: metricsAveragesSchema,
  runsCount: z.number().int().min(0),
  /** Field (CrUX) averages of the selected strategy; runsCount = runs whose field data was used. */
  field: z.object({
    current: fieldAveragesSchema,
    previous: fieldAveragesSchema.extend({ runsCount: z.number().int().min(0) }),
    /** current - previous; null when either side is null or the scopes differ. */
    delta: fieldDeltaSchema,
    runsCount: z.number().int().min(0),
  }),
  granularity: metricsGranularitySchema,
  series: z.array(metricsSeriesPointSchema),
  byItem: z.array(metricsByItemSchema),
});
export type ProjectMetrics = z.infer<typeof projectMetricsSchema>;

/** Response of GET /api/cron/preview. */
export const cronPreviewSchema = z.object({
  valid: z.literal(true),
  summary: z.string(),
  nextRuns: z.array(z.string()),
});
export type CronPreview = z.infer<typeof cronPreviewSchema>;

export const cronPreviewQuerySchema = z.object({
  expression: z.string().trim().min(1),
  timezone: z.string().trim().optional(),
});
