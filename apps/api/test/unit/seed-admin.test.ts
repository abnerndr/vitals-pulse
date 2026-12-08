import { describe, expect, it } from 'vitest';
import { hashPassword } from '../../src/lib/password.js';
import {
  SeedConfigError,
  ensureAdmin,
  parseSeedEnv,
  type SeedUserRepository,
} from '../../src/lib/seed-admin.js';

const env = {
  SEED_ADMIN_NAME: 'Admin',
  SEED_ADMIN_EMAIL: 'Admin@Example.com',
  SEED_ADMIN_PASSWORD: 'change-me-please',
};

function fakeRepo() {
  const users = new Map<string, { name: string; passwordHash: string }>();
  const repo: SeedUserRepository = {
    hasActiveAdmin: async () => users.size > 0,
    findByEmail: async (email) => (users.has(email) ? { id: email } : null),
    createAdmin: async (d) => {
      users.set(d.email, { name: d.name, passwordHash: d.passwordHash });
    },
  };
  return { repo, users };
}

describe('parseSeedEnv', () => {
  it('parses and normalizes valid env', () => {
    const input = parseSeedEnv(env);
    expect(input).toMatchObject({ email: 'admin@example.com', role: 'ADMIN' });
  });

  it('lists missing variables', () => {
    expect(() => parseSeedEnv({ SEED_ADMIN_NAME: 'A' })).toThrow(
      /SEED_ADMIN_EMAIL, SEED_ADMIN_PASSWORD/,
    );
  });

  it('rejects invalid values with a clear message', () => {
    expect(() => parseSeedEnv({ ...env, SEED_ADMIN_PASSWORD: 'short' })).toThrow(SeedConfigError);
    expect(() => parseSeedEnv({ ...env, SEED_ADMIN_EMAIL: 'nope' })).toThrow(/Invalid SEED_ADMIN/);
  });
});

describe('ensureAdmin', () => {
  it('creates once with an argon2id hash and is a no-op the second time', async () => {
    const { repo, users } = fakeRepo();
    const input = parseSeedEnv(env);
    expect(await ensureAdmin(repo, () => input, hashPassword)).toBe('created');
    expect(await ensureAdmin(repo, () => input, hashPassword)).toBe('exists');
    expect(users.size).toBe(1);
    expect(users.get('admin@example.com')?.passwordHash.startsWith('$argon2id$')).toBe(true);
  });

  it('does not overwrite an existing user', async () => {
    const { repo, users } = fakeRepo();
    users.set('admin@example.com', { name: 'Original', passwordHash: 'orig' });
    await ensureAdmin(repo, () => parseSeedEnv(env), hashPassword);
    expect(users.get('admin@example.com')).toEqual({ name: 'Original', passwordHash: 'orig' });
  });

  it('skips without reading SEED_ADMIN_* when any admin exists', async () => {
    const { repo, users } = fakeRepo();
    users.set('other@example.com', { name: 'Other', passwordHash: 'x' });
    const getInput = () => parseSeedEnv({});
    expect(await ensureAdmin(repo, getInput, hashPassword)).toBe('exists');
  });

  it('fails clearly when no admin exists and SEED_ADMIN_* is missing', async () => {
    const { repo } = fakeRepo();
    await expect(ensureAdmin(repo, () => parseSeedEnv({}), hashPassword)).rejects.toThrow(
      SeedConfigError,
    );
  });
});
