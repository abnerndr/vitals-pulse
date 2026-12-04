import cookie from '@fastify/cookie';
import jwt from '@fastify/jwt';
import type { Role } from '@vitalspulse/shared';
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import fp from 'fastify-plugin';
import type { Env } from '../config/env.js';
import { HttpError } from '../lib/http-error.js';
import { prisma } from '../lib/prisma.js';

export const SESSION_COOKIE = 'vp_session';
export const SESSION_MAX_AGE_SECONDS = 7 * 24 * 60 * 60;

export interface AuthUser {
  id: string;
  name: string;
  email: string;
  role: Role;
  organizationId: string;
}

declare module '@fastify/jwt' {
  interface FastifyJWT {
    payload: { sub: string; role: Role };
    user: AuthUser;
  }
}

declare module 'fastify' {
  interface FastifyInstance {
    requireAuth: (request: FastifyRequest, reply: FastifyReply) => Promise<void>;
    signSession: (reply: FastifyReply, user: { id: string; role: Role }) => void;
    clearSession: (reply: FastifyReply) => void;
  }
}

/** Preserves the exact cookie attributes so clearing matches setting. */
function cookieOptions(env: Env) {
  return {
    path: '/',
    httpOnly: true,
    sameSite: 'lax' as const,
    secure: env.NODE_ENV === 'production',
    ...(env.COOKIE_DOMAIN ? { domain: env.COOKIE_DOMAIN } : {}),
  };
}

const unauthenticated = () => new HttpError(401, 'Não autenticado');

export const authPlugin = fp<{ env: Env }>(async (app: FastifyInstance, { env }) => {
  await app.register(cookie);
  await app.register(jwt, { secret: env.JWT_SECRET });

  app.decorate('signSession', (reply, user) => {
    const token = app.jwt.sign(
      { sub: user.id, role: user.role },
      { expiresIn: SESSION_MAX_AGE_SECONDS },
    );
    reply.setCookie(SESSION_COOKIE, token, {
      ...cookieOptions(env),
      maxAge: SESSION_MAX_AGE_SECONDS,
    });
  });

  app.decorate('clearSession', (reply) => {
    reply.clearCookie(SESSION_COOKIE, cookieOptions(env));
  });

  // The user is re-loaded on every request: deactivation, deletion and role changes
  // take effect immediately, and the role used for RBAC always comes from the DB.
  app.decorate('requireAuth', async (request) => {
    const token = request.cookies[SESSION_COOKIE];
    if (!token) throw unauthenticated();
    let sub: string;
    try {
      sub = app.jwt.verify<{ sub: string }>(token).sub;
    } catch {
      throw unauthenticated();
    }
    const user = await prisma.user.findUnique({
      where: { id: sub },
      select: {
        id: true,
        name: true,
        email: true,
        role: true,
        isActive: true,
        organizationId: true,
      },
    });
    if (!user || !user.isActive) throw unauthenticated();
    request.user = {
      id: user.id,
      name: user.name,
      email: user.email,
      role: user.role,
      organizationId: user.organizationId,
    };
  });
});

/** Use after requireAuth: 403 unless the loaded user has one of the roles. */
export function requireRole(...roles: Role[]) {
  return async (request: FastifyRequest): Promise<void> => {
    if (!request.user || !roles.includes(request.user.role)) {
      throw new HttpError(403, 'Acesso negado');
    }
  };
}
