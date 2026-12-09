import type { RunStrategy, TriggerType } from '@vitalspulse/shared';
import type { PagespeedRun, Prisma } from '../../generated/prisma/client.js';
import type { HttpError } from '../../lib/http-error.js';
import { prisma } from '../../lib/prisma.js';
import { runPagespeedAction } from '../../lib/usage.js';
import type { PsiAttempt } from './client.js';
import { pickMedianSample, summarizeSample, type Sample } from './samples.js';

/** What a stored run (and its usage logs) is attributed to. */
export interface RunContext {
  itemId: string;
  projectId: string;
  strategy: RunStrategy;
  trigger: TriggerType;
  userId: string | null;
  /** Cron tick the collection belongs to; null for manual runs. */
  scheduledFor: Date | null;
  executedAt: Date;
  /** Date.now() when the strategy started; used for durationMs. */
  startedAtMs: number;
  /** URL sent to PageSpeed (stored as analyzedUrl when PSI gives none). */
  requestedUrl: string;
}

const json = (v: unknown) => v as Prisma.InputJsonValue;

function baseData(ctx: RunContext) {
  return {
    itemId: ctx.itemId,
    projectId: ctx.projectId,
    strategy: ctx.strategy,
    triggerType: ctx.trigger,
    scheduledFor: ctx.scheduledFor,
    executedAt: ctx.executedAt,
    durationMs: Math.max(0, Date.now() - ctx.startedAtMs),
  };
}

/** Stores the median sample whole (never a synthetic average) plus a summary of every sample. */
export async function saveSuccessRun(ctx: RunContext, samples: Sample[]): Promise<PagespeedRun> {
  const m = pickMedianSample(samples);
  return prisma.pagespeedRun.create({
    data: {
      ...baseData(ctx),
      status: 'SUCCESS',
      performanceScore: m.performanceScore,
      accessibilityScore: m.accessibilityScore,
      bestPracticesScore: m.bestPracticesScore,
      seoScore: m.seoScore,
      lcpMs: m.lcpMs,
      fcpMs: m.fcpMs,
      speedIndexMs: m.speedIndexMs,
      tbtMs: m.tbtMs,
      cls: m.cls,
      serverResponseMs: m.serverResponseMs,
      fieldLcpMs: m.fieldLcpMs,
      fieldInpMs: m.fieldInpMs,
      fieldCls: m.fieldCls,
      fieldFcpMs: m.fieldFcpMs,
      fieldTtfbMs: m.fieldTtfbMs,
      fieldScope: m.fieldScope,
      cruxOverallCategory: m.cruxOverallCategory,
      opportunitiesJson: json(m.opportunitiesJson),
      analyzedUrl: m.analyzedUrl ?? ctx.requestedUrl,
      lighthouseVersion: m.lighthouseVersion,
      fetchTime: m.fetchTime ? new Date(m.fetchTime) : null,
      runWarnings: json(m.runWarnings),
      sampleCount: samples.length,
      samplesJson: json(samples.map(summarizeSample)),
    },
  });
}

/** One ERROR run for the strategy (message must be safe to show: never the API key). */
export function saveErrorRun(ctx: RunContext, message: string): Promise<PagespeedRun> {
  return prisma.pagespeedRun.create({
    data: {
      ...baseData(ctx),
      status: 'ERROR',
      errorMessage: message,
      analyzedUrl: ctx.requestedUrl,
    },
  });
}

/**
 * One usage_logs row per PSI HTTP attempt (each consumes Google quota). A failing insert must never
 * abort the collection or discard a Google response: it is logged and swallowed.
 */
export async function logPsiAttempt(
  ctx: RunContext,
  a: PsiAttempt,
  logger: { error(m: string): void } = console,
): Promise<void> {
  try {
    await prisma.usageLog.create({
      data: {
        projectId: ctx.projectId,
        userId: ctx.userId,
        source: 'PAGESPEED_API',
        actionName: runPagespeedAction(ctx.strategy, ctx.trigger),
        statusCode: a.statusCode,
        success: a.success,
        latencyMs: a.latencyMs,
      },
    });
  } catch (err) {
    logger.error(
      `usage_logs insert failed (item ${ctx.itemId}, ${ctx.strategy}): ${err instanceof Error ? err.message : String(err)}`,
    );
  }
}

/** Safe pt-BR message stored when a collection is blocked by the URL pre-check. */
export function precheckMessage(err: HttpError): string {
  return err.message.startsWith('URL aponta')
    ? 'A URL aponta para um endereço privado ou não permitido'
    : err.message;
}
