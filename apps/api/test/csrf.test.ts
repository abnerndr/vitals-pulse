import type { FastifyInstance } from 'fastify';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { prisma } from '../src/lib/prisma.js';
import { createUser, loginCookie, makeApp, resetAll } from './support/helpers.js';

const WEB = 'http://localhost:3000';

describe('same-site CSRF guard on state-changing /api requests', () => {
  let app: FastifyInstance;
  let cookie: string;
  beforeAll(async () => {
    await resetAll();
    app = await makeApp();
    const user = await createUser();
    cookie = await loginCookie(app, user.email);
  });
  afterAll(async () => {
    await app.close();
    await resetAll();
    await prisma.$disconnect();
  });

  const run = (headers: Record<string, string>) =>
    app.inject({ method: 'POST', url: '/api/items/nope/run', headers: { cookie, ...headers } });

  it('rejects a foreign Origin with 403 (also malformed/null)', async () => {
    for (const origin of ['https://evil.example', 'http://localhost:3001', 'null']) {
      const res = await run({ origin });
      expect(res.statusCode).toBe(403);
    }
    expect(
      (
        await app.inject({
          method: 'POST',
          url: '/api/auth/logout',
          headers: { cookie, origin: 'https://evil.example' },
        })
      ).statusCode,
    ).toBe(403);
    expect(
      (
        await app.inject({
          method: 'DELETE',
          url: '/api/items/nope',
          headers: { cookie, origin: 'https://evil.example' },
        })
      ).statusCode,
    ).toBe(403);
  });

  it('cannot be bypassed with percent-encoded paths', async () => {
    const foreign = { cookie, origin: 'https://evil.example' };
    for (const url of ['/%61pi/auth/logout', '/%61%70%69/items/nope/run']) {
      const res = await app.inject({ method: 'POST', url, headers: foreign });
      expect(res.statusCode).toBe(403);
    }
  });

  it('accepts the WEB_ORIGIN (normal handling, here 404 for an unknown item)', async () => {
    expect((await run({ origin: WEB })).statusCode).toBe(404);
    expect((await run({ origin: `${WEB}/` })).statusCode).toBe(404);
  });

  it('without Origin: rejects Sec-Fetch-Site cross-site/same-site, allows others', async () => {
    expect((await run({ 'sec-fetch-site': 'cross-site' })).statusCode).toBe(403);
    expect((await run({ 'sec-fetch-site': 'same-site' })).statusCode).toBe(403);
    expect((await run({ 'sec-fetch-site': 'same-origin' })).statusCode).toBe(404);
    expect((await run({ 'sec-fetch-site': 'none' })).statusCode).toBe(404);
  });

  it('non-browser clients (no Origin, no Sec-Fetch-Site) keep working; GET and /health are untouched', async () => {
    expect((await run({})).statusCode).toBe(404);
    const get = await app.inject({
      method: 'GET',
      url: '/api/auth/me',
      headers: { cookie, origin: 'https://evil.example' },
    });
    expect(get.statusCode).toBe(200);
    const logout = await app.inject({
      method: 'POST',
      url: '/api/auth/logout',
      headers: { cookie },
    });
    expect(logout.statusCode).toBe(200);
  });
});
