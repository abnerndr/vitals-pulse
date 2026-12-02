import { loginSchema } from '@vitalspulse/shared';
import type { FastifyPluginAsync } from 'fastify';
import { HttpError } from '../lib/http-error.js';
import { hashPassword, verifyPassword } from '../lib/password.js';
import { prisma } from '../lib/prisma.js';
import { toUserResponse, userSelect } from '../lib/user-response.js';
import { parseWith } from '../lib/validate.js';

// Verified against when the email is unknown so response time does not reveal which emails exist.
let dummyHash: Promise<string> | undefined;

const INVALID_CREDENTIALS = 'Credenciais inválidas';

export const authRoutes: FastifyPluginAsync<{ loginRateLimitMax: number }> = async (
  app,
  { loginRateLimitMax },
) => {
  app.post(
    '/api/auth/login',
    { config: { rateLimit: { max: loginRateLimitMax, timeWindow: '1 minute' } } },
    async (request, reply) => {
      const { email, password } = parseWith(loginSchema, request.body);
      const user = await prisma.user.findUnique({ where: { email } });
      const hash = user?.passwordHash ?? (await (dummyHash ??= hashPassword('dummy-password')));
      const valid = await verifyPassword(hash, password);
      if (!user || !valid || !user.isActive) throw new HttpError(401, INVALID_CREDENTIALS);

      const updated = await prisma.user.update({
        where: { id: user.id },
        data: { lastLoginAt: new Date() },
        select: userSelect,
      });
      app.signSession(reply, updated);
      return { user: toUserResponse(updated) };
    },
  );

  app.post('/api/auth/logout', async (_request, reply) => {
    app.clearSession(reply);
    return { ok: true };
  });

  app.get('/api/auth/me', { preHandler: app.requireAuth }, async (request) => {
    const user = await prisma.user.findUniqueOrThrow({
      where: { id: request.user.id },
      select: userSelect,
    });
    return { user: toUserResponse(user) };
  });
};
