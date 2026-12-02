import { HttpError } from '../lib/http-error.js';
import { prisma } from '../lib/prisma.js';

/** What every MCP tool knows about the caller: the authenticated token and its single project. */
export interface McpToolContext {
  tokenId: string;
  project: { id: string; name: string; slug: string };
}

/** Expected tool failure: returned to the client as an `isError` result (never a protocol error). */
export class ToolError extends Error {
  constructor(
    public readonly statusCode: 400 | 403 | 404,
    message: string,
  ) {
    super(message);
  }
}

/** Lowercase, accents stripped (NFD), trimmed, inner whitespace collapsed. */
export function normalizeProjectName(value: string): string {
  return value.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase().trim().replace(/\s+/g, ' ');
}

/**
 * Optional `projectName`/`projectSlug` must designate the token's project (exact slug or
 * normalized name). Other projects are never looked up, so nothing about them can leak.
 */
export function assertProjectScope(
  ctx: McpToolContext,
  args: { projectName?: string | undefined; projectSlug?: string | undefined },
): void {
  const { name, slug } = ctx.project;
  const matches = (v: string | undefined) =>
    v === undefined ||
    v.trim().toLowerCase() === slug ||
    normalizeProjectName(v) === normalizeProjectName(name);
  if (!matches(args.projectName) || !matches(args.projectSlug)) {
    throw new ToolError(403, `Este token só tem acesso ao projeto '${name}' (${slug}).`);
  }
}

const ITEM_NOT_FOUND = 'Item não encontrado neste projeto.';

function sameUrl(a: string, b: string): boolean {
  const norm = (u: string) => {
    try {
      return new URL(u).href.replace(/\/+$/, '');
    } catch {
      return u.trim();
    }
  };
  return norm(a) === norm(b);
}

/** Resolves `itemId` (preferred) or `url` inside the token's project; 404 otherwise. */
export async function findProjectItem(
  ctx: McpToolContext,
  ref: { itemId?: string | undefined; url?: string | undefined },
) {
  const select = { id: true, label: true, url: true, strategy: true, isActive: true } as const;
  if (ref.itemId !== undefined) {
    const item = await prisma.monitoredItem.findFirst({
      where: { id: ref.itemId, projectId: ctx.project.id },
      select,
    });
    if (!item) throw new ToolError(404, ITEM_NOT_FOUND);
    return item;
  }
  if (ref.url !== undefined) {
    const items = await prisma.monitoredItem.findMany({
      where: { projectId: ctx.project.id },
      select,
      orderBy: { createdAt: 'asc' },
    });
    const url = ref.url;
    const item = items.find((i) => i.url === url) ?? items.find((i) => sameUrl(i.url, url));
    if (!item) throw new ToolError(404, ITEM_NOT_FOUND);
    return item;
  }
  throw new ToolError(400, 'Informe itemId ou url.');
}

/** Maps service errors (HttpError 4xx from resolveRange etc.) to tool errors. */
export function toToolError(err: unknown): ToolError | null {
  if (err instanceof ToolError) return err;
  if (err instanceof HttpError && err.statusCode >= 400 && err.statusCode < 500) {
    return new ToolError(
      err.statusCode === 403 || err.statusCode === 404 ? err.statusCode : 400,
      err.message,
    );
  }
  return null;
}
