import { describe, expect, it } from 'vitest';
import { buildApp } from '../src/app.js';
import { loadEnv } from '../src/config/env.js';

const base = {
  DATABASE_URL: 'postgresql://x',
  JWT_SECRET: 'x'.repeat(32),
  WEB_ORIGIN: 'http://localhost:3000',
  REDIS_URL: 'redis://localhost:6379',
};

describe('session cookie attributes', () => {
  it('is Secure in production and carries COOKIE_DOMAIN when set', async () => {
    const { createUser, resetUsers } = await import('./support/helpers.js');
    const { prisma } = await import('../src/lib/prisma.js');
    await resetUsers();
    await createUser({ email: 'p@example.com' });
    const app = await buildApp({
      logger: false,
      env: loadEnv({
        ...base,
        ...process.env,
        NODE_ENV: 'production',
        COOKIE_DOMAIN: 'example.com',
      }),
    });
    const res = await app.inject({
      method: 'POST',
      url: '/api/auth/login',
      payload: { email: 'p@example.com', password: 'correct-horse-battery' },
    });
    expect(res.cookies[0]).toMatchObject({ secure: true, domain: 'example.com', httpOnly: true });
    await app.close();
    await resetUsers();
    await prisma.$disconnect();
  });
});
