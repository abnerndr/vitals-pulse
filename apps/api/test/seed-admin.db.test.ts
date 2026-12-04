import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { prisma } from '../src/lib/prisma.js';
import { hashPassword } from '../src/lib/password.js';
import { ensureAdmin, parseSeedEnv } from '../src/lib/seed-admin.js';

const env = {
  SEED_ADMIN_NAME: 'Admin',
  SEED_ADMIN_EMAIL: 'seed-admin@example.com',
  SEED_ADMIN_PASSWORD: 'change-me-please',
};

const repo = {
  hasActiveAdmin: async () =>
    (await prisma.user.count({ where: { role: 'ADMIN', isActive: true } })) > 0,
  findByEmail: (email: string) =>
    prisma.user.findUnique({ where: { email }, select: { id: true } }),
  createAdmin: async (data: { name: string; email: string; passwordHash: string }) => {
    const org = await prisma.organization.create({
      data: { name: 'VitalsPulse', slug: `seed-${Date.now().toString(36)}` },
    });
    await prisma.user.create({ data: { ...data, role: 'ADMIN', organizationId: org.id } });
  },
};

describe('seed admin against the real database', () => {
  beforeEach(async () => {
    await prisma.user.deleteMany();
    await prisma.organization.deleteMany();
  });
  afterAll(async () => {
    await prisma.user.deleteMany();
    await prisma.organization.deleteMany();
    await prisma.$disconnect();
  });

  it('is idempotent: one ADMIN with an argon2id hash, second run is a no-op', async () => {
    const input = parseSeedEnv(env);
    expect(await ensureAdmin(repo, () => input, hashPassword)).toBe('created');
    const first = await prisma.user.findMany();
    expect(await ensureAdmin(repo, () => input, hashPassword)).toBe('exists');
    const second = await prisma.user.findMany();

    expect(second).toHaveLength(1);
    expect(second[0]).toMatchObject({ role: 'ADMIN', isActive: true });
    expect(second[0]!.passwordHash.startsWith('$argon2id$')).toBe(true);
    expect(second[0]!.passwordHash).toBe(first[0]!.passwordHash);
  });
});
