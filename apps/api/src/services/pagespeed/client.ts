import type { RunStrategy } from '@vitalspulse/shared';
import type { PsiApiResponse } from './parse.js';

export const PSI_ENDPOINT = 'https://www.googleapis.com/pagespeedonline/v5/runPagespeed';
const CATEGORIES = ['performance', 'accessibility', 'best-practices', 'seo'] as const;
const MAX_RETRIES = 3;
const BACKOFF_BASE_MS = 2000;
const MAX_RETRY_AFTER_MS = 60_000;

export interface PsiAttempt {
  statusCode: number | null; // null = network error / timeout
  success: boolean;
  latencyMs: number;
}

/** Carries a message that is safe to persist/show (never contains the API key). */
export class PsiError extends Error {
  constructor(
    message: string,
    public readonly statusCode: number | null,
  ) {
    super(message);
  }
}

export interface PsiClientOptions {
  apiKey?: string;
  /** Override of the PSI endpoint (local mock in smoke tests); defaults to Google. */
  endpoint?: string;
  timeoutMs: number;
  fetch?: typeof fetch;
  sleep?: (ms: number) => Promise<void>;
  random?: () => number;
  logger?: { warn: (msg: string) => void };
}

export interface PsiClient {
  /** One HTTP attempt = one onAttempt call (each consumes Google quota). Throws PsiError on final failure. */
  run(
    url: string,
    strategy: RunStrategy,
    onAttempt?: (a: PsiAttempt) => void | Promise<void>,
  ): Promise<PsiApiResponse>;
}

function parseRetryAfter(header: string | null): number | null {
  if (!header) return null;
  const secs = Number(header);
  const ms = Number.isFinite(secs) ? secs * 1000 : Date.parse(header) - Date.now();
  return Number.isFinite(ms) && ms >= 0 ? Math.min(ms, MAX_RETRY_AFTER_MS) : null;
}

export function createPsiClient(opts: PsiClientOptions): PsiClient {
  const doFetch = opts.fetch ?? fetch;
  const sleep = opts.sleep ?? ((ms) => new Promise<void>((r) => setTimeout(r, ms)));
  const random = opts.random ?? Math.random;
  const logger = opts.logger ?? console;
  const redact = (text: string): string =>
    opts.apiKey ? text.split(opts.apiKey).join('[REDACTED]') : text;
  let warnedNoKey = false;

  function buildUrl(target: string, strategy: RunStrategy): string {
    const q = new URLSearchParams({
      url: target,
      strategy: strategy.toLowerCase(),
      locale: 'pt-BR',
    });
    for (const c of CATEGORIES) q.append('category', c);
    // Never leak the Google key to an overridden (mock) endpoint.
    if (opts.apiKey && !opts.endpoint) q.set('key', opts.apiKey);
    return `${opts.endpoint ?? PSI_ENDPOINT}?${q.toString()}`;
  }

  return {
    async run(target, strategy, onAttempt) {
      if (!opts.apiKey && !warnedNoKey) {
        warnedNoKey = true;
        logger.warn(
          'GOOGLE_PSI_API_KEY não configurada: chamadas ao PageSpeed usam a cota compartilhada e falham com facilidade (429).',
        );
      }
      const requestUrl = buildUrl(target, strategy);
      let lastError = new PsiError('Falha ao consultar o Google PageSpeed', null);

      for (let attempt = 0; attempt <= MAX_RETRIES; attempt++) {
        const started = Date.now();
        let status: number | null = null;
        let retryAfterMs: number | null = null;
        let retryable = false;
        let body: PsiApiResponse | null = null;

        try {
          const res = await doFetch(requestUrl, {
            headers: { accept: 'application/json' },
            signal: AbortSignal.timeout(opts.timeoutMs),
          });
          status = res.status;
          if (res.ok) {
            try {
              body = (await res.json()) as PsiApiResponse;
            } catch {
              lastError = new PsiError('Resposta inválida do Google PageSpeed', status);
            }
            if (body && !body.lighthouseResult) {
              body = null;
              lastError = new PsiError(
                'Resposta do Google PageSpeed sem resultado Lighthouse',
                status,
              );
            }
          } else {
            retryable = status === 429 || status >= 500;
            retryAfterMs = parseRetryAfter(res.headers.get('retry-after'));
            let detail = '';
            try {
              const err = (await res.json()) as { error?: { message?: string } };
              detail = err.error?.message ? `: ${err.error.message.slice(0, 200)}` : '';
            } catch {
              /* non-JSON error body */
            }
            lastError = new PsiError(
              redact(`Google PageSpeed retornou HTTP ${status}${detail}`),
              status,
            );
          }
        } catch (e) {
          retryable = true;
          const timedOut =
            e instanceof Error && (e.name === 'TimeoutError' || e.name === 'AbortError');
          lastError = new PsiError(
            timedOut
              ? `Timeout ao consultar o Google PageSpeed (${opts.timeoutMs}ms)`
              : 'Erro de rede ao consultar o Google PageSpeed',
            null,
          );
        }

        await onAttempt?.({
          statusCode: status,
          success: body !== null,
          latencyMs: Date.now() - started,
        });
        if (body) return body;
        if (!retryable || attempt === MAX_RETRIES) break;
        await sleep(retryAfterMs ?? BACKOFF_BASE_MS * 2 ** attempt + Math.floor(random() * 500));
      }
      throw lastError;
    },
  };
}
