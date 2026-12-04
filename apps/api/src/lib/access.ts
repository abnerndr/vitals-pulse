import type { AuthUser } from '../plugins/auth.js';
import { HttpError } from './http-error.js';
import { prisma } from './prisma.js';

export function isPlatformAdmin(user: { role: string }): boolean {
  return user.role === 'ADMIN';
}

/** Prisma where-fragment: empty for the platform admin, restricted to the caller's organization otherwise. */
export function organizationWhere(
  user: AuthUser,
): { organizationId: string } | Record<string, never> {
  return isPlatformAdmin(user) ? {} : { organizationId: user.organizationId };
}

export async function findProjectForUser(user: AuthUser, where: { slug: string } | { id: string }) {
  const project = await prisma.project.findFirst({
    where: { ...where, ...organizationWhere(user) },
  });
  if (!project) throw new HttpError(404, 'Projeto não encontrado');
  return project;
}
