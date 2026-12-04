import { createTokenSchema, idSchema, type TokenResponse } from '@vitalspulse/shared';
import type { FastifyPluginAsync } from 'fastify';
import type { Prisma } from '../generated/prisma/client.js';
import { isPlatformAdmin } from '../lib/access.js';
import { HttpError } from '../lib/http-error.js';
import { prisma } from '../lib/prisma.js';
import { generateToken, hashToken, TOKEN_PREFIX_LENGTH, tokenStatus } from '../lib/tokens.js';
import { parseWith } from '../lib/validate.js';
import { requireRole } from '../plugins/auth.js';

// Explicit select: tokenHash is never loaded for responses.
const select = {
  id: true,
  name: true,
  tokenPrefix: true,
  createdAt: true,
  expiresAt: true,
  revokedAt: true,
  lastUsedAt: true,
  project: { select: { id: true, name: true, slug: true } },
  createdBy: { select: { id: true, name: true } },
} as const;

type Row = Prisma.SecretTokenGetPayload<{ select: typeof select }>;

const iso = (d: Date | null) => (d ? d.toISOString() : null);

function toResponse(t: Row): TokenResponse {
  return {
    id: t.id,
    name: t.name,
    project: t.project,
    tokenPrefix: `${t.tokenPrefix}…`,
    createdBy: t.createdBy,
    createdAt: t.createdAt.toISOString(),
    expiresAt: iso(t.expiresAt),
    revokedAt: iso(t.revokedAt),
    lastUsedAt: iso(t.lastUsedAt),
    status: tokenStatus(t),
  };
}

export const tokenRoutes: FastifyPluginAsync = async (app) => {
  const auth = { preHandler: [app.requireAuth] };
  // R4: only ADMIN creates/revokes; 401 before 403, both before body validation.
  const adminOnly = { preHandler: [app.requireAuth, requireRole('ADMIN')] };

  app.get<{ Querystring: { projectId?: string } }>('/api/tokens', auth, async (request) => {
    const projectId =
      request.query.projectId === undefined
        ? undefined
        : parseWith(idSchema, request.query.projectId);
    const tokens = await prisma.secretToken.findMany({
      where: {
        ...(projectId ? { projectId } : {}),
        ...(isPlatformAdmin(request.user)
          ? {}
          : { project: { organizationId: request.user.organizationId } }),
      },
      select,
      orderBy: { createdAt: 'desc' },
    });
    return { tokens: tokens.map(toResponse) };
  });

  app.post('/api/tokens', adminOnly, async (request, reply) => {
    const { projectId, name, expiresAt } = parseWith(createTokenSchema, request.body);
    const project = await prisma.project.findUnique({
      where: { id: projectId },
      select: { id: true },
    });
    if (!project) throw new HttpError(404, 'Projeto não encontrado');

    const secret = generateToken();
    const created = await prisma.secretToken.create({
      data: {
        projectId,
        name,
        tokenHash: hashToken(secret),
        tokenPrefix: secret.slice(0, TOKEN_PREFIX_LENGTH),
        createdById: request.user.id,
        expiresAt: expiresAt ? new Date(expiresAt) : null,
      },
      select,
    });
    // The only response that ever contains the full secret: never cache it.
    void reply.header('Cache-Control', 'no-store');
    return reply.code(201).send({ token: { ...toResponse(created), token: secret } });
  });

  // Revocation is idempotent: an already revoked token keeps its original revokedAt.
  app.delete<{ Params: { id: string } }>('/api/tokens/:id', adminOnly, async (request, reply) => {
    const { id } = request.params;
    const existing = await prisma.secretToken.findUnique({ where: { id }, select: { id: true } });
    if (!existing) throw new HttpError(404, 'Token não encontrado');
    await prisma.secretToken.updateMany({
      where: { id, revokedAt: null },
      data: { revokedAt: new Date() },
    });
    return reply.code(204).send();
  });
};
