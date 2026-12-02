import cors from '@fastify/cors';
import rateLimit from '@fastify/rate-limit';
import Fastify, { type FastifyError, type FastifyInstance } from 'fastify';
import { loadEnv, type Env } from './config/env.js';
import { HttpError } from './lib/http-error.js';
import { authPlugin } from './plugins/auth.js';
import { authRoutes } from './routes/auth.js';
import { healthRoutes } from './routes/health.js';
import { userRoutes } from './routes/users.js';

export interface BuildAppOptions {
  env?: Env;
  logger?: boolean;
  /** Max login attempts per IP per minute (R9). */
  loginRateLimitMax?: number;
}

export async function buildApp(opts: BuildAppOptions = {}): Promise<FastifyInstance> {
  const env = opts.env ?? loadEnv();
  const app = Fastify({ logger: opts.logger ?? env.NODE_ENV !== 'test' });

  // CSRF defence (no CSRF tokens): the session cookie is SameSite=Lax, CORS only allows
  // WEB_ORIGIN, and Fastify's default parsers reject any body that is not application/json
  // (415), which a cross-site HTML form cannot send without a CORS preflight.
  await app.register(cors, { origin: env.WEB_ORIGIN, credentials: true });
  // global:false => only routes that opt in via config.rateLimit are limited (login).
  await app.register(rateLimit, { global: false });
  await app.register(authPlugin, { env });

  app.setErrorHandler((err: FastifyError | HttpError, request, reply) => {
    if (err instanceof HttpError) {
      return reply.code(err.statusCode).send({ error: err.message, ...err.extra });
    }
    const status = (err as FastifyError).statusCode;
    if (status && status >= 400 && status < 500) {
      return reply.code(status).send({ error: err.message });
    }
    request.log.error(err);
    return reply.code(500).send({ error: 'Erro interno do servidor' });
  });
  app.setNotFoundHandler((_request, reply) =>
    reply.code(404).send({ error: 'Rota não encontrada' }),
  );

  await app.register(healthRoutes);
  await app.register(authRoutes, { loginRateLimitMax: opts.loginRateLimitMax ?? 10 });
  await app.register(userRoutes);

  return app;
}
