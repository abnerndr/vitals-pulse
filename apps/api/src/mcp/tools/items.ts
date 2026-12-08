import type { ListProjectItemsArgs } from '@vitalspulse/shared';
import { prisma } from '../../lib/prisma.js';
import { withLatestRuns } from '../../services/items.js';
import { assertProjectScope, type McpToolContext } from '../context.js';
import { latestRunView } from './latest-run.js';

/** list_project_items: every item with its schedule and the latest run of each strategy. */
export async function listProjectItems(ctx: McpToolContext, args: ListProjectItemsArgs) {
  assertProjectScope(ctx, args);
  const items = await withLatestRuns(
    await prisma.monitoredItem.findMany({
      where: { projectId: ctx.project.id },
      orderBy: { createdAt: 'asc' },
    }),
  );
  return {
    project: { name: ctx.project.name, slug: ctx.project.slug },
    items: items.map((i) => ({
      id: i.id,
      label: i.label,
      url: i.url,
      strategy: i.strategy,
      isActive: i.isActive,
      cronExpression: i.cronExpression,
      scheduleSummary: i.scheduleSummary,
      timezone: i.timezone,
      nextRunAt: i.nextRunAt,
      lastStatus: i.lastStatus,
      lastRunAt: i.lastRunAt,
      latest: {
        mobile: latestRunView(i.latestRuns.MOBILE),
        desktop: latestRunView(i.latestRuns.DESKTOP),
      },
    })),
  };
}
