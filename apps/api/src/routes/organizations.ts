import type { FastifyPluginAsync } from 'fastify';
import { prisma } from '../lib/prisma.js';
import { requireRole } from '../plugins/auth.js';

export const organizationRoutes: FastifyPluginAsync = async (app) => {
  const adminOnly = { preHandler: [app.requireAuth, requireRole('ADMIN')] };

  app.get('/api/organizations', adminOnly, async () => {
    const organizations = await prisma.organization.findMany({
      orderBy: { name: 'asc' },
      include: { _count: { select: { users: true, projects: true } } },
    });
    return {
      organizations: organizations.map((org) => ({
        id: org.id,
        name: org.name,
        slug: org.slug,
        usersCount: org._count.users,
        projectsCount: org._count.projects,
        createdAt: org.createdAt.toISOString(),
      })),
    };
  });
};
