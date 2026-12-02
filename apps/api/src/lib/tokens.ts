import { createHash, randomBytes } from 'node:crypto';
import { HttpError } from './http-error.js';
import { prisma } from './prisma.js';

export const TOKEN_PREFIX = 'vps_live_';
/** Visible characters stored (and shown masked) to identify a token, e.g. `vps_live_8f3aXyZ`. */
export const TOKEN_PREFIX_LENGTH = 16;
const LAST_USED_THROTTLE_MS = 60_000;

export function generateToken(): string {
  return TOKEN_PREFIX + randomBytes(32).toString('base64url');
}

/** SHA-256 hex of the full token. The token is high-entropy, so a fast hash is appropriate. */
export function hashToken(token: string): string {
  return createHash('sha256').update(token).digest('hex');
}

export type TokenStatus = 'active' | 'revoked' | 'expired';

export function tokenStatus(t: { revokedAt: Date | null; expiresAt: Date | null }): TokenStatus {
  if (t.revokedAt) return 'revoked';
  if (t.expiresAt && t.expiresAt.getTime() <= Date.now()) return 'expired';
  return 'active';
}

// One message for every failure reason, so callers cannot probe which tokens exist.
const invalid = () => new HttpError(401, 'Token inválido');

/**
 * Validates an `Authorization: Bearer <secret>` header (used by /mcp). The secret is never
 * compared as a string: the DB looks it up by its unique SHA-256 hash. Revocation and expiry
 * are checked on every call (no caching).
 */
export async function authenticateBearer(authorizationHeader: string | undefined) {
  const match = /^Bearer (\S+)$/.exec(authorizationHeader ?? '');
  const secret = match?.[1];
  if (!secret || !secret.startsWith(TOKEN_PREFIX)) throw invalid();

  const token = await prisma.secretToken.findUnique({
    where: { tokenHash: hashToken(secret) },
    include: { project: { select: { id: true, name: true, slug: true } } },
  });
  if (!token || tokenStatus(token) !== 'active') throw invalid();

  // Fire-and-forget, throttled in SQL (at most one write per minute per token).
  const now = new Date();
  prisma.secretToken
    .updateMany({
      where: {
        id: token.id,
        OR: [
          { lastUsedAt: null },
          { lastUsedAt: { lt: new Date(now.getTime() - LAST_USED_THROTTLE_MS) } },
        ],
      },
      data: { lastUsedAt: now },
    })
    .catch((err: unknown) => console.error('failed to update token lastUsedAt', err));

  const { project, ...rest } = token;
  return { token: rest, project };
}
