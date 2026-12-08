import { defineConfig } from 'vitest/config';

// Pure unit tests: no database or Redis (no globalSetup). Run locally with `pnpm test:unit`.
export default defineConfig({
  test: {
    include: ['test/unit/**/*.test.ts'],
    environment: 'node',
    env: {
      DATABASE_URL: 'postgresql://unused:unused@localhost:5432/unused',
      JWT_SECRET: 'test-secret-test-secret-test-secret-123',
      WEB_ORIGIN: 'http://localhost:3000',
      REDIS_URL: process.env.TEST_REDIS_URL ?? 'redis://localhost:6379',
      NODE_ENV: 'test',
    },
  },
});
