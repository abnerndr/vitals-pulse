import {
  createProjectSchema,
  type ProjectDetail,
  type ProjectSummary,
  slugSchema,
  updateProjectSchema,
} from '@vitalspulse/shared';
import type { FastifyPluginAsync } from 'fastify';
import { findProjectForUser, organizationWhere } from '../lib/access.js';
import { HttpError } from '../lib/http-error.js';
import { prisma } from '../lib/prisma.js';
import { lastPerformanceByProject } from '../lib/stats.js';
import { parseWith } from '../lib/validate.js';
import type { CronScheduler } from '../services/scheduler.js';

const NOT_FOUND = 'Projeto não encontrado';
const MAX_SLUG = 60;

export function slugify(name: string): string {
  const base = name
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, MAX_SLUG)
    .replace(/-+$/g, '');
  return base || 'projeto';
}

async function uniqueSlug(name: string): Promise<string> {
  const base = slugify(name);
  const taken = new Set(
    (
      await prisma.project.findMany({
        where: { slug: { startsWith: base } },
        select: { slug: true },
      })
    ).map((p) => p.slug),
  );
  let slug = base;
  for (let n = 2; taken.has(slug); n++) slug = `${base}-${n}`;
  return parseWith(slugSchema, slug);
}

const isCode = (err: unknown, code: string) =>
  typeof err === 'object' && err !== null && (err as { code?: unknown }).code === code;

type ProjectRow = {
  id: string;
  name: string;
  slug: string;
  description: string | null;
  createdById: string;
  createdAt: Date;
  updatedAt: Date;
  _count: { items: number };
};

function toDetail(p: ProjectRow, avg: Map<string, number>): ProjectDetail {
  return {
    id: p.id,
    name: p.name,
    slug: p.slug,
    description: p.description,
    createdById: p.createdById,
    createdAt: p.createdAt.toISOString(),
    updatedAt: p.updatedAt.toISOString(),
    itemsCount: p._count.items,
    lastPerformanceAvg: avg.get(p.id) ?? null,
  };
}

const include = { _count: { select: { items: true } } } as const;

export const projectRoutes: FastifyPluginAsync<{ scheduler?: CronScheduler | undefined }> = async (
  app,
  opts,
) => {
  // Any authenticated user (ADMIN and MEMBER) may manage projects (spec §3.4).
  const auth = { preHandler: [app.requireAuth] };

  app.get('/api/projects', auth, async (request) => {
    const where = organizationWhere(request.user);
    const [projects, avg] = await Promise.all([
      prisma.project.findMany({ where, orderBy: { name: 'asc' }, include }),
      lastPerformanceByProject(),
    ]);
    return {
      projects: projects.map((p): ProjectSummary => ({
        id: p.id,
        name: p.name,
        slug: p.slug,
        description: p.description,
        itemsCount: p._count.items,
        lastPerformanceAvg: avg.get(p.id) ?? null,
        createdAt: p.createdAt.toISOString(),
      })),
    };
  });

  app.post('/api/projects', auth, async (request, reply) => {
    const { name, description } = parseWith(createProjectSchema, request.body);
    // Retry on a unique-slug race between two concurrent creates with the same name.
    for (let attempt = 0; attempt < 5; attempt++) {
      try {
        const project = await prisma.project.create({
          data: {
            name,
            slug: await uniqueSlug(name),
            description: description || null,
            organizationId: request.user.organizationId,
            createdById: request.user.id,
          },
          include,
        });
        return reply.code(201).send({ project: toDetail(project, new Map()) });
      } catch (err) {
        if (!isCode(err, 'P2002')) throw err;
      }
    }
    throw new HttpError(409, 'Não foi possível gerar um slug único');
  });

  app.get<{ Params: { slug: string } }>('/api/projects/:slug', auth, async (request) => {
    const found = await findProjectForUser(request.user, { slug: request.params.slug });
    const project = await prisma.project.findUniqueOrThrow({ where: { id: found.id }, include });
    return { project: toDetail(project, await lastPerformanceByProject(project.id)) };
  });

  // Renaming keeps the slug on purpose: URLs (/projects/[slug]) and MCP configs stay stable.
  app.patch<{ Params: { slug: string } }>('/api/projects/:slug', auth, async (request) => {
    const parsed = parseWith(updateProjectSchema, request.body);
    // Empty description is stored as null, like on POST.
    const data =
      parsed.description === undefined
        ? parsed
        : { ...parsed, description: parsed.description || null };
    const existing = await findProjectForUser(request.user, { slug: request.params.slug });
    try {
      const project = await prisma.project.update({
        where: { id: existing.id },
        data,
        include,
      });
      return { project: toDetail(project, await lastPerformanceByProject(project.id)) };
    } catch (err) {
      if (isCode(err, 'P2025')) throw new HttpError(404, NOT_FOUND);
      throw err;
    }
  });

  // Items, runs and tokens go away via ON DELETE CASCADE; usage_logs keep rows (SET NULL).
  app.delete<{ Params: { slug: string } }>('/api/projects/:slug', auth, async (request, reply) => {
    // Items cascade with the project: drop their cron jobs too (ids must be read before the delete).
    const existing = await findProjectForUser(request.user, { slug: request.params.slug });
    const itemIds = (
      await prisma.monitoredItem.findMany({
        where: { projectId: existing.id },
        select: { id: true },
      })
    ).map((i) => i.id);
    try {
      await prisma.project.delete({ where: { id: existing.id } });
    } catch (err) {
      if (isCode(err, 'P2025')) throw new HttpError(404, NOT_FOUND);
      throw err;
    }
    try {
      for (const id of itemIds) opts.scheduler?.remove(id);
    } catch (err) {
      request.log.error({ err }, 'cron scheduler sync failed');
    }
    return reply.code(204).send();
  });
};
