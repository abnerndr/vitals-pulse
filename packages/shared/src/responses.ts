import { z } from 'zod';
import { idSchema } from './common.js';
import {
  fieldScopeSchema,
  itemStatusSchema,
  roleSchema,
  runStatusSchema,
  runStrategySchema,
  strategySchema,
  triggerTypeSchema,
} from './enums.js';

const dateTime = z.string(); // ISO string over the wire
const score = z.number().int().min(0).max(100).nullable();

export const organizationSchema = z.object({
  id: idSchema,
  name: z.string(),
  slug: z.string(),
});
export type OrganizationResponse = z.infer<typeof organizationSchema>;

export const userResponseSchema = z.object({
  id: idSchema,
  name: z.string(),
  email: z.string(),
  role: roleSchema,
  isActive: z.boolean(),
  organization: organizationSchema,
  lastLoginAt: dateTime.nullable(),
  createdAt: dateTime,
  updatedAt: dateTime,
});
export type UserResponse = z.infer<typeof userResponseSchema>;

export const projectResponseSchema = z.object({
  id: idSchema,
  name: z.string(),
  slug: z.string(),
  description: z.string().nullable(),
  createdById: idSchema,
  createdAt: dateTime,
  updatedAt: dateTime,
});
export type ProjectResponse = z.infer<typeof projectResponseSchema>;

export const itemResponseSchema = z.object({
  id: idSchema,
  projectId: idSchema,
  label: z.string(),
  url: z.string(),
  strategy: strategySchema,
  cronExpression: z.string(),
  scheduleSummary: z.string().nullable(),
  timezone: z.string(),
  isActive: z.boolean(),
  lastRunAt: dateTime.nullable(),
  nextRunAt: dateTime.nullable(),
  lastStatus: itemStatusSchema.nullable(),
  /** Collections waiting in the queue for this item (the running one is not counted). */
  queuedCount: z.number().int().min(0),
  createdAt: dateTime,
  updatedAt: dateTime,
});
export type ItemResponse = z.infer<typeof itemResponseSchema>;

export const opportunitySchema = z.object({
  id: z.string(),
  title: z.string(),
  displayValue: z.string().nullable().optional(),
  description: z.string().optional(),
  score: z.number().nullable().optional(),
  savingsMs: z.number().nullable().optional(),
  savingsBytes: z.number().nullable().optional(),
});
export type Opportunity = z.infer<typeof opportunitySchema>;

/** One PSI execution behind a run (the run stores the median one in full). */
export const runSampleSchema = z.object({
  performanceScore: score,
  accessibilityScore: score,
  bestPracticesScore: score,
  seoScore: score,
  lcpMs: z.number().nullable(),
  fcpMs: z.number().nullable(),
  tbtMs: z.number().nullable(),
  cls: z.number().nullable(),
  speedIndexMs: z.number().nullable(),
  /** When Google ran this analysis (ISO). */
  fetchTime: z.string().nullable(),
});
export type RunSample = z.infer<typeof runSampleSchema>;

export const runResponseSchema = z.object({
  id: idSchema,
  itemId: idSchema,
  projectId: idSchema,
  strategy: runStrategySchema,
  triggerType: triggerTypeSchema,
  status: runStatusSchema,
  errorMessage: z.string().nullable(),
  performanceScore: score,
  accessibilityScore: score,
  bestPracticesScore: score,
  seoScore: score,
  lcpMs: z.number().nullable(),
  /** Field (CrUX) INP. */
  fieldInpMs: z.number().nullable(),
  cls: z.number().nullable(),
  fcpMs: z.number().nullable(),
  /** Lab audit server-response-time (not the field TTFB). */
  serverResponseMs: z.number().nullable(),
  speedIndexMs: z.number().nullable(),
  tbtMs: z.number().nullable(),
  cruxOverallCategory: z.string().nullable(),
  opportunities: z.array(opportunitySchema).nullable(),
  durationMs: z.number().nullable(),
  /** Page that was measured. Null on runs stored before this field existed. */
  analyzedUrl: z.string().nullable(),
  /** Clickable PageSpeed Insights report. Null when analyzedUrl is missing or not http(s). */
  pagespeedUrl: z.string().nullable(),
  /** Field (CrUX, real users over 28 days) metrics; see fieldScope for URL vs whole-origin data. */
  fieldLcpMs: z.number().nullable(),
  fieldCls: z.number().nullable(),
  fieldFcpMs: z.number().nullable(),
  fieldTtfbMs: z.number().nullable(),
  fieldScope: fieldScopeSchema.nullable(),
  /** Cron tick this run belongs to (null for manual runs and older runs). */
  scheduledFor: dateTime.nullable(),
  /** PSI executions behind this run; the stored metrics are the median one. */
  sampleCount: z.number().int().min(1),
  samples: z.array(runSampleSchema).nullable(),
  lighthouseVersion: z.string().nullable(),
  /** When Google ran the stored analysis. */
  fetchTime: dateTime.nullable(),
  runWarnings: z.array(z.string()).nullable(),
  executedAt: dateTime,
});
export type RunResponse = z.infer<typeof runResponseSchema>;

export const tokenStatusSchema = z.enum(['active', 'revoked', 'expired']);
export type TokenStatus = z.infer<typeof tokenStatusSchema>;

/** Token as listed: only the masked prefix, never the secret or its hash. */
export const tokenResponseSchema = z.object({
  id: idSchema,
  name: z.string(),
  project: z.object({ id: idSchema, name: z.string(), slug: z.string() }),
  tokenPrefix: z.string(), // masked, e.g. "vps_live_8f3aXyZ…"
  createdBy: z.object({ id: idSchema, name: z.string() }),
  createdAt: dateTime,
  expiresAt: dateTime.nullable(),
  revokedAt: dateTime.nullable(),
  lastUsedAt: dateTime.nullable(),
  status: tokenStatusSchema,
});
export type TokenResponse = z.infer<typeof tokenResponseSchema>;

export const tokenListResponseSchema = z.object({ tokens: z.array(tokenResponseSchema) });
export type TokenListResponse = z.infer<typeof tokenListResponseSchema>;

/** POST /api/tokens: the only response that ever carries the full secret. */
export const tokenCreatedResponseSchema = z.object({
  token: tokenResponseSchema.extend({ token: z.string() }),
});
export type TokenCreatedResponse = z.infer<typeof tokenCreatedResponseSchema>;
