import { readFileSync } from 'node:fs';
import { describe, expect, it, vi } from 'vitest';
import { createPsiClient, PsiError, type PsiAttempt } from '../../src/services/pagespeed/client.js';

const fixture = readFileSync(new URL('../fixtures/psi-mobile.json', import.meta.url), 'utf8');
const ok = () => new Response(fixture, { status: 200 });
const status = (code: number, headers: Record<string, string> = {}, body = '{}') =>
  new Response(body, { status: code, headers });

function setup(
  responses: (() => Response | Promise<Response>)[],
  extra: Record<string, unknown> = {},
) {
  const calls: { url: string; signal?: AbortSignal | null }[] = [];
  const sleeps: number[] = [];
  const fetchMock = vi.fn(async (url: string | URL | Request, init?: RequestInit) => {
    calls.push({ url: String(url), signal: init?.signal });
    const next = responses.shift();
    if (!next) throw new Error('no more mocked responses');
    return next();
  });
  const client = createPsiClient({
    apiKey: 'SECRET-KEY-123',
    timeoutMs: 5000,
    fetch: fetchMock as unknown as typeof fetch,
    sleep: async (ms) => void sleeps.push(ms),
    random: () => 0,
    logger: { warn: () => undefined },
    ...extra,
  });
  const attempts: PsiAttempt[] = [];
  const run = () => client.run('https://example.com/', 'MOBILE', (a) => void attempts.push(a));
  return { run, calls, sleeps, attempts };
}

describe('psi client endpoint override', () => {
  it('calls the override and never sends the API key to it', async () => {
    const t = setup([ok], { endpoint: 'http://localhost:4010/psi' });
    await t.run();
    const url = new URL(t.calls[0]!.url);
    expect(url.origin + url.pathname).toBe('http://localhost:4010/psi');
    expect(url.searchParams.has('key')).toBe(false);
    expect(t.calls[0]!.url).not.toContain('SECRET-KEY-123');
    expect(url.searchParams.get('url')).toBe('https://example.com/');
  });
  it('still sends the key to the default Google endpoint', async () => {
    const t = setup([ok]);
    await t.run();
    const url = new URL(t.calls[0]!.url);
    expect(url.hostname).toBe('www.googleapis.com');
    expect(url.searchParams.get('key')).toBe('SECRET-KEY-123');
  });
});

describe('psi client', () => {
  it('builds the documented request (4 categories, locale, strategy, key, timeout signal)', async () => {
    const t = setup([ok]);
    const body = await t.run();
    expect(body.lighthouseResult).toBeDefined();
    const u = new URL(t.calls[0]!.url);
    expect(u.origin + u.pathname).toBe(
      'https://www.googleapis.com/pagespeedonline/v5/runPagespeed',
    );
    expect(u.searchParams.get('url')).toBe('https://example.com/');
    expect(u.searchParams.get('strategy')).toBe('mobile');
    expect(u.searchParams.get('locale')).toBe('pt-BR');
    expect(u.searchParams.get('key')).toBe('SECRET-KEY-123');
    expect(u.searchParams.getAll('category')).toEqual([
      'performance',
      'accessibility',
      'best-practices',
      'seo',
    ]);
    expect(t.calls[0]!.signal).toBeInstanceOf(AbortSignal);
    expect(t.attempts).toEqual([{ statusCode: 200, success: true, latencyMs: expect.any(Number) }]);
  });

  it('omits key when unset and warns only once', async () => {
    const warn = vi.fn();
    const t = setup([ok, ok], { apiKey: undefined, logger: { warn } });
    await t.run();
    await t.run();
    expect(new URL(t.calls[0]!.url).searchParams.has('key')).toBe(false);
    expect(warn).toHaveBeenCalledTimes(1);
  });

  it('retries 429 then 5xx with exponential backoff and reports every attempt', async () => {
    const t = setup([() => status(429), () => status(503), () => status(500), ok]);
    await t.run();
    expect(t.calls).toHaveLength(4);
    expect(t.sleeps).toEqual([2000, 4000, 8000]);
    expect(t.attempts.map((a) => [a.statusCode, a.success])).toEqual([
      [429, false],
      [503, false],
      [500, false],
      [200, true],
    ]);
  });

  it('gives up after 3 retries (4 attempts) with a safe error', async () => {
    const t = setup([
      () => status(500),
      () => status(500),
      () => status(500),
      () => status(500),
      ok,
    ]);
    const err = await t.run().catch((e) => e);
    expect(err).toBeInstanceOf(PsiError);
    expect(err.statusCode).toBe(500);
    expect(t.calls).toHaveLength(4);
  });

  it('honours Retry-After (seconds)', async () => {
    const t = setup([() => status(429, { 'retry-after': '7' }), ok]);
    await t.run();
    expect(t.sleeps).toEqual([7000]);
  });

  it('does not retry 4xx other than 429', async () => {
    const t = setup([
      () => status(403, {}, '{"error":{"message":"API key not valid SECRET-KEY-123"}}'),
      ok,
    ]);
    const err = await t.run().catch((e) => e);
    expect(t.calls).toHaveLength(1);
    expect(err.statusCode).toBe(403);
    expect(err.message).toContain('403');
    expect(err.message).not.toContain('SECRET-KEY-123');
    expect(t.sleeps).toEqual([]);
  });

  it('retries network errors and timeouts, logging statusCode null', async () => {
    const timeout = () => {
      throw new DOMException('timed out', 'TimeoutError');
    };
    const t = setup([
      timeout,
      () => {
        throw new TypeError('fetch failed');
      },
      ok,
    ]);
    await t.run();
    expect(t.attempts.map((a) => [a.statusCode, a.success])).toEqual([
      [null, false],
      [null, false],
      [200, true],
    ]);
  });

  it('reports a timeout error message after exhausting retries', async () => {
    const timeout = () => {
      throw new DOMException('timed out', 'TimeoutError');
    };
    const t = setup([timeout, timeout, timeout, timeout]);
    const err = await t.run().catch((e) => e);
    expect(err.message).toMatch(/Timeout/);
    expect(err.statusCode).toBeNull();
  });

  it('treats a 200 without lighthouseResult as a non-retried failure', async () => {
    const t = setup([() => new Response('{}', { status: 200 }), ok]);
    await expect(t.run()).rejects.toBeInstanceOf(PsiError);
    expect(t.calls).toHaveLength(1);
    expect(t.attempts).toEqual([
      { statusCode: 200, success: false, latencyMs: expect.any(Number) },
    ]);
  });
});
