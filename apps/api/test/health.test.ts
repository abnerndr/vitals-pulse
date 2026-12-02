import type { FastifyInstance } from 'fastify';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { prisma } from '../src/lib/prisma.js';
import { makeApp } from './support/helpers.js';

describe('GET /health', () => {
  let app: FastifyInstance;
  beforeAll(async () => {
    app = await makeApp();
  });
  afterAll(async () => {
    await app.close();
    await prisma.$disconnect();
  });

  it('is public and reports ok when the DB answers', async () => {
    const res = await app.inject({ method: 'GET', url: '/health' });
    expect(res.statusCode).toBe(200);
    expect(res.json()).toEqual({ status: 'ok' });
  });

  it('returns 503 when the DB check fails', async () => {
    const spy = vi.spyOn(prisma, '$queryRaw').mockRejectedValueOnce(new Error('db down'));
    const res = await app.inject({ method: 'GET', url: '/health' });
    spy.mockRestore();
    expect(res.statusCode).toBe(503);
    expect(res.json()).toHaveProperty('error');
  });

  it('allows PATCH in CORS preflight for WEB_ORIGIN only', async () => {
    const ok = await app.inject({
      method: 'OPTIONS',
      url: '/api/users/abc',
      headers: {
        origin: 'http://localhost:3000',
        'access-control-request-method': 'PATCH',
        'access-control-request-headers': 'content-type',
      },
    });
    expect(ok.headers['access-control-allow-origin']).toBe('http://localhost:3000');
    expect(ok.headers['access-control-allow-methods']).toContain('PATCH');
    expect(ok.headers['access-control-allow-credentials']).toBe('true');
    const bad = await app.inject({
      method: 'OPTIONS',
      url: '/api/users/abc',
      headers: { origin: 'https://evil.example', 'access-control-request-method': 'PATCH' },
    });
    expect(bad.headers['access-control-allow-origin']).not.toBe('https://evil.example');
  });

  it('returns the consistent error shape for unknown routes', async () => {
    const res = await app.inject({ method: 'GET', url: '/nope' });
    expect(res.statusCode).toBe(404);
    expect(res.json()).toHaveProperty('error');
  });
});
