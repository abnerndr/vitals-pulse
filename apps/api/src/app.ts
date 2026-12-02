import cors from '@fastify/cors';
import rateLimit from '@fastify/rate-limit';
import Fastify, {
  type FastifyError,
  type FastifyInstance,
  type FastifyServerOptions,
} from 'fastify';
import { loadEnv, type Env } from './config/env.js';
import { HttpError } from './lib/http-error.js';
import { authPlugin } from './plugins/auth.js';
import { authRoutes } from './routes/auth.js';
import { dashboardRoutes } from './routes/dashboard.js';
import { healthRoutes } from './routes/health.js';
import { projectRoutes } from './routes/projects.js';
import { usageRoutes } from './routes/usage.js';
import { userRoutes } from './routes/users.js';

export interface BuildAppOptions {
  env?: Env;
  logger?: boolean;
  /** Max login attempts per IP per minute (R9). */
  loginRateLimitMax?: number;
}

export async function buildApp(opts: BuildAppOptions = {}): Promise<FastifyInstance> {
  const env = opts.env ?? loadEnv();
  const serverOptions: FastifyServerOptions = {
    logger: opts.logger ?? env.NODE_ENV !== 'test',
    // Fastify accepts a hop count at runtime; its typings omit number.
    trustProxy: env.TRUST_PROXY as FastifyServerOptions['trustProxy'],
  };
  const app = Fastify(serverOptions);

  // CSRF defence (no CSRF tokens): the session cookie is SameSite=Lax (not sent on cross-site
  // POST/PATCH), CORS only allows WEB_ORIGIN, and every body is validated with a Zod object
  // schema. Fastify also parses text/plain (as a string, which a cross-site form can send), but
  // a string never passes an object schema, so such requests get 400. Non-JSON/text types get 415.
  await app.register(cors, {
    origin: env.WEB_ORIGIN,
    credentials: true,
    methods: ['GET', 'HEAD', 'POST', 'PATCH', 'DELETE', 'OPTIONS'],
  });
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
  await app.register(projectRoutes);
  await app.register(dashboardRoutes);
  await app.register(usageRoutes);

  return app;
}
