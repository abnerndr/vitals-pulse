import { z } from 'zod';
import { idSchema } from './common.js';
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
  lcpMs: z.number().nullable(),
  fieldInpMs: z.number().nullable(),
  cls: z.number().nullable(),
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

/** Averages over SUCCESS runs; scores are 0-100 (decimals), times in ms, cls unitless. */
export const metricsAveragesSchema = z.object({
  performance: avg,
  accessibility: avg,
  bestPractices: avg,
  seo: avg,
  lcpMs: avg,
  inpMs: avg,
  cls: avg,
  fcpMs: avg,
  ttfbMs: avg,
  tbtMs: avg,
  speedIndexMs: avg,
});
export type MetricsAverages = z.infer<typeof metricsAveragesSchema>;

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
  inpMs: avg,
});
export type MetricsSeriesPoint = z.infer<typeof metricsSeriesPointSchema>;

export const metricsByItemSchema = z.object({
  itemId: idSchema,
  label: z.string(),
  url: z.string(),
  performance: avg,
  lcpMs: avg,
  cls: avg,
  inpMs: avg,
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
  current: metricsAveragesSchema,
  /** Same averages plus how many SUCCESS runs they come from. */
  previous: metricsAveragesSchema.extend({ runsCount: z.number().int().min(0) }),
  /** current - previous, null when either side is null. */
  delta: metricsAveragesSchema,
  runsCount: z.number().int().min(0),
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
