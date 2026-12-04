import type { RunStrategy, TriggerType } from '@vitalspulse/shared';
import { loadEnv } from '../../config/env.js';
import type { PagespeedRun, Prisma } from '../../generated/prisma/client.js';
import { HttpError } from '../../lib/http-error.js';
import { prisma } from '../../lib/prisma.js';
import { assertPublicHttpUrl, type LookupFn } from '../../lib/ssrf.js';
import { runPagespeedAction } from '../../lib/usage.js';
import { createPsiClient, PsiError, type PsiClient } from './client.js';
import { parsePsiResponse } from './parse.js';

export interface RunOptions {
  trigger: TriggerType;
  userId?: string | null;
}

export interface RunnerDeps {
  client: PsiClient;
  maxConcurrency: number;
  lookup?: LookupFn;
  logger?: { error: (msg: string) => void };
}

/** Minimal in-process semaphore (no queue library). */
function createSemaphore(max: number) {
  let active = 0;
  const waiting: (() => void)[] = [];
  return async function limit<T>(fn: () => Promise<T>): Promise<T> {
    if (active >= max) await new Promise<void>((resolve) => waiting.push(resolve));
    else active++;
    try {
      return await fn();
    } finally {
      const next = waiting.shift();
      if (next)
        next(); // hand the slot over
      else active--;
    }
  };
}

export function createRunner(deps: RunnerDeps) {
  const limit = createSemaphore(deps.maxConcurrency);
  const logger = deps.logger ?? console;
  const running = new Set<string>(); // `${itemId}:${strategy}`

  async function runStrategy(
    item: { id: string; projectId: string; url: string },
    strategy: RunStrategy,
    opts: RunOptions,
  ): Promise<PagespeedRun> {
    const executedAt = new Date();
    const started = Date.now();
    const base = {
      itemId: item.id,
      projectId: item.projectId,
      strategy,
      triggerType: opts.trigger,
      executedAt,
    };
    // A failing audit-log insert must never abort retries or discard a (quota-consuming) Google response.
    const logAttempt = async (a: {
      statusCode: number | null;
      success: boolean;
      latencyMs: number;
    }): Promise<void> => {
      try {
        await prisma.usageLog.create({
          data: {
            projectId: item.projectId,
            userId: opts.userId ?? null,
            source: 'PAGESPEED_API',
            actionName: runPagespeedAction(strategy, opts.trigger),
            statusCode: a.statusCode,
            success: a.success,
            latencyMs: a.latencyMs,
          },
        });
      } catch (err) {
        logger.error(
          `usage_logs insert failed (item ${item.id}, ${strategy}): ${err instanceof Error ? err.message : String(err)}`,
        );
      }
    };

    try {
      // The semaphore slot is held during retry backoff sleeps (bounds the per-item quota burst).
      const json = await limit(() => deps.client.run(item.url, strategy, logAttempt));
      const m = parsePsiResponse(json);
      return await prisma.pagespeedRun.create({
        data: {
          ...base,
          status: 'SUCCESS',
          ...m,
          opportunitiesJson: m.opportunitiesJson as unknown as Prisma.InputJsonValue,
          analyzedUrl: m.analyzedUrl ?? item.url,
          durationMs: Date.now() - started,
        },
      });
    } catch (e) {
      if (!(e instanceof PsiError)) {
        logger.error(
          `unexpected PageSpeed failure (item ${item.id}, ${strategy}): ${e instanceof Error ? e.message : String(e)}`,
        );
      }
      const message = e instanceof PsiError ? e.message : 'Erro inesperado ao executar o PageSpeed';
      return prisma.pagespeedRun.create({
        data: {
          ...base,
          status: 'ERROR',
          errorMessage: message,
          analyzedUrl: item.url,
          durationMs: Date.now() - started,
        },
      });
    }
  }

  /** Item lookup (404) and the strategies to run. */
  async function findItem(itemId: string) {
    const item = await prisma.monitoredItem.findUnique({ where: { id: itemId } });
    if (!item) throw new HttpError(404, 'Item não encontrado');
    const strategies: RunStrategy[] =
      item.strategy === 'BOTH' ? ['MOBILE', 'DESKTOP'] : [item.strategy];
    return { item, strategies };
  }

  /** Safe pt-BR message stored when a scheduled run is blocked by the URL pre-check. */
  function precheckMessage(err: HttpError): string {
    return err.message.startsWith('URL aponta')
      ? 'A URL aponta para um endereço privado ou não permitido'
      : err.message;
  }

  /**
   * A scheduled run that fails the SSRF/DNS pre-check leaves a trace (one ERROR run per strategy and
   * lastStatus=ERROR) instead of silently doing nothing. No Google call and no usage log: no quota used.
   */
  async function recordPrecheckFailure(
    item: { id: string; projectId: string; url: string },
    strategies: RunStrategy[],
    err: HttpError,
  ): Promise<PagespeedRun[]> {
    const executedAt = new Date();
    const runs: PagespeedRun[] = [];
    for (const strategy of strategies) {
      runs.push(
        await prisma.pagespeedRun.create({
          data: {
            itemId: item.id,
            projectId: item.projectId,
            strategy,
            triggerType: 'CRON',
            executedAt,
            status: 'ERROR',
            errorMessage: precheckMessage(err),
            analyzedUrl: item.url,
            durationMs: 0,
          },
        }),
      );
    }
    await prisma.monitoredItem.update({
      where: { id: item.id },
      data: { lastStatus: 'ERROR', lastRunAt: executedAt },
    });
    return runs;
  }

  const isLocked = (keys: string[]) => keys.some((k) => running.has(k));

  /**
   * Starts a run: loads the item (404), SSRF-checks it (400; for CRON recorded as ERROR runs instead), takes the lock (409) and persists
   * lastStatus=RUNNING, then resolves with `done` (the run itself, still in flight). Callers that
   * answer before the run finishes (manual run, 202) await `begin` and attach a catch to `done`.
   * Google failures are recorded as ERROR runs, never thrown; `done` rejects only on unexpected
   * internal failures (the item is then marked ERROR).
   */
  async function begin(
    itemId: string,
    opts: RunOptions,
  ): Promise<{ done: Promise<PagespeedRun[]> }> {
    const { item, strategies } = await findItem(itemId);
    let safeUrl: string;
    try {
      safeUrl = (await assertPublicHttpUrl(item.url, { lookup: deps.lookup })).href;
    } catch (e) {
      if (opts.trigger === 'CRON' && e instanceof HttpError && e.statusCode === 400) {
        return { done: recordPrecheckFailure(item, strategies, e) };
      }
      throw e;
    }
    const keys = strategies.map((s) => `${item.id}:${s}`);
    if (isLocked(keys)) throw new HttpError(409, 'Execução já em andamento');
    keys.forEach((k) => running.add(k));
    const release = () => keys.forEach((k) => running.delete(k));

    try {
      await prisma.monitoredItem.update({
        where: { id: item.id },
        data: { lastStatus: 'RUNNING' },
      });
    } catch (e) {
      release();
      throw e;
    }

    const done = (async () => {
      try {
        const runs: PagespeedRun[] = [];
        try {
          for (const strategy of strategies) {
            runs.push(await runStrategy({ ...item, url: safeUrl }, strategy, opts));
          }
          await prisma.monitoredItem.update({
            where: { id: item.id },
            data: {
              lastStatus: runs.every((r) => r.status === 'SUCCESS') ? 'SUCCESS' : 'ERROR',
              lastRunAt: new Date(),
            },
          });
        } catch (e) {
          // Never leave the item stuck in RUNNING.
          await prisma.monitoredItem
            .update({
              where: { id: item.id },
              data: { lastStatus: 'ERROR', lastRunAt: new Date() },
            })
            .catch(() => undefined);
          throw e;
        }
        return runs;
      } finally {
        release();
      }
    })();
    return { done };
  }

  /** Runs the item and waits for completion. Throws only HttpError 404, 400 (SSRF) and 409 (lock). */
  async function runItem(itemId: string, opts: RunOptions): Promise<PagespeedRun[]> {
    return (await begin(itemId, opts)).done;
  }

  return { runItem, begin };
}

export type Runner = ReturnType<typeof createRunner>;

let defaultRunner: Runner | undefined;

/** Production runner: configured from env on first use. */
export function getDefaultRunner(): Runner {
  if (!defaultRunner) {
    const env = loadEnv();
    defaultRunner = createRunner({
      client: createPsiClient({
        apiKey: env.GOOGLE_PSI_API_KEY,
        endpoint: env.PSI_API_BASE_URL,
        timeoutMs: env.PSI_REQUEST_TIMEOUT_MS,
      }),
      maxConcurrency: env.PSI_MAX_CONCURRENCY,
    });
  }
  return defaultRunner;
}

export function runItem(itemId: string, opts: RunOptions): Promise<PagespeedRun[]> {
  return getDefaultRunner().runItem(itemId, opts);
}
