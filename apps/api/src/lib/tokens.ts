import { createHash, randomBytes } from 'node:crypto';
import type { TokenStatus } from '@vitalspulse/shared';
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

export function tokenStatus(t: { revokedAt: Date | null; expiresAt: Date | null }): TokenStatus {
  if (t.revokedAt) return 'revoked';
  if (t.expiresAt && t.expiresAt.getTime() <= Date.now()) return 'expired';
  return 'active';
}

// One message for every failure reason, so callers cannot probe which tokens exist.
const invalid = () => new HttpError(401, 'Token inválido');

// RFC 7235: scheme is case-insensitive, separated by 1+ spaces; exactly one token follows.
// Trailing whitespace is tolerated (some proxies/clients append it); embedded spaces are not.
const BEARER = /^bearer +(\S+) *$/i;

interface Logger {
  error: (obj: unknown, msg?: string) => void;
}

export interface BearerOptions {
  /** Where lastUsedAt write failures are reported (pass `request.log`); defaults to console. */
  log?: Logger;
}

/**
 * Validates an `Authorization: Bearer <secret>` header (used by /mcp). The secret is never
 * compared as a string: the DB looks it up by its unique SHA-256 hash. Revocation and expiry
 * are checked on every call (no caching). tokenHash is never selected nor returned.
 *
 * `lastUsedUpdate` resolves once the throttled lastUsedAt write settles (never rejects);
 * callers do not need to await it.
 */
export async function authenticateBearer(
  authorizationHeader: string | undefined,
  opts: BearerOptions = {},
) {
  const secret = BEARER.exec(authorizationHeader ?? '')?.[1];
  if (!secret || !secret.startsWith(TOKEN_PREFIX)) throw invalid();

  const found = await prisma.secretToken.findUnique({
    where: { tokenHash: hashToken(secret) },
    select: {
      id: true,
      name: true,
      projectId: true,
      tokenPrefix: true,
      expiresAt: true,
      revokedAt: true,
      createdById: true,
      project: { select: { id: true, name: true, slug: true } },
    },
  });
  if (!found || tokenStatus(found) !== 'active') throw invalid();

  // Fire-and-forget, throttled in SQL (at most one write per minute per token).
  const now = new Date();
  const lastUsedUpdate: Promise<void> = prisma.secretToken
    .updateMany({
      where: {
        id: found.id,
        OR: [
          { lastUsedAt: null },
          { lastUsedAt: { lt: new Date(now.getTime() - LAST_USED_THROTTLE_MS) } },
        ],
      },
      data: { lastUsedAt: now },
    })
    .then(
      () => undefined,
      (err: unknown) => (opts.log ?? console).error({ err }, 'failed to update token lastUsedAt'),
    );

  const { id, name, projectId, tokenPrefix, expiresAt, createdById, project } = found;
  return {
    token: { id, name, projectId, tokenPrefix, expiresAt, createdById },
    project,
    lastUsedUpdate,
  };
}
