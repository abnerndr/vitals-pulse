import 'dotenv/config';
import { PrismaPg } from '@prisma/adapter-pg';
import { PrismaClient } from '../src/generated/prisma/client.js';
import { hashPassword } from '../src/lib/password.js';
import { SeedConfigError, ensureAdmin, parseSeedEnv } from '../src/lib/seed-admin.js';

async function main(): Promise<void> {
  const input = parseSeedEnv(process.env);
  const connectionString = process.env.DATABASE_URL;
  if (!connectionString)
    throw new SeedConfigError('Missing required environment variables: DATABASE_URL');
  const prisma = new PrismaClient({ adapter: new PrismaPg({ connectionString }) });
  try {
    const result = await ensureAdmin(
      {
        findByEmail: (email) => prisma.user.findUnique({ where: { email }, select: { id: true } }),
        createAdmin: async (data) => {
          await prisma.user.create({ data: { ...data, role: 'ADMIN' } });
        },
      },
      input,
      hashPassword,
    );
    console.log(
      result === 'created'
        ? `Seed: created ADMIN user ${input.email}`
        : `Seed: user ${input.email} already exists, nothing to do`,
    );
  } finally {
    await prisma.$disconnect();
  }
}

main().catch((err: unknown) => {
  console.error(`Seed failed: ${err instanceof Error ? err.message : String(err)}`);
  process.exit(1);
});
