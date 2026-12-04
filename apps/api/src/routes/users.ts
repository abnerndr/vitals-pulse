import { createUserSchema, updateUserSchema } from '@vitalspulse/shared';
import type { FastifyPluginAsync } from 'fastify';
import { isPlatformAdmin } from '../lib/access.js';
import { HttpError } from '../lib/http-error.js';
import { hashPassword } from '../lib/password.js';
import { prisma } from '../lib/prisma.js';
import { toUserResponse, userSelect } from '../lib/user-response.js';
import { parseWith } from '../lib/validate.js';
import { requireRole } from '../plugins/auth.js';

const EMAIL_TAKEN = 'E-mail já cadastrado';

function isUniqueViolation(err: unknown): boolean {
  return typeof err === 'object' && err !== null && (err as { code?: unknown }).code === 'P2002';
}

export const userRoutes: FastifyPluginAsync = async (app) => {
  // 401 (requireAuth) is evaluated before 403 (requireRole), both before body validation.
  const auth = { preHandler: [app.requireAuth] };
  const adminOnly = { preHandler: [app.requireAuth, requireRole('ADMIN')] };

  app.get('/api/users', auth, async (request) => {
    const users = await prisma.user.findMany({
      where: isPlatformAdmin(request.user) ? {} : { organizationId: request.user.organizationId },
      select: userSelect,
      orderBy: { createdAt: 'asc' },
    });
    return { users: users.map(toUserResponse) };
  });

  app.post('/api/users', auth, async (request, reply) => {
    const { name, email, password, role } = parseWith(createUserSchema, request.body);
    if (role === 'ADMIN' && !isPlatformAdmin(request.user)) {
      throw new HttpError(403, 'Acesso negado');
    }
    try {
      const user = await prisma.user.create({
        data: {
          name,
          email,
          role,
          organizationId: request.user.organizationId,
          passwordHash: await hashPassword(password),
        },
        select: userSelect,
      });
      return reply.code(201).send({ user: toUserResponse(user) });
    } catch (err) {
      if (isUniqueViolation(err)) throw new HttpError(409, EMAIL_TAKEN);
      throw err;
    }
  });

  app.patch<{ Params: { id: string } }>('/api/users/:id', adminOnly, async (request) => {
    const { id } = request.params;
    const { password, ...rest } = parseWith(updateUserSchema, request.body);

    if (id === request.user.id && (rest.isActive === false || rest.role === 'MEMBER')) {
      throw new HttpError(400, 'Você não pode desativar ou rebaixar a si mesmo');
    }

    try {
      const user = await prisma.user.update({
        where: { id },
        data: { ...rest, ...(password ? { passwordHash: await hashPassword(password) } : {}) },
        select: userSelect,
      });
      return { user: toUserResponse(user) };
    } catch (err) {
      if (isUniqueViolation(err)) throw new HttpError(409, EMAIL_TAKEN);
      if ((err as { code?: unknown }).code === 'P2025') {
        throw new HttpError(404, 'Usuário não encontrado');
      }
      throw err;
    }
  });
};
