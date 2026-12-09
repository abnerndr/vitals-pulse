import type { RunStrategy } from '@vitalspulse/shared';
import { PsiError, type PsiAttempt, type PsiClient } from './client.js';
import { parsePsiResponse } from './parse.js';
import { isDuplicateAnalysis, type Sample } from './samples.js';

/**
 * Collection state of one strategy, saved in the job data after every sample so a resumed job
 * never repeats a PSI call. `runId` is set once the strategy's run is stored.
 */
export interface StrategyProgress {
  samples: Sample[];
  failedSlots: number;
  lastError: string | null;
  runId?: string;
}

export const emptyProgress = (): StrategyProgress => ({
  samples: [],
  failedSlots: 0,
  lastError: null,
});

export type CollectResult =
  /** Every slot was tried; `samples` may be empty when all of them failed with fatal errors. */
  | { status: 'done'; progress: StrategyProgress }
  /** A transient PSI error stopped the strategy; the job should retry later. */
  | { status: 'transient'; progress: StrategyProgress; error: PsiError };

export interface CollectorDeps {
  client: PsiClient;
  samplesPerRun: number;
  sleep?: (ms: number) => Promise<void>;
  /** Wait before asking again when PSI served a cached analysis (default 30 s). */
  duplicateRetryDelayMs?: number;
}

export interface CollectHooks {
  onAttempt: (a: PsiAttempt) => Promise<void>;
  /** Called after each sample or failed slot, with the updated progress. */
  onProgress: (p: StrategyProgress) => Promise<void>;
}

export interface Collector {
  collectStrategy(
    url: string,
    strategy: RunStrategy,
    progress: StrategyProgress,
    hooks: CollectHooks,
  ): Promise<CollectResult>;
}

export const DUPLICATE_MESSAGE = 'Resposta repetida do cache do Google PageSpeed';

/** Network/timeout, 429 and 5xx (after the client's own retries) may succeed later. */
export function isTransientPsiError(e: PsiError): boolean {
  return e.statusCode === null || e.statusCode === 429 || e.statusCode >= 500;
}

export function createCollector(deps: CollectorDeps): Collector {
  const sleep = deps.sleep ?? ((ms: number) => new Promise<void>((r) => setTimeout(r, ms)));
  const duplicateDelay = deps.duplicateRetryDelayMs ?? 30_000;

  return {
    async collectStrategy(url, strategy, initial, hooks) {
      const progress: StrategyProgress = { ...initial, samples: [...initial.samples] };
      const fetchSample = async (): Promise<Sample> =>
        parsePsiResponse(await deps.client.run(url, strategy, hooks.onAttempt));

      // Sequential on purpose: parallel calls would load the site and skew the score.
      while (progress.samples.length + progress.failedSlots < deps.samplesPerRun) {
        try {
          let sample = await fetchSample();
          if (isDuplicateAnalysis(sample, progress.samples)) {
            await sleep(duplicateDelay);
            sample = await fetchSample();
          }
          if (isDuplicateAnalysis(sample, progress.samples)) {
            progress.failedSlots++;
            progress.lastError = DUPLICATE_MESSAGE;
          } else {
            progress.samples.push(sample);
          }
        } catch (e) {
          if (!(e instanceof PsiError)) throw e;
          if (isTransientPsiError(e)) return { status: 'transient', progress, error: e };
          progress.failedSlots++;
          progress.lastError = e.message;
        }
        await hooks.onProgress(progress);
      }
      return { status: 'done', progress };
    },
  };
}
