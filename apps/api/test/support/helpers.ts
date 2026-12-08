import type { FastifyInstance } from 'fastify';
import { buildApp } from '../../src/app.js';
import { hashPassword } from '../../src/lib/password.js';
import { prisma } from '../../src/lib/prisma.js';

export const PASSWORD = 'correct-horse-battery';

export async function makeApp(): Promise<FastifyInstance> {
  const app = await buildApp({ logger: false, loginRateLimitMax: 1000 });
  await app.ready();
  return app;
}

export async function resetUsers(): Promise<void> {
  await prisma.invitation.deleteMany();
  await prisma.user.deleteMany();
  await prisma.organization.deleteMany();
}

/** Clears everything user-linked (projects restrict user deletion; items/runs/tokens cascade). */
export async function resetAll(): Promise<void> {
  await prisma.usageLog.deleteMany();
  await prisma.invitation.deleteMany();
  await prisma.project.deleteMany();
  await prisma.user.deleteMany();
  await prisma.organization.deleteMany();
}

export async function createUser(
  overrides: Partial<{
    name: string;
    email: string;
    role: 'ADMIN' | 'MEMBER';
    isActive: boolean;
    password: string;
    organizationId: string;
  }> = {},
) {
  const { password = PASSWORD, organizationId, ...rest } = overrides;
  // Tests that create several users without an org share the oldest one, matching the
  // single-tenant fixtures. Pass organizationId to place a user in another organization.
  const orgId =
    organizationId ??
    (await prisma.organization.findFirst({ orderBy: { createdAt: 'asc' }, select: { id: true } }))
      ?.id ??
    (
      await prisma.organization.create({
        data: { name: 'Org', slug: `org-${Math.random().toString(36).slice(2)}` },
      })
    ).id;
  return prisma.user.create({
    data: {
      name: 'Test User',
      email: `user-${Math.random().toString(36).slice(2)}@example.com`,
      role: 'MEMBER',
      ...rest,
      organizationId: orgId,
      passwordHash: await hashPassword(password),
    },
  });
}

/** Logs in through the real route and returns the Cookie header value. */
export async function loginCookie(
  app: FastifyInstance,
  email: string,
  password = PASSWORD,
): Promise<string> {
  const res = await app.inject({
    method: 'POST',
    url: '/api/auth/login',
    payload: { email, password },
  });
  if (res.statusCode !== 200) throw new Error(`login failed: ${res.statusCode} ${res.body}`);
  const cookie = res.cookies.find((c) => c.name === 'vp_session');
  if (!cookie) throw new Error('no session cookie');
  return `vp_session=${cookie.value}`;
}

/** A user, a project and one monitored item (BOTH strategies by default). */
export async function seedItem(overrides: Record<string, unknown> = {}) {
  const user = await createUser();
  const project = await prisma.project.create({
    data: {
      name: 'P',
      slug: `p-${Math.random().toString(36).slice(2)}`,
      createdById: user.id,
      organizationId: user.organizationId,
    },
  });
  const item = await prisma.monitoredItem.create({
    data: {
      projectId: project.id,
      label: 'Home',
      url: 'https://example.com/',
      strategy: 'BOTH',
      cronExpression: '0 8 * * *',
      scheduleSummary: 'Todo dia às 08:00',
      ...overrides,
    },
  });
  return { user, project, item };
}
