import { describe, expect, it, vi } from 'vitest';
import { PsiError, type PsiAttempt, type PsiClient } from '../../src/services/pagespeed/client.js';
import {
  createCollector,
  emptyProgress,
  isTransientPsiError,
  type StrategyProgress,
} from '../../src/services/pagespeed/collector.js';
import type { PsiApiResponse } from '../../src/services/pagespeed/parse.js';

const response = (fetchTime: string, score = 0.6): PsiApiResponse => ({
  lighthouseResult: {
    fetchTime,
    finalUrl: 'https://example.com/',
    categories: { performance: { score } },
  },
});

type Step = PsiApiResponse | PsiError;

/** Fake PSI client answering the scripted steps in order; fails if two calls overlap. */
function fakeClient(steps: Step[]) {
  let inFlight = 0;
  let overlapped = false;
  const calls: string[] = [];
  const client: PsiClient = {
    async run(url, strategy, onAttempt) {
      calls.push(`${strategy} ${url}`);
      inFlight++;
      if (inFlight > 1) overlapped = true;
      await new Promise((r) => setTimeout(r, 2));
      inFlight--;
      const step = steps.shift();
      if (!step) throw new Error('fake client: no more scripted responses');
      await onAttempt?.({
        statusCode: step instanceof PsiError ? step.statusCode : 200,
        success: !(step instanceof PsiError),
        latencyMs: 1,
      });
      if (step instanceof PsiError) throw step;
      return step;
    },
  };
  return { client, calls, overlapped: () => overlapped };
}

const hooks = () => {
  const attempts: PsiAttempt[] = [];
  const progresses: StrategyProgress[] = [];
  return {
    attempts,
    progresses,
    onAttempt: async (a: PsiAttempt) => void attempts.push(a),
    onProgress: async (p: StrategyProgress) => void progresses.push(structuredClone(p)),
  };
};

const URL_ = 'https://example.com/';

describe('collector.collectStrategy', () => {
  it('collects N samples in sequence and reports progress after each one', async () => {
    const times = [
      '2026-12-08T10:01:00.000Z',
      '2026-12-08T10:02:00.000Z',
      '2026-12-08T10:03:00.000Z',
    ];
    const fake = fakeClient(times.map((t) => response(t)));
    const sleep = vi.fn(async () => {});
    const collector = createCollector({ client: fake.client, samplesPerRun: 3, sleep });
    const h = hooks();
    const r = await collector.collectStrategy(URL_, 'MOBILE', emptyProgress(), h);
    expect(r.status).toBe('done');
    expect(r.progress.samples.map((s) => s.fetchTime)).toEqual(times);
    expect(r.progress).toMatchObject({ failedSlots: 0, lastError: null });
    expect(h.progresses.map((p) => p.samples.length)).toEqual([1, 2, 3]);
    expect(h.attempts).toHaveLength(3);
    expect(fake.overlapped()).toBe(false);
    expect(sleep).not.toHaveBeenCalled();
  });

  it('resumes from saved progress without repeating calls', async () => {
    const fake = fakeClient([response('2026-12-08T10:03:00.000Z')]);
    const collector = createCollector({ client: fake.client, samplesPerRun: 3 });
    const first = await createCollector({
      client: fakeClient([
        response('2026-12-08T10:01:00.000Z'),
        response('2026-12-08T10:02:00.000Z'),
      ]).client,
      samplesPerRun: 2,
    }).collectStrategy(URL_, 'MOBILE', emptyProgress(), hooks());
    const r = await collector.collectStrategy(URL_, 'MOBILE', first.progress, hooks());
    expect(fake.calls).toHaveLength(1);
    expect(r.status).toBe('done');
    expect(r.progress.samples).toHaveLength(3);
  });

  it('does not mutate the progress object it receives', async () => {
    const fake = fakeClient([response('2026-12-08T10:01:00.000Z')]);
    const collector = createCollector({ client: fake.client, samplesPerRun: 1 });
    const input = emptyProgress();
    await collector.collectStrategy(URL_, 'MOBILE', input, hooks());
    expect(input).toEqual(emptyProgress());
  });

  it('cached response: waits 30 s and asks again once in the same slot', async () => {
    const fake = fakeClient([
      response('2026-12-08T10:01:00.000Z'),
      response('2026-12-08T10:01:00.000Z'), // cached copy of the first
      response('2026-12-08T10:02:00.000Z'),
      response('2026-12-08T10:03:00.000Z'),
    ]);
    const sleep = vi.fn(async () => {});
    const collector = createCollector({ client: fake.client, samplesPerRun: 3, sleep });
    const r = await collector.collectStrategy(URL_, 'MOBILE', emptyProgress(), hooks());
    expect(sleep).toHaveBeenCalledTimes(1);
    expect(sleep).toHaveBeenCalledWith(30_000);
    expect(fake.calls).toHaveLength(4);
    expect(new Set(r.progress.samples.map((s) => s.fetchTime)).size).toBe(3);
    expect(r.progress.failedSlots).toBe(0);
  });

  it('cached response twice in a row: the slot counts as failed', async () => {
    const fake = fakeClient([
      response('2026-12-08T10:01:00.000Z'),
      response('2026-12-08T10:01:00.000Z'),
      response('2026-12-08T10:01:00.000Z'),
      response('2026-12-08T10:02:00.000Z'),
    ]);
    const collector = createCollector({
      client: fake.client,
      samplesPerRun: 3,
      sleep: async () => {},
    });
    const r = await collector.collectStrategy(URL_, 'MOBILE', emptyProgress(), hooks());
    expect(r.status).toBe('done');
    expect(r.progress.samples).toHaveLength(2);
    expect(r.progress.failedSlots).toBe(1);
    expect(r.progress.lastError).toBe('Resposta repetida do cache do Google PageSpeed');
  });

  it('a fatal error takes one slot and collection goes on', async () => {
    const fake = fakeClient([
      new PsiError('Google PageSpeed retornou HTTP 400', 400),
      response('2026-12-08T10:01:00.000Z'),
      response('2026-12-08T10:02:00.000Z'),
    ]);
    const collector = createCollector({ client: fake.client, samplesPerRun: 3 });
    const h = hooks();
    const r = await collector.collectStrategy(URL_, 'DESKTOP', emptyProgress(), h);
    expect(r).toMatchObject({ status: 'done' });
    expect(r.progress.samples).toHaveLength(2);
    expect(r.progress.failedSlots).toBe(1);
    expect(r.progress.lastError).toBe('Google PageSpeed retornou HTTP 400');
    expect(h.progresses).toHaveLength(3);
  });

  it('all fatal: done with no samples', async () => {
    const err = () => new PsiError('Google PageSpeed retornou HTTP 400', 400);
    const fake = fakeClient([err(), err(), err()]);
    const collector = createCollector({ client: fake.client, samplesPerRun: 3 });
    const r = await collector.collectStrategy(URL_, 'MOBILE', emptyProgress(), hooks());
    expect(r.status).toBe('done');
    expect(r.progress.samples).toEqual([]);
    expect(r.progress.failedSlots).toBe(3);
  });

  it('a transient error stops the strategy and keeps the samples so far', async () => {
    const fake = fakeClient([
      response('2026-12-08T10:01:00.000Z'),
      new PsiError('Google PageSpeed retornou HTTP 429', 429),
    ]);
    const collector = createCollector({ client: fake.client, samplesPerRun: 3 });
    const r = await collector.collectStrategy(URL_, 'MOBILE', emptyProgress(), hooks());
    expect(r.status).toBe('transient');
    expect(r.progress.samples).toHaveLength(1);
    if (r.status === 'transient') expect(r.error.statusCode).toBe(429);
    expect(fake.calls).toHaveLength(2);
  });

  it('rethrows errors that are not PsiError', async () => {
    const client: PsiClient = {
      run: async () => {
        throw new TypeError('bug');
      },
    };
    const collector = createCollector({ client, samplesPerRun: 1 });
    await expect(
      collector.collectStrategy(URL_, 'MOBILE', emptyProgress(), hooks()),
    ).rejects.toThrow('bug');
  });
});

describe('isTransientPsiError', () => {
  it('network/timeout, 429 and 5xx are transient; 4xx and 200 are not', () => {
    expect(isTransientPsiError(new PsiError('x', null))).toBe(true);
    expect(isTransientPsiError(new PsiError('x', 429))).toBe(true);
    expect(isTransientPsiError(new PsiError('x', 503))).toBe(true);
    expect(isTransientPsiError(new PsiError('x', 400))).toBe(false);
    expect(isTransientPsiError(new PsiError('x', 200))).toBe(false);
  });
});
