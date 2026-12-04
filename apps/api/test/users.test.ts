import type { FastifyInstance } from 'fastify';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { prisma } from '../src/lib/prisma.js';
import { PASSWORD, createUser, loginCookie, makeApp, resetUsers } from './support/helpers.js';

describe('users, organizations and invitations', () => {
  let app: FastifyInstance;
  let adminCookie: string;
  let adminId: string;
  let memberCookie: string;

  beforeAll(async () => {
    app = await makeApp();
  });
  beforeEach(async () => {
    await resetUsers();
    adminId = (await createUser({ email: 'admin@example.com', role: 'ADMIN' })).id;
    await createUser({ email: 'member@example.com', role: 'MEMBER' });
    adminCookie = await loginCookie(app, 'admin@example.com');
    memberCookie = await loginCookie(app, 'member@example.com');
  });
  afterAll(async () => {
    await resetUsers();
    await app.close();
    await prisma.$disconnect();
  });

  const call = (
    method: 'GET' | 'POST' | 'PATCH',
    url: string,
    cookie?: string,
    payload?: Record<string, unknown>,
  ) => app.inject({ method, url, headers: cookie ? { cookie } : {}, payload });

  it('401 without a cookie on every users route', async () => {
    expect((await call('GET', '/api/users')).statusCode).toBe(401);
    expect((await call('POST', '/api/users', undefined, {})).statusCode).toBe(401);
    expect((await call('PATCH', '/api/users/x', undefined, { name: 'Zed' })).statusCode).toBe(401);
  });

  it('MEMBER adds a user to their own organization and cannot edit accounts', async () => {
    const mine = (await call('GET', '/api/users', memberCookie)).json().users;
    expect(mine).toHaveLength(2);
    const create = await call('POST', '/api/users', memberCookie, {
      name: 'New',
      email: 'new@example.com',
      password: PASSWORD,
    });
    expect(create.statusCode).toBe(201);
    expect(create.json().user.organization.id).toBe(mine[0].organization.id);
    expect(
      (
        await call('POST', '/api/users', memberCookie, {
          name: 'Admin Ilegal',
          email: 'root@example.com',
          password: PASSWORD,
          role: 'ADMIN',
        })
      ).statusCode,
    ).toBe(403);
    expect(
      (await call('PATCH', `/api/users/${adminId}`, memberCookie, { name: 'Zed' })).statusCode,
    ).toBe(403);
  });

  it('ADMIN lists users without passwordHash', async () => {
    const res = await call('GET', '/api/users', adminCookie);
    expect(res.statusCode).toBe(200);
    const { users } = res.json();
    expect(users).toHaveLength(2);
    expect(JSON.stringify(res.json())).not.toMatch(/passwordHash|argon2/);
    expect(users[0]).toHaveProperty('lastLoginAt');
  });

  it('ADMIN creates a user (default role MEMBER) who can then log in', async () => {
    const res = await call('POST', '/api/users', adminCookie, {
      name: 'Nova Pessoa',
      email: 'Nova@Example.com',
      password: 'a-long-password',
    });
    expect(res.statusCode).toBe(201);
    expect(res.json().user).toMatchObject({
      name: 'Nova Pessoa',
      email: 'nova@example.com',
      role: 'MEMBER',
      isActive: true,
    });
    expect(JSON.stringify(res.json())).not.toMatch(/passwordHash/);
    const stored = await prisma.user.findUniqueOrThrow({ where: { email: 'nova@example.com' } });
    expect(stored.passwordHash.startsWith('$argon2id$')).toBe(true);
    await loginCookie(app, 'nova@example.com', 'a-long-password');
  });

  it('409 on duplicate email, 400 on invalid body', async () => {
    const dup = await call('POST', '/api/users', adminCookie, {
      name: 'Dup',
      email: 'member@example.com',
      password: PASSWORD,
    });
    expect(dup.statusCode).toBe(409);
    expect(dup.json()).toHaveProperty('error');
    const bad = await call('POST', '/api/users', adminCookie, { name: 'x', email: 'nope' });
    expect(bad.statusCode).toBe(400);
    expect(bad.json().issues.length).toBeGreaterThan(0);
  });

  it('ADMIN deactivates a user; that user is then locked out and cannot log in', async () => {
    const member = await prisma.user.findUniqueOrThrow({ where: { email: 'member@example.com' } });
    const res = await call('PATCH', `/api/users/${member.id}`, adminCookie, { isActive: false });
    expect(res.statusCode).toBe(200);
    expect(res.json().user).toMatchObject({ id: member.id, isActive: false });
    expect((await call('GET', '/api/auth/me', memberCookie)).statusCode).toBe(401);
    const relogin = await app.inject({
      method: 'POST',
      url: '/api/auth/login',
      payload: { email: 'member@example.com', password: PASSWORD },
    });
    expect(relogin.statusCode).toBe(401);
  });

  it('ADMIN can change name/role and reset password', async () => {
    const member = await prisma.user.findUniqueOrThrow({ where: { email: 'member@example.com' } });
    const res = await call('PATCH', `/api/users/${member.id}`, adminCookie, {
      name: 'Renomeado',
      role: 'ADMIN',
      password: 'brand-new-password',
    });
    expect(res.statusCode).toBe(200);
    expect(res.json().user).toMatchObject({ name: 'Renomeado', role: 'ADMIN' });
    await loginCookie(app, 'member@example.com', 'brand-new-password');
  });

  it('ADMIN cannot deactivate or demote themselves (400) but can edit their name', async () => {
    const deact = await call('PATCH', `/api/users/${adminId}`, adminCookie, { isActive: false });
    expect(deact.statusCode).toBe(400);
    const demote = await call('PATCH', `/api/users/${adminId}`, adminCookie, { role: 'MEMBER' });
    expect(demote.statusCode).toBe(400);
    const stored = await prisma.user.findUniqueOrThrow({ where: { id: adminId } });
    expect(stored).toMatchObject({ role: 'ADMIN', isActive: true });
    const rename = await call('PATCH', `/api/users/${adminId}`, adminCookie, { name: 'Chefe' });
    expect(rename.statusCode).toBe(200);
  });

  it('PATCH 404 for unknown id, 409 when changing email to an existing one, 400 on empty body', async () => {
    expect(
      (await call('PATCH', '/api/users/does-not-exist', adminCookie, { name: 'Zed' })).statusCode,
    ).toBe(404);
    const member = await prisma.user.findUniqueOrThrow({ where: { email: 'member@example.com' } });
    const clash = await call('PATCH', `/api/users/${member.id}`, adminCookie, {
      email: 'admin@example.com',
    });
    expect(clash.statusCode).toBe(409);
    expect((await call('PATCH', `/api/users/${member.id}`, adminCookie, {})).statusCode).toBe(400);
  });

  it('invite joins the caller organization or lets the person create their own', async () => {
    const joined = await call('POST', '/api/invitations', memberCookie, {
      email: 'join@example.com',
      joinOrganization: true,
    });
    expect(joined.statusCode).toBe(201);
    expect(joined.json().invitation.joinOrganization).toBe(true);
    const preview = await call(
      'GET',
      `/api/invitations/preview?token=${encodeURIComponent(joined.json().token)}`,
    );
    expect(preview.statusCode).toBe(200);
    expect(preview.json().email).toBe('join@example.com');
    expect(preview.json().organizationName).toBeTruthy();

    const accepted = await app.inject({
      method: 'POST',
      url: '/api/invitations/accept',
      payload: { token: joined.json().token, name: 'Joana', password: PASSWORD },
    });
    expect(accepted.statusCode).toBe(201);
    expect(accepted.json().user.organization.id).toBe(joined.json().invitation.organization.id);

    const open = await call('POST', '/api/invitations', memberCookie, {
      email: 'own@example.com',
      joinOrganization: false,
    });
    expect(open.statusCode).toBe(201);
    expect(open.json().invitation.organization).toBeNull();
    expect(
      (
        await app.inject({
          method: 'POST',
          url: '/api/invitations/accept',
          payload: { token: open.json().token, name: 'Otavio', password: PASSWORD },
        })
      ).statusCode,
    ).toBe(400);
    const created = await app.inject({
      method: 'POST',
      url: '/api/invitations/accept',
      payload: {
        token: open.json().token,
        name: 'Otavio',
        password: PASSWORD,
        organizationName: 'Otavio LTDA',
      },
    });
    expect(created.statusCode).toBe(201);
    expect(created.json().user).toMatchObject({
      role: 'MEMBER',
      organization: { name: 'Otavio LTDA' },
    });

    expect((await call('GET', '/api/organizations', memberCookie)).statusCode).toBe(403);
    const orgs = await call('GET', '/api/organizations', adminCookie);
    expect(orgs.statusCode).toBe(200);
    expect(orgs.json().organizations.map((o: { name: string }) => o.name)).toContain('Otavio LTDA');

    const outsiderCookie = await loginCookie(app, 'own@example.com');
    expect((await call('GET', '/api/users', outsiderCookie)).json().users).toHaveLength(1);
    expect((await call('GET', '/api/users', adminCookie)).json().users.length).toBeGreaterThan(1);
  });
});
