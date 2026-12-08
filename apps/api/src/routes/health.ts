import type { FastifyPluginAsync } from 'fastify';
import { prisma } from '../lib/prisma.js';
import type { CollectQueue } from '../services/queue/queue.js';

/**
 * 200 while the database answers. The queue's Redis is only reported (`redis: up|down`): a Redis
 * outage delays collections (recovered by the reconciliation) but never takes the API down.
 */
export const healthRoutes: FastifyPluginAsync<{ queue?: CollectQueue | undefined }> = async (
  app,
  opts,
) => {
  app.get('/health', async (_request, reply) => {
    try {
      await prisma.$queryRaw`SELECT 1`;
    } catch (err) {
      app.log.error(err);
      return reply.code(503).send({ error: 'Banco de dados indisponível' });
    }
    if (!opts.queue) return { status: 'ok' };
    return { status: 'ok', redis: (await opts.queue.ping(1000)) ? 'up' : 'down' };
  });
};
