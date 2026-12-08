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
import { invitationRoutes } from './routes/invitations.js';
import { itemRoutes } from './routes/items.js';
import { organizationRoutes } from './routes/organizations.js';
import { mcpRoutes } from './routes/mcp.js';
import { metricsRoutes } from './routes/metrics.js';
import { projectRoutes } from './routes/projects.js';
import { reportRoutes } from './routes/reports.js';
import { tokenRoutes } from './routes/tokens.js';
import { usageRoutes } from './routes/usage.js';
import { userRoutes } from './routes/users.js';
import { getDefaultRunner, type Runner } from './services/pagespeed/runner.js';
import type { CollectQueue } from './services/queue/queue.js';
import type { CronScheduler } from './services/scheduler.js';
import type { LookupFn } from './lib/ssrf.js';

export interface BuildAppOptions {
  env?: Env;
  logger?: boolean;
  /** Max login attempts per IP per minute (R9). */
  loginRateLimitMax?: number;
  /** Max POST /mcp requests per IP per minute (default 120). */
  mcpRateLimitMax?: number;
  /** Cron registry kept in sync by the item routes; stopped on close. Omit in tests that do not need it. */
  scheduler?: CronScheduler;
  /** PageSpeed runner; defaults to the env-configured one (inject a mocked client in tests). */
  runner?: Runner;
  /** DNS lookup override for the SSRF guard (tests). */
  lookup?: LookupFn;
  /** PageSpeed collect queue (manual runs, queue counts, /health). Omit in tests that do not need it. */
  queue?: CollectQueue;
}

export async function buildApp(opts: BuildAppOptions = {}): Promise<FastifyInstance> {
  const env = opts.env ?? loadEnv();
  const serverOptions: FastifyServerOptions = {
    // Never log credentials (session cookie, MCP bearer token).
    logger:
      (opts.logger ?? env.NODE_ENV !== 'test')
        ? {
            redact: {
              paths: ['req.headers.authorization', 'req.headers.cookie'],
              censor: '[redacted]',
            },
          }
        : false,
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
  // Same-site CSRF defence for state-changing /api requests (the SameSite=Lax cookie is also sent on
  // same-site cross-origin POSTs, and body-less POSTs such as /run and /logout have no schema to
  // fail): a browser always sends Origin on these, so a foreign Origin is rejected. Without Origin,
  // Sec-Fetch-Site cross-site/same-site is rejected too. Non-browser clients (neither header) pass.
  // /mcp (bearer token, own Origin allowlist) and /health are not under /api.
  app.addHook('onRequest', async (request) => {
    if (!['POST', 'PATCH', 'PUT', 'DELETE'].includes(request.method)) return;
    // Scope on the matched route (the router decodes %61pi, a raw URL prefix check would miss it).
    if (!request.routeOptions.url?.startsWith('/api/')) return;
    const origin = request.headers.origin;
    if (origin !== undefined) {
      let normalized: string | undefined;
      try {
        normalized = new URL(origin).origin;
      } catch {
        normalized = undefined;
      }
      if (normalized !== env.WEB_ORIGIN) throw new HttpError(403, 'Origem não permitida');
      return;
    }
    const site = request.headers['sec-fetch-site'];
    if (site === 'cross-site' || site === 'same-site') {
      throw new HttpError(403, 'Origem não permitida');
    }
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

  await app.register(healthRoutes, { queue: opts.queue });
  await app.register(authRoutes, { loginRateLimitMax: opts.loginRateLimitMax ?? 10 });
  await app.register(userRoutes);
  await app.register(invitationRoutes);
  await app.register(organizationRoutes);
  await app.register(projectRoutes, { scheduler: opts.scheduler });
  await app.register(dashboardRoutes);
  await app.register(usageRoutes);
  // Resolved lazily so apps that never trigger a run (and tests) don't need PSI configuration.
  const runner: Runner = opts.runner ?? {
    runItem: (id, o) => getDefaultRunner().runItem(id, o),
    begin: (id, o) => getDefaultRunner().begin(id, o),
  };
  await app.register(itemRoutes, { runner, scheduler: opts.scheduler, lookup: opts.lookup });
  await app.register(reportRoutes);
  await app.register(metricsRoutes);
  await app.register(tokenRoutes);
  await app.register(mcpRoutes, {
    allowedOrigins: env.MCP_ALLOWED_ORIGINS,
    rateLimitMax: opts.mcpRateLimitMax ?? 120,
  });

  const { scheduler } = opts;
  if (scheduler) app.addHook('onClose', async () => scheduler.stopAll());

  return app;
}
