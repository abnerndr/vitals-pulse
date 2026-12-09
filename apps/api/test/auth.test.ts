import type { FastifyInstance } from 'fastify';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { buildApp } from '../src/app.js';
import { prisma } from '../src/lib/prisma.js';
import { PASSWORD, createUser, loginCookie, makeApp, resetUsers } from './support/helpers.js';

describe('auth', () => {
  let app: FastifyInstance;
  beforeAll(async () => {
    app = await makeApp();
  });
  beforeEach(resetUsers);
  afterAll(async () => {
    await resetUsers();
    await app.close();
    await prisma.$disconnect();
  });

  const login = (email: string, password: string) =>
    app.inject({ method: 'POST', url: '/api/auth/login', payload: { email, password } });

  it('login sets an HttpOnly SameSite=Lax session cookie and returns the user without passwordHash', async () => {
    const user = await createUser({ email: 'a@example.com', role: 'ADMIN' });
    const res = await login('a@example.com', PASSWORD);
    expect(res.statusCode).toBe(200);
    const cookie = res.cookies.find((c) => c.name === 'vp_session');
    expect(cookie).toBeDefined();
    expect(cookie).toMatchObject({ httpOnly: true, sameSite: 'Lax', path: '/' });
    expect(cookie!.maxAge).toBe(7 * 24 * 60 * 60);
    const body = res.json();
    expect(body.user).toMatchObject({ id: user.id, email: 'a@example.com', role: 'ADMIN' });
    expect(JSON.stringify(body)).not.toMatch(/passwordHash|argon2/);
    const after = await prisma.user.findUniqueOrThrow({ where: { id: user.id } });
    expect(after.lastLoginAt).not.toBeNull();
  });

  it('login is case-insensitive on email (shared schema normalizes)', async () => {
    await createUser({ email: 'a@example.com' });
    expect((await login('A@Example.com', PASSWORD)).statusCode).toBe(200);
  });

  it('wrong password, unknown email and inactive user all return the same generic 401', async () => {
    await createUser({ email: 'a@example.com' });
    await createUser({ email: 'off@example.com', isActive: false });
    const bodies = [];
    for (const [email, pw] of [
      ['a@example.com', 'wrong-password'],
      ['nobody@example.com', PASSWORD],
      ['off@example.com', PASSWORD],
    ] as const) {
      const res = await login(email, pw);
      expect(res.statusCode).toBe(401);
      expect(res.cookies).toHaveLength(0);
      bodies.push(res.json());
    }
    expect(bodies[0]).toEqual({ error: 'Credenciais inválidas' });
    expect(bodies[1]).toEqual(bodies[0]);
    expect(bodies[2]).toEqual(bodies[0]);
  });

  it('invalid login payload returns 400 with issues', async () => {
    const res = await app.inject({
      method: 'POST',
      url: '/api/auth/login',
      payload: { email: 'not-an-email' },
    });
    expect(res.statusCode).toBe(400);
    expect(res.json().error).toBeTypeOf('string');
    expect(Array.isArray(res.json().issues)).toBe(true);
  });

  it('rejects non-JSON content types on login (CSRF hardening)', async () => {
    const res = await app.inject({
      method: 'POST',
      url: '/api/auth/login',
      headers: { 'content-type': 'application/x-www-form-urlencoded' },
      payload: 'email=a%40example.com&password=x',
    });
    expect(res.statusCode).toBe(415);
  });

  it('rejects text/plain login bodies (cross-site form style) with 400', async () => {
    await createUser({ email: 'a@example.com' });
    const res = await app.inject({
      method: 'POST',
      url: '/api/auth/login',
      headers: { 'content-type': 'text/plain' },
      payload: JSON.stringify({ email: 'a@example.com', password: PASSWORD }),
    });
    expect([400, 415]).toContain(res.statusCode);
    expect(res.cookies).toHaveLength(0);
  });

  it('GET /api/auth/me requires a session (401 without cookie, 401 with garbage cookie)', async () => {
    expect((await app.inject({ method: 'GET', url: '/api/auth/me' })).statusCode).toBe(401);
    const bad = await app.inject({
      method: 'GET',
      url: '/api/auth/me',
      headers: { cookie: 'vp_session=garbage' },
    });
    expect(bad.statusCode).toBe(401);
  });

  it('GET /api/auth/me returns the current user', async () => {
    await createUser({ email: 'a@example.com', name: 'Ana Silva' });
    const cookie = await loginCookie(app, 'a@example.com');
    const res = await app.inject({ method: 'GET', url: '/api/auth/me', headers: { cookie } });
    expect(res.statusCode).toBe(200);
    expect(res.json().user).toMatchObject({ email: 'a@example.com', name: 'Ana Silva' });
    expect(JSON.stringify(res.json())).not.toMatch(/passwordHash/);
  });

  it('logout clears the cookie', async () => {
    await createUser({ email: 'a@example.com' });
    const cookie = await loginCookie(app, 'a@example.com');
    const res = await app.inject({ method: 'POST', url: '/api/auth/logout', headers: { cookie } });
    expect(res.statusCode).toBe(200);
    const cleared = res.cookies.find((c) => c.name === 'vp_session');
    expect(cleared).toMatchObject({ value: '', path: '/' });
    expect(cleared!.expires!.getTime()).toBeLessThan(Date.now());
  });

  it('a deactivated user existing cookie stops working immediately (401)', async () => {
    const user = await createUser({ email: 'a@example.com' });
    const cookie = await loginCookie(app, 'a@example.com');
    expect(
      (await app.inject({ method: 'GET', url: '/api/auth/me', headers: { cookie } })).statusCode,
    ).toBe(200);
    await prisma.user.update({ where: { id: user.id }, data: { isActive: false } });
    expect(
      (await app.inject({ method: 'GET', url: '/api/auth/me', headers: { cookie } })).statusCode,
    ).toBe(401);
  });

  it('a deleted user existing cookie returns 401', async () => {
    const user = await createUser({ email: 'a@example.com' });
    const cookie = await loginCookie(app, 'a@example.com');
    await prisma.user.delete({ where: { id: user.id } });
    expect(
      (await app.inject({ method: 'GET', url: '/api/auth/me', headers: { cookie } })).statusCode,
    ).toBe(401);
  });

  it('role changes take effect on the next request (role read from DB, not the token)', async () => {
    const user = await createUser({ email: 'a@example.com', role: 'ADMIN' });
    const cookie = await loginCookie(app, 'a@example.com');
    // An admin-only route (GET /api/users is open to every member of the organization).
    const listOrganizations = () =>
      app.inject({ method: 'GET', url: '/api/organizations', headers: { cookie } });
    expect((await listOrganizations()).statusCode).toBe(200);
    await prisma.user.update({ where: { id: user.id }, data: { role: 'MEMBER' } });
    expect((await listOrganizations()).statusCode).toBe(403);
  });

  it('rate limits login attempts per IP (429 after 10/min)', async () => {
    const limited = await buildApp({ logger: false, loginRateLimitMax: 10 });
    try {
      let last = 0;
      for (let i = 0; i < 11; i++) {
        const res = await limited.inject({
          method: 'POST',
          url: '/api/auth/login',
          payload: { email: 'x@example.com', password: 'whatever' },
        });
        last = res.statusCode;
      }
      expect(last).toBe(429);
      expect((await limited.inject({ method: 'GET', url: '/health' })).statusCode).toBe(200);
    } finally {
      await limited.close();
    }
  });
});
