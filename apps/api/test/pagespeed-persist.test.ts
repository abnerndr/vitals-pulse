import { afterAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { prisma } from '../src/lib/prisma.js';
import type { ParsedMetrics } from '../src/services/pagespeed/parse.js';
import {
  logPsiAttempt,
  saveErrorRun,
  saveSuccessRun,
  type RunContext,
} from '../src/services/pagespeed/persist.js';
import { resetAll, seedItem } from './support/helpers.js';

const sample = (performanceScore: number, extra: Partial<ParsedMetrics> = {}): ParsedMetrics => ({
  performanceScore,
  accessibilityScore: 90,
  bestPracticesScore: 100,
  seoScore: 92,
  lcpMs: 2000 + performanceScore,
  fcpMs: 1500,
  speedIndexMs: 3000,
  tbtMs: 200,
  cls: 0.05,
  serverResponseMs: 300,
  fieldLcpMs: 2400,
  fieldInpMs: 180,
  fieldCls: 0.04,
  fieldFcpMs: 1400,
  fieldTtfbMs: 700,
  fieldScope: 'URL',
  cruxOverallCategory: 'AVERAGE',
  opportunitiesJson: [],
  analyzedUrl: 'https://example.com/final',
  lighthouseVersion: '12.6.0',
  fetchTime: `2026-12-08T10:00:${String(performanceScore % 60).padStart(2, '0')}.000Z`,
  runWarnings: [],
  ...extra,
});

async function context(overrides: Partial<RunContext> = {}): Promise<RunContext> {
  const { item, user } = await seedItem();
  return {
    itemId: item.id,
    projectId: item.projectId,
    strategy: 'MOBILE',
    trigger: 'CRON',
    userId: user.id,
    scheduledFor: new Date('2026-12-08T08:00:00.000Z'),
    executedAt: new Date('2026-12-08T08:00:30.000Z'),
    startedAtMs: Date.now(),
    requestedUrl: item.url,
    ...overrides,
  };
}

beforeEach(resetAll);
afterAll(async () => {
  await resetAll();
  await prisma.$disconnect();
});

describe('saveSuccessRun', () => {
  it('stores the whole median sample plus every sample summary', async () => {
    const ctx = await context();
    const median = sample(60, {
      fieldScope: 'ORIGIN',
      fieldLcpMs: 3333,
      opportunitiesJson: [
        {
          id: 'unused-javascript',
          title: 'JS',
          description: 'd',
          savingsMs: 100,
          savingsBytes: null,
          score: 0.4,
        },
      ],
      runWarnings: ['Redirecionou'],
    });
    const run = await saveSuccessRun(ctx, [sample(50), sample(70), median]);
    expect(run).toMatchObject({
      status: 'SUCCESS',
      performanceScore: 60,
      lcpMs: 2060,
      fieldScope: 'ORIGIN',
      fieldLcpMs: 3333,
      sampleCount: 3,
      triggerType: 'CRON',
      strategy: 'MOBILE',
      analyzedUrl: 'https://example.com/final',
      lighthouseVersion: '12.6.0',
      runWarnings: ['Redirecionou'],
    });
    expect(run.scheduledFor?.toISOString()).toBe('2026-12-08T08:00:00.000Z');
    expect(run.executedAt.toISOString()).toBe('2026-12-08T08:00:30.000Z');
    expect(run.fetchTime).toBeInstanceOf(Date);
    expect(run.fetchTime?.toISOString()).toBe(median.fetchTime);
    expect((run.opportunitiesJson as { id: string }[])[0]!.id).toBe('unused-javascript');
    const samples = run.samplesJson as { performanceScore: number }[];
    expect(samples.map((s) => s.performanceScore)).toEqual([50, 70, 60]);
    expect(run.durationMs).toBeGreaterThanOrEqual(0);
  });

  it('falls back to the requested URL when the sample has no analyzedUrl', async () => {
    const ctx = await context({ scheduledFor: null, trigger: 'MANUAL' });
    const run = await saveSuccessRun(ctx, [sample(55, { analyzedUrl: null, fetchTime: null })]);
    expect(run).toMatchObject({
      analyzedUrl: ctx.requestedUrl,
      scheduledFor: null,
      triggerType: 'MANUAL',
      sampleCount: 1,
      fetchTime: null,
    });
  });
});

describe('saveErrorRun', () => {
  it('stores an ERROR run with the message and the requested URL', async () => {
    const ctx = await context();
    const run = await saveErrorRun(ctx, 'Google PageSpeed retornou HTTP 400');
    expect(run).toMatchObject({
      status: 'ERROR',
      errorMessage: 'Google PageSpeed retornou HTTP 400',
      sampleCount: 1,
      samplesJson: null,
      analyzedUrl: ctx.requestedUrl,
      performanceScore: null,
    });
    expect(run.scheduledFor?.toISOString()).toBe('2026-12-08T08:00:00.000Z');
  });
});

describe('logPsiAttempt', () => {
  it('writes one usage log with the PageSpeed action name', async () => {
    const ctx = await context({ strategy: 'DESKTOP', trigger: 'MANUAL' });
    await logPsiAttempt(ctx, { statusCode: 200, success: true, latencyMs: 12 });
    const logs = await prisma.usageLog.findMany({ where: { projectId: ctx.projectId } });
    expect(logs).toHaveLength(1);
    expect(logs[0]).toMatchObject({
      source: 'PAGESPEED_API',
      actionName: 'runPagespeed:desktop:MANUAL',
      statusCode: 200,
      success: true,
      latencyMs: 12,
      userId: ctx.userId,
    });
  });

  it('never throws when the insert fails', async () => {
    const ctx = await context({ projectId: 'missing-project' });
    const logger = { error: vi.fn() };
    await expect(
      logPsiAttempt(ctx, { statusCode: 200, success: true, latencyMs: 1 }, logger),
    ).resolves.toBeUndefined();
    expect(logger.error).toHaveBeenCalledTimes(1);
  });
});
