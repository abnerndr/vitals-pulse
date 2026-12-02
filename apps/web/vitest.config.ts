import { fileURLToPath } from 'node:url';
import { defineConfig } from 'vitest/config';

// Only pure lib functions are unit-tested here (node environment, no DOM).
export default defineConfig({
  resolve: { alias: { '@': fileURLToPath(new URL('./src', import.meta.url)) } },
  test: { environment: 'node', include: ['src/**/*.test.ts'] },
});
