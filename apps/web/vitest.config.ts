import { defineConfig } from 'vitest/config';

// Only pure lib functions are unit-tested here (node environment, no DOM).
export default defineConfig({
  test: { environment: 'node', include: ['src/**/*.test.ts'] },
});
