import path from 'node:path';
import type { NextConfig } from 'next';

const nextConfig: NextConfig = {
  // Standalone server for the Docker runtime image (apps/web/Dockerfile).
  output: 'standalone',
  // Monorepo root, so the standalone trace includes workspace packages and the
  // server lands at .next/standalone/apps/web/server.js.
  outputFileTracingRoot: path.join(import.meta.dirname, '../..'),
  // R2: 'use cache' is only for non-user-specific server content.
  cacheComponents: true,
  // Recommended for new Cache Components apps (silences the Next 16.5 warning).
  partialPrefetching: true,
  reactCompiler: true,
  transpilePackages: ['@vitalspulse/shared'],
};

export default nextConfig;
