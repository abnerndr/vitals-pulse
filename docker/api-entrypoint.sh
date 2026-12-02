#!/bin/sh
# Container entrypoint for the API: apply migrations, seed the initial admin
# (idempotent), then start the server. Any failure aborts the container (set -e).
set -eu

# Allow `docker run <image> <cmd>` / `docker exec`-style overrides (e.g. sh) without migrating.
[ "$#" -gt 0 ] && exec "$@"

echo "[entrypoint] prisma migrate deploy"
prisma migrate deploy

echo "[entrypoint] seed (idempotent)"
node dist-seed/prisma/seed.js

echo "[entrypoint] starting API on port ${PORT:-3333}"
exec node dist/server.js
