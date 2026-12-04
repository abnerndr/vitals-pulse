import { createHash } from 'node:crypto';
import type { FastifyInstance } from 'fastify';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { HttpError } from '../src/lib/http-error.js';
import { prisma } from '../src/lib/prisma.js';
import { authenticateBearer, generateToken, hashToken, tokenStatus } from '../src/lib/tokens.js';
import { createUser, loginCookie, makeApp, resetAll } from './support/helpers.js';

describe('token helpers', () => {
  it('generates vps_live_ + 32 random bytes base64url, unique each time', () => {
    const a = generateToken();
    expect(a).toMatch(/^vps_live_[A-Za-z0-9_-]{43}$/);
    expect(generateToken()).not.toBe(a);
  });

  it('hashes with SHA-256 hex of the full token', () => {
    const t = 'vps_live_abc';
    expect(hashToken(t)).toBe(createHash('sha256').update(t).digest('hex'));
    expect(hashToken(t)).toMatch(/^[0-9a-f]{64}$/);
  });
});

describe('tokens API', () => {
  let app: FastifyInstance;
  let adminCookie: string;
  let memberCookie: string;
  let adminId: string;
  let projectId: string;

  beforeAll(async () => {
    app = await makeApp();
  });
  beforeEach(async () => {
    await resetAll();
    const admin = await createUser({ email: 'admin@example.com', role: 'ADMIN' });
    adminId = admin.id;
    await createUser({ email: 'member@example.com', role: 'MEMBER' });
    adminCookie = await loginCookie(app, 'admin@example.com');
    memberCookie = await loginCookie(app, 'member@example.com');
    projectId = (
      await prisma.project.create({
        data: {
          name: 'Loja',
          slug: 'loja',
          createdById: adminId,
          organizationId: admin.organizationId,
        },
      })
    ).id;
  });
  afterAll(async () => {
    await resetAll();
    await app.close();
    await prisma.$disconnect();
  });

  const call = (
    method: 'GET' | 'POST' | 'DELETE',
    url: string,
    cookie?: string,
    payload?: Record<string, unknown>,
  ) => app.inject({ method, url, headers: cookie ? { cookie } : {}, payload });

  const create = async (extra: Record<string, unknown> = {}) => {
    const res = await call('POST', '/api/tokens', adminCookie, {
      projectId,
      name: 'Cursor',
      ...extra,
    });
    expect(res.statusCode).toBe(201);
    return res.json().token as { id: string; token: string; tokenPrefix: string };
  };

  it('401 without a cookie', async () => {
    expect((await call('GET', '/api/tokens')).statusCode).toBe(401);
    expect((await call('POST', '/api/tokens', undefined, {})).statusCode).toBe(401);
    expect((await call('DELETE', '/api/tokens/x')).statusCode).toBe(401);
  });

  it('POST returns the secret once; DB stores only hash + prefix', async () => {
    const created = await create();
    expect(created.token).toMatch(/^vps_live_[A-Za-z0-9_-]{43}$/);
    expect(created.tokenPrefix).toBe(`${created.token.slice(0, 16)}…`);

    const row = await prisma.secretToken.findUniqueOrThrow({ where: { id: created.id } });
    expect(row.tokenHash).toBe(hashToken(created.token));
    expect(row.tokenPrefix).toBe(created.token.slice(0, 16));
    expect(row.createdById).toBe(adminId);
    expect(JSON.stringify(row)).not.toContain(created.token);
    expect(Object.values(row).some((v) => v === created.token)).toBe(false);
  });

  it('GET never exposes the secret or hash and shows status/project/createdBy', async () => {
    const created = await create();
    const res = await call('GET', '/api/tokens', memberCookie);
    expect(res.statusCode).toBe(200);
    expect(res.body).not.toContain(created.token);
    expect(res.body).not.toContain(hashToken(created.token));
    expect(res.body).not.toContain('tokenHash');
    const [t] = res.json().tokens;
    expect(t).toMatchObject({
      id: created.id,
      name: 'Cursor',
      project: { id: projectId, name: 'Loja', slug: 'loja' },
      tokenPrefix: created.tokenPrefix,
      createdBy: { id: adminId, name: 'Test User' },
      expiresAt: null,
      revokedAt: null,
      lastUsedAt: null,
      status: 'active',
    });
    expect(t.token).toBeUndefined();
  });

  it('POST sends Cache-Control: no-store', async () => {
    const res = await call('POST', '/api/tokens', adminCookie, { projectId, name: 'x' });
    expect(res.headers['cache-control']).toBe('no-store');
  });

  it('GET rejects an empty projectId with 400', async () => {
    expect((await call('GET', '/api/tokens?projectId=', adminCookie)).statusCode).toBe(400);
  });

  it('GET filters by projectId', async () => {
    await create();
    const owner = await prisma.user.findUniqueOrThrow({ where: { id: adminId } });
    const other = await prisma.project.create({
      data: {
        name: 'Outro',
        slug: 'outro',
        createdById: adminId,
        organizationId: owner.organizationId,
      },
    });
    expect(
      (await call('GET', `/api/tokens?projectId=${other.id}`, adminCookie)).json().tokens,
    ).toEqual([]);
    expect(
      (await call('GET', `/api/tokens?projectId=${projectId}`, adminCookie)).json().tokens,
    ).toHaveLength(1);
  });

  it('reports expired status', async () => {
    const created = await create();
    await prisma.secretToken.update({
      where: { id: created.id },
      data: { expiresAt: new Date(Date.now() - 1000) },
    });
    const [t] = (await call('GET', '/api/tokens', adminCookie)).json().tokens;
    expect(t.status).toBe('expired');
  });

  it('MEMBER gets 403 on POST and DELETE', async () => {
    const created = await create();
    expect(
      (await call('POST', '/api/tokens', memberCookie, { projectId, name: 'x' })).statusCode,
    ).toBe(403);
    expect((await call('DELETE', `/api/tokens/${created.id}`, memberCookie)).statusCode).toBe(403);
  });

  it('POST validates body, past expiresAt and unknown project', async () => {
    expect((await call('POST', '/api/tokens', adminCookie, { projectId })).statusCode).toBe(400);
    expect(
      (
        await call('POST', '/api/tokens', adminCookie, {
          projectId,
          name: 'x',
          expiresAt: new Date(Date.now() - 60_000).toISOString(),
        })
      ).statusCode,
    ).toBe(400);
    expect(
      (await call('POST', '/api/tokens', adminCookie, { projectId: 'nope', name: 'x' })).statusCode,
    ).toBe(404);
  });

  it('DELETE revokes (idempotent, 204), 404 when unknown, token then rejected', async () => {
    const created = await create();
    expect((await call('DELETE', `/api/tokens/${created.id}`, adminCookie)).statusCode).toBe(204);
    const first = await prisma.secretToken.findUniqueOrThrow({ where: { id: created.id } });
    expect(first.revokedAt).not.toBeNull();
    expect((await call('DELETE', `/api/tokens/${created.id}`, adminCookie)).statusCode).toBe(204);
    const second = await prisma.secretToken.findUniqueOrThrow({ where: { id: created.id } });
    expect(second.revokedAt).toEqual(first.revokedAt);
    expect((await call('DELETE', '/api/tokens/nope', adminCookie)).statusCode).toBe(404);
    const [t] = (await call('GET', '/api/tokens', adminCookie)).json().tokens;
    expect(t.status).toBe('revoked');
    await expect(authenticateBearer(`Bearer ${created.token}`)).rejects.toMatchObject({
      statusCode: 401,
    });
  });

  describe('authenticateBearer', () => {
    const reject = async (header: string | undefined) => {
      const err = await authenticateBearer(header).catch((e: unknown) => e);
      expect(err).toBeInstanceOf(HttpError);
      expect((err as HttpError).statusCode).toBe(401);
      return (err as HttpError).message;
    };

    it('accepts a valid token, returns project, no hash, and sets lastUsedAt', async () => {
      const created = await create();
      const result = await authenticateBearer(`Bearer ${created.token}`);
      await result.lastUsedUpdate;
      expect(result.project).toEqual({ id: projectId, name: 'Loja', slug: 'loja' });
      expect(Object.keys(result.token).sort()).toEqual(
        ['createdById', 'expiresAt', 'id', 'name', 'projectId', 'tokenPrefix'].sort(),
      );
      expect(JSON.stringify(result)).not.toContain(hashToken(created.token));
      const row = await prisma.secretToken.findUniqueOrThrow({ where: { id: created.id } });
      expect(row.lastUsedAt).not.toBeNull();
    });

    it('throttles lastUsedAt to one write per minute', async () => {
      const created = await create();
      await (
        await authenticateBearer(`Bearer ${created.token}`)
      ).lastUsedUpdate;
      const first = (await prisma.secretToken.findUniqueOrThrow({ where: { id: created.id } }))
        .lastUsedAt;
      await (
        await authenticateBearer(`Bearer ${created.token}`)
      ).lastUsedUpdate;
      const second = (await prisma.secretToken.findUniqueOrThrow({ where: { id: created.id } }))
        .lastUsedAt;
      expect(second).toEqual(first);
      const old = new Date(Date.now() - 120_000);
      await prisma.secretToken.update({ where: { id: created.id }, data: { lastUsedAt: old } });
      await (
        await authenticateBearer(`Bearer ${created.token}`)
      ).lastUsedUpdate;
      const third = (await prisma.secretToken.findUniqueOrThrow({ where: { id: created.id } }))
        .lastUsedAt;
      expect(third!.getTime()).toBeGreaterThan(old.getTime());
    });

    it('reports lastUsedAt write failures to the injected logger', async () => {
      const created = await create();
      const errors: unknown[] = [];
      // vi.spyOn restore breaks Prisma's delegate; swap the (writable) property by hand instead.
      const real = prisma.secretToken;
      const client = prisma as unknown as { secretToken: unknown };
      client.secretToken = {
        findUnique: real.findUnique.bind(real),
        updateMany: () => Promise.reject(new Error('db down')),
      };
      const result = await authenticateBearer(`Bearer ${created.token}`, {
        log: { error: (o) => errors.push(o) },
      });
      await result.lastUsedUpdate;
      client.secretToken = real;
      expect(errors).toHaveLength(1);
    });

    it('parses the scheme case-insensitively, tolerates extra spaces, rejects extra parts', async () => {
      const { token } = await create();
      for (const h of [
        `bearer ${token}`,
        `BEARER ${token}`,
        `Bearer   ${token}`,
        `Bearer ${token} `,
      ]) {
        expect((await authenticateBearer(h)).project.id).toBe(projectId);
      }
      await reject(`Bearer ${token} extra`);
      await reject(`Bearer a ${token}`);
      await reject(`Bearer`);
    });

    it('treats expiresAt === now as expired', () => {
      expect(tokenStatus({ revokedAt: null, expiresAt: new Date() })).toBe('expired');
      expect(tokenStatus({ revokedAt: null, expiresAt: new Date(Date.now() + 60_000) })).toBe(
        'active',
      );
    });

    it('rejects revoked, expired, unknown, malformed and missing with the same message', async () => {
      const revoked = await create();
      await prisma.secretToken.update({
        where: { id: revoked.id },
        data: { revokedAt: new Date() },
      });
      const expired = await create();
      await prisma.secretToken.update({
        where: { id: expired.id },
        data: { expiresAt: new Date(Date.now() - 1000) },
      });
      const msgs = await Promise.all([
        reject(`Bearer ${revoked.token}`),
        reject(`Bearer ${expired.token}`),
        reject(`Bearer ${generateToken()}`),
        reject('Bearer garbage'),
        reject('Bearer '),
        reject('Basic abc'),
        reject(revoked.token),
        reject(undefined),
        reject(''),
      ]);
      expect(new Set(msgs).size).toBe(1);
    });
  });
});
