import { defineConfig } from 'vitest/config';

const TEST_DATABASE_URL =
  process.env.TEST_DATABASE_URL ??
  'postgresql://postgres:postgres@localhost:5432/vitalspulse_test?schema=public';

export default defineConfig({
  test: {
    include: ['test/**/*.test.ts'],
    environment: 'node',
    globalSetup: ['./test/support/global-setup.ts'],
    // Tests share one real database: run files sequentially.
    fileParallelism: false,
    env: {
      DATABASE_URL: TEST_DATABASE_URL,
      JWT_SECRET: 'test-secret-test-secret-test-secret-123',
      WEB_ORIGIN: 'http://localhost:3000',
      REDIS_URL: process.env.TEST_REDIS_URL ?? 'redis://localhost:6379',
      NODE_ENV: 'test',
    },
  },
});
