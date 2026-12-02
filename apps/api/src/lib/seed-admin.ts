import { createUserSchema, type CreateUserInput } from '@vitalspulse/shared';

export interface SeedUserRepository {
  hasActiveAdmin(): Promise<boolean>;
  findByEmail(email: string): Promise<{ id: string } | null>;
  createAdmin(data: { name: string; email: string; passwordHash: string }): Promise<void>;
}

export class SeedConfigError extends Error {}

/** Reads SEED_ADMIN_* and validates with the shared create-user schema (role forced to ADMIN). */
export function parseSeedEnv(env: Record<string, string | undefined>): CreateUserInput {
  const missing = ['SEED_ADMIN_NAME', 'SEED_ADMIN_EMAIL', 'SEED_ADMIN_PASSWORD'].filter(
    (key) => !env[key],
  );
  if (missing.length > 0) {
    throw new SeedConfigError(`Missing required environment variables: ${missing.join(', ')}`);
  }
  const parsed = createUserSchema.safeParse({
    name: env.SEED_ADMIN_NAME,
    email: env.SEED_ADMIN_EMAIL,
    password: env.SEED_ADMIN_PASSWORD,
    role: 'ADMIN',
  });
  if (!parsed.success) {
    const details = parsed.error.issues
      .map((i) => `${i.path.join('.') || 'input'}: ${i.message}`)
      .join('; ');
    throw new SeedConfigError(`Invalid SEED_ADMIN_* values: ${details}`);
  }
  return parsed.data;
}

/**
 * Idempotent bootstrap: does nothing if ANY active ADMIN already exists (SEED_ADMIN_* may then be
 * absent, rotated or removed) or if a user with the seed email exists. `getInput` is only called
 * when an admin must be created, so missing SEED_ADMIN_* only fails on a database with no admin.
 */
export async function ensureAdmin(
  repo: SeedUserRepository,
  getInput: () => CreateUserInput,
  hash: (password: string) => Promise<string>,
): Promise<'created' | 'exists'> {
  if (await repo.hasActiveAdmin()) return 'exists';
  const input = getInput();
  if (await repo.findByEmail(input.email)) return 'exists';
  await repo.createAdmin({
    name: input.name,
    email: input.email,
    passwordHash: await hash(input.password),
  });
  return 'created';
}
