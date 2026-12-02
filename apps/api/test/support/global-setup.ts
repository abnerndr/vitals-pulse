import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import pg from 'pg';

/** Resets the test DB without the Prisma CLI: drop schema, replay every migration.sql in order. */
export default async function setup(): Promise<void> {
  const url = process.env.TEST_DATABASE_URL ?? process.env.DATABASE_URL;
  const connectionString =
    url && url.includes('vitalspulse_test')
      ? url
      : 'postgresql://postgres:postgres@localhost:5432/vitalspulse_test?schema=public';
  if (!connectionString.includes('vitalspulse_test')) {
    throw new Error('Refusing to reset a database that is not vitalspulse_test');
  }
  const migrationsDir = join(
    fileURLToPath(new URL('.', import.meta.url)),
    '..',
    '..',
    'prisma',
    'migrations',
  );
  const folders = readdirSync(migrationsDir, { withFileTypes: true })
    .filter((d) => d.isDirectory())
    .map((d) => d.name)
    .sort();
  const client = new pg.Client({ connectionString });
  await client.connect();
  try {
    await client.query('DROP SCHEMA public CASCADE; CREATE SCHEMA public;');
    for (const folder of folders) {
      await client.query(readFileSync(join(migrationsDir, folder, 'migration.sql'), 'utf8'));
    }
  } finally {
    await client.end();
  }
}
