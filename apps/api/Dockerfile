# syntax=docker/dockerfile:1
# VitalsPulse API image. Build context: repository root.
#   docker build -f apps/api/Dockerfile -t vitalspulse-api .
#
# Runtime layout (/app): dist/ (server), dist-seed/ (compiled seed), prisma/ (schema +
# migrations), prisma.config.ts and a production-only node_modules (via `pnpm deploy`).
# The Prisma client is committed (src/generated/prisma) and uses the WASM query compiler,
# so no `prisma generate` and no query engine are needed. Only `prisma migrate deploy`
# needs the schema-engine binary, which is downloaded at BUILD time (step below).

FROM node:22-slim AS base
ENV PNPM_HOME=/pnpm PATH=/pnpm:$PATH CI=true
# openssl: required by the Prisma schema engine (debian-openssl-3.0.x). ca-certificates: TLS.
RUN corepack enable \
 && apt-get update -y \
 && apt-get install -y --no-install-recommends openssl ca-certificates \
 && rm -rf /var/lib/apt/lists/*
WORKDIR /repo

FROM base AS build
# All workspace manifests are needed so --frozen-lockfile sees the same workspace as the lockfile.
COPY pnpm-lock.yaml pnpm-workspace.yaml package.json tsconfig.base.json ./
COPY packages/shared/package.json packages/shared/
COPY apps/api/package.json apps/api/
COPY apps/web/package.json apps/web/
RUN pnpm install --frozen-lockfile --filter @vitalspulse/api...
COPY packages/shared packages/shared
COPY apps/api apps/api
# build = tsc (dist/) + tsc for the seed (dist-seed/). `pnpm deploy` also copies the package
# sources (no "files" field), so they are pruned; dist/prisma/config are copied explicitly.
RUN pnpm --filter @vitalspulse/shared build \
 && pnpm --filter @vitalspulse/api build \
 && pnpm --filter @vitalspulse/api deploy --prod --legacy /out \
 && cd /out \
 && rm -rf src test Dockerfile vitest.config.ts tsconfig*.json .env* \
 && cd /repo \
 && cp -r apps/api/dist apps/api/dist-seed apps/api/prisma apps/api/prisma.config.ts /out/
COPY docker/api-entrypoint.sh /out/docker-entrypoint.sh
# Fetch the Prisma schema-engine NOW (needs network to binaries.prisma.sh) so `migrate deploy`
# never downloads anything at container start. Fails the build if the binary is missing.
RUN cd /out \
 && ./node_modules/.bin/prisma --version \
 && find /out/node_modules/ -name 'schema-engine-*' -type f | grep . \
 && chmod +x /out/docker-entrypoint.sh

FROM node:22-slim AS runtime
RUN apt-get update -y \
 && apt-get install -y --no-install-recommends openssl ca-certificates tini \
 && rm -rf /var/lib/apt/lists/*
ENV NODE_ENV=production PORT=3333 PATH=/app/node_modules/.bin:$PATH
WORKDIR /app
COPY --from=build --chown=node:node /out /app
USER node
EXPOSE 3333
# Start period covers migrate + seed at boot.
HEALTHCHECK --interval=30s --timeout=5s --start-period=60s --retries=3 \
  CMD ["node", "-e", "fetch('http://127.0.0.1:'+(process.env.PORT||3333)+'/health').then(r=>process.exit(r.ok?0:1),()=>process.exit(1))"]
# tini = PID 1 (signal forwarding / zombie reaping). Single replica only: node-cron runs inside the API.
ENTRYPOINT ["/usr/bin/tini", "--", "/app/docker-entrypoint.sh"]
