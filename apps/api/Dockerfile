# Build context: repository root (docker build -f apps/api/Dockerfile .)
FROM node:22-slim AS base
ENV PNPM_HOME=/pnpm PATH=/pnpm:$PATH
RUN corepack enable && apt-get update -y && apt-get install -y --no-install-recommends openssl ca-certificates && rm -rf /var/lib/apt/lists/*
WORKDIR /repo

FROM base AS build
COPY pnpm-lock.yaml pnpm-workspace.yaml package.json tsconfig.base.json ./
COPY packages/shared/package.json packages/shared/
COPY apps/api/package.json apps/api/
RUN pnpm install --frozen-lockfile --filter @vitalspulse/api...
COPY packages/shared packages/shared
COPY apps/api apps/api
RUN pnpm --filter @vitalspulse/shared build \
 && pnpm --filter @vitalspulse/api db:generate \
 && pnpm --filter @vitalspulse/api build \
 && pnpm --filter @vitalspulse/api deploy --prod --legacy /out \
 && cp -r apps/api/dist apps/api/prisma apps/api/prisma.config.ts apps/api/src /out/

FROM node:22-slim AS runtime
RUN apt-get update -y && apt-get install -y --no-install-recommends openssl ca-certificates && rm -rf /var/lib/apt/lists/*
ENV NODE_ENV=production PORT=3333
WORKDIR /app
COPY --from=build --chown=node:node /out /app
USER node
EXPOSE 3333
# dist/server.js is created in T03 (Fastify server).
CMD ["node", "dist/server.js"]
