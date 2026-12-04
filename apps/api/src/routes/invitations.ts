import { randomBytes } from 'node:crypto';
import { acceptInvitationSchema, createInvitationSchema } from '@vitalspulse/shared';
import type { FastifyPluginAsync } from 'fastify';
import { isPlatformAdmin } from '../lib/access.js';
import { HttpError } from '../lib/http-error.js';
import { hashPassword } from '../lib/password.js';
import { prisma } from '../lib/prisma.js';
import { hashToken } from '../lib/tokens.js';
import { toUserResponse, userSelect } from '../lib/user-response.js';
import { parseWith } from '../lib/validate.js';

const INVALID = 'Convite inválido ou expirado';
const EMAIL_TAKEN = 'E-mail já cadastrado';
const INVITE_DAYS = 7;

function isUniqueViolation(err: unknown): boolean {
  return typeof err === 'object' && err !== null && (err as { code?: unknown }).code === 'P2002';
}

function slugify(name: string): string {
  const base = name
    .normalize('NFD')
    .replace(/\p{M}/gu, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 60)
    .replace(/-+$/g, '');
  return base || 'organizacao';
}

async function uniqueOrgSlug(name: string): Promise<string> {
  const base = slugify(name);
  const taken = new Set(
    (
      await prisma.organization.findMany({
        where: { slug: { startsWith: base } },
        select: { slug: true },
      })
    ).map((o) => o.slug),
  );
  let slug = base;
  for (let n = 2; taken.has(slug); n++) slug = `${base}-${n}`.slice(0, 80);
  return slug;
}

const invitationSelect = {
  id: true,
  email: true,
  organizationId: true,
  expiresAt: true,
  createdAt: true,
  organization: { select: { id: true, name: true, slug: true } },
  invitedBy: { select: { id: true, name: true } },
} as const;

export const invitationRoutes: FastifyPluginAsync = async (app) => {
  const auth = { preHandler: [app.requireAuth] };

  app.get('/api/invitations', auth, async (request) => {
    const mine = isPlatformAdmin(request.user)
      ? {}
      : {
          OR: [{ organizationId: request.user.organizationId }, { invitedById: request.user.id }],
        };
    const invitations = await prisma.invitation.findMany({
      where: { acceptedAt: null, expiresAt: { gt: new Date() }, ...mine },
      select: invitationSelect,
      orderBy: { createdAt: 'desc' },
    });
    return {
      invitations: invitations.map((invite) => ({
        id: invite.id,
        email: invite.email,
        joinOrganization: invite.organizationId !== null,
        expiresAt: invite.expiresAt.toISOString(),
        createdAt: invite.createdAt.toISOString(),
        organization: invite.organization,
        invitedBy: invite.invitedBy,
      })),
    };
  });

  app.post('/api/invitations', auth, async (request, reply) => {
    const { email, joinOrganization } = parseWith(createInvitationSchema, request.body);
    if (await prisma.user.findUnique({ where: { email }, select: { id: true } })) {
      throw new HttpError(409, EMAIL_TAKEN);
    }
    const token = randomBytes(32).toString('base64url');
    const invitation = await prisma.invitation.create({
      data: {
        email,
        tokenHash: hashToken(token),
        organizationId: joinOrganization ? request.user.organizationId : null,
        invitedById: request.user.id,
        expiresAt: new Date(Date.now() + INVITE_DAYS * 24 * 60 * 60 * 1000),
      },
      select: invitationSelect,
    });
    void reply.header('Cache-Control', 'no-store');
    return reply.code(201).send({
      token,
      invitation: {
        id: invitation.id,
        email: invitation.email,
        joinOrganization: invitation.organizationId !== null,
        expiresAt: invitation.expiresAt.toISOString(),
        createdAt: invitation.createdAt.toISOString(),
        organization: invitation.organization,
        invitedBy: invitation.invitedBy,
      },
    });
  });

  app.get('/api/invitations/preview', async (request) => {
    const token = parseWith(acceptInvitationSchema.pick({ token: true }), request.query).token;
    const invite = await prisma.invitation.findUnique({
      where: { tokenHash: hashToken(token) },
      select: {
        email: true,
        expiresAt: true,
        acceptedAt: true,
        organization: { select: { name: true } },
      },
    });
    if (!invite || invite.acceptedAt || invite.expiresAt.getTime() <= Date.now()) {
      throw new HttpError(404, INVALID);
    }
    return {
      email: invite.email,
      organizationName: invite.organization?.name ?? null,
      expiresAt: invite.expiresAt.toISOString(),
    };
  });

  app.post('/api/invitations/accept', async (request, reply) => {
    const input = parseWith(acceptInvitationSchema, request.body);
    const invite = await prisma.invitation.findUnique({
      where: { tokenHash: hashToken(input.token) },
    });
    if (!invite || invite.acceptedAt || invite.expiresAt.getTime() <= Date.now()) {
      throw new HttpError(404, INVALID);
    }
    if (!invite.organizationId && !input.organizationName) {
      throw new HttpError(400, 'Informe o nome da sua organização');
    }
    const passwordHash = await hashPassword(input.password);
    try {
      const user = await prisma.$transaction(async (tx) => {
        let organizationId = invite.organizationId;
        if (!organizationId) {
          const org = await tx.organization.create({
            data: {
              name: input.organizationName!,
              slug: await uniqueOrgSlug(input.organizationName!),
            },
          });
          organizationId = org.id;
        }
        const created = await tx.user.create({
          data: {
            name: input.name,
            email: invite.email,
            passwordHash,
            role: 'MEMBER',
            organizationId,
          },
          select: userSelect,
        });
        await tx.invitation.update({
          where: { id: invite.id },
          data: { acceptedAt: new Date() },
        });
        return created;
      });
      app.signSession(reply, user);
      return reply.code(201).send({ user: toUserResponse(user) });
    } catch (err) {
      if (isUniqueViolation(err)) throw new HttpError(409, EMAIL_TAKEN);
      throw err;
    }
  });
};
