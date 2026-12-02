import type { FastifyInstance } from 'fastify';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { prisma } from '../src/lib/prisma.js';
import { createUser, loginCookie, makeApp, resetAll } from './support/helpers.js';

describe('projects API', () => {
  let app: FastifyInstance;
  let adminCookie: string;
  let memberCookie: string;

  beforeAll(async () => {
    app = await makeApp();
  });
  beforeEach(async () => {
    await resetAll();
    await createUser({ email: 'admin@example.com', role: 'ADMIN' });
    await createUser({ email: 'member@example.com', role: 'MEMBER' });
    adminCookie = await loginCookie(app, 'admin@example.com');
    memberCookie = await loginCookie(app, 'member@example.com');
  });
  afterAll(async () => {
    await resetAll();
    await app.close();
    await prisma.$disconnect();
  });

  const call = (
    method: 'GET' | 'POST' | 'PATCH' | 'DELETE',
    url: string,
    cookie?: string,
    payload?: Record<string, unknown>,
  ) => app.inject({ method, url, headers: cookie ? { cookie } : {}, payload });

  it('401 without a cookie', async () => {
    expect((await call('GET', '/api/projects')).statusCode).toBe(401);
    expect((await call('POST', '/api/projects', undefined, { name: 'Abc' })).statusCode).toBe(401);
    expect((await call('GET', '/api/projects/x')).statusCode).toBe(401);
    expect((await call('PATCH', '/api/projects/x', undefined, { name: 'Abc' })).statusCode).toBe(
      401,
    );
    expect((await call('DELETE', '/api/projects/x')).statusCode).toBe(401);
  });

  it('creates a project with a slug derived from the name (accents, symbols)', async () => {
    const res = await call('POST', '/api/projects', memberCookie, {
      name: '  Meu E-commerce Ação!! ',
      description: 'Loja',
    });
    expect(res.statusCode).toBe(201);
    const { project } = res.json();
    expect(project).toMatchObject({
      name: 'Meu E-commerce Ação!!',
      slug: 'meu-e-commerce-acao',
      description: 'Loja',
      itemsCount: 0,
      lastPerformanceAvg: null,
    });
    expect((await call('GET', '/api/projects/meu-e-commerce-acao', memberCookie)).statusCode).toBe(
      200,
    );
  });

  it('suffixes -2, -3 on slug collisions', async () => {
    const slugs: string[] = [];
    for (let i = 0; i < 3; i++) {
      const res = await call('POST', '/api/projects', adminCookie, { name: 'Same Name' });
      slugs.push(res.json().project.slug);
    }
    expect(slugs).toEqual(['same-name', 'same-name-2', 'same-name-3']);
  });

  it('falls back to "projeto" and truncates to 60 chars', async () => {
    const a = await call('POST', '/api/projects', adminCookie, { name: '!!!???' });
    expect(a.json().project.slug).toBe('projeto');
    const b = await call('POST', '/api/projects', adminCookie, { name: 'a'.repeat(70) });
    expect(b.json().project.slug).toBe('a'.repeat(60));
  });

  describe('slug race (P2002)', () => {
    const p2002 = () => Object.assign(new Error('unique'), { code: 'P2002' });
    // The Prisma model delegate is a proxy, so vi.spyOn restore does not stick: swap the
    // property by hand and always put the original back.
    async function withFailingCreate(failures: number, fn: () => Promise<void>): Promise<number> {
      const model = prisma.project as unknown as { create: (...a: unknown[]) => unknown };
      const original = model.create;
      let calls = 0;
      model.create = (...args: unknown[]) => {
        calls++;
        return calls <= failures ? Promise.reject(p2002()) : original.apply(prisma.project, args);
      };
      try {
        await fn();
      } finally {
        model.create = original;
      }
      return calls;
    }

    it('retries with the next slug after a unique violation', async () => {
      await call('POST', '/api/projects', adminCookie, { name: 'Race' }); // takes "race"
      const calls = await withFailingCreate(1, async () => {
        const res = await call('POST', '/api/projects', adminCookie, { name: 'Race' });
        expect(res.statusCode).toBe(201);
        expect(res.json().project.slug).toBe('race-2');
      });
      expect(calls).toBe(2);
    });

    it('409 when every attempt hits a unique violation', async () => {
      const calls = await withFailingCreate(Infinity, async () => {
        const res = await call('POST', '/api/projects', adminCookie, { name: 'Race' });
        expect(res.statusCode).toBe(409);
      });
      expect(calls).toBe(5);
    });
  });

  it('PATCH with empty description stores null', async () => {
    await call('POST', '/api/projects', adminCookie, { name: 'Desc', description: 'x' });
    const res = await call('PATCH', '/api/projects/desc', adminCookie, { description: '' });
    expect(res.json().project.description).toBeNull();
  });

  it('single-project GET reports only that project average', async () => {
    const a = (await call('POST', '/api/projects', adminCookie, { name: 'A1' })).json().project;
    const b = (await call('POST', '/api/projects', adminCookie, { name: 'B1' })).json().project;
    for (const [proj, score] of [
      [a, 70],
      [b, 50],
    ] as const) {
      const item = await prisma.monitoredItem.create({
        data: {
          projectId: proj.id,
          label: 'i',
          url: 'https://x.example.com',
          cronExpression: '0 8 * * *',
          scheduleSummary: 's',
        },
      });
      await prisma.pagespeedRun.create({
        data: {
          itemId: item.id,
          projectId: proj.id,
          strategy: 'MOBILE',
          triggerType: 'CRON',
          status: 'SUCCESS',
          performanceScore: score,
        },
      });
    }
    expect(
      (await call('GET', '/api/projects/a1', adminCookie)).json().project.lastPerformanceAvg,
    ).toBe(70);
    expect(
      (await call('GET', '/api/projects/b1', adminCookie)).json().project.lastPerformanceAvg,
    ).toBe(50);
  });

  it('400 on invalid body', async () => {
    expect((await call('POST', '/api/projects', adminCookie, { name: 'x' })).statusCode).toBe(400);
  });

  it('PATCH renames but keeps the slug; 404 when missing', async () => {
    await call('POST', '/api/projects', adminCookie, { name: 'Old Name' });
    const res = await call('PATCH', '/api/projects/old-name', memberCookie, {
      name: 'New Name',
      description: null,
    });
    expect(res.statusCode).toBe(200);
    expect(res.json().project).toMatchObject({ name: 'New Name', slug: 'old-name' });
    expect(
      (await call('PATCH', '/api/projects/nope', adminCookie, { name: 'Abc' })).statusCode,
    ).toBe(404);
    expect((await call('PATCH', '/api/projects/old-name', adminCookie, {})).statusCode).toBe(400);
  });

  it('GET /:slug 404 when missing', async () => {
    expect((await call('GET', '/api/projects/nope', adminCookie)).statusCode).toBe(404);
  });

  it('DELETE returns 204 and cascades items and runs; 404 when missing', async () => {
    const { project } = (
      await call('POST', '/api/projects', adminCookie, { name: 'Doomed' })
    ).json();
    const item = await prisma.monitoredItem.create({
      data: {
        projectId: project.id,
        label: 'Home',
        url: 'https://example.com',
        cronExpression: '0 8 * * *',
        scheduleSummary: 'Diário às 08:00',
      },
    });
    await prisma.pagespeedRun.create({
      data: {
        itemId: item.id,
        projectId: project.id,
        strategy: 'MOBILE',
        triggerType: 'CRON',
        status: 'SUCCESS',
        performanceScore: 90,
      },
    });
    expect((await call('DELETE', '/api/projects/doomed', memberCookie)).statusCode).toBe(204);
    expect(await prisma.monitoredItem.count()).toBe(0);
    expect(await prisma.pagespeedRun.count()).toBe(0);
    expect((await call('DELETE', '/api/projects/doomed', adminCookie)).statusCode).toBe(404);
  });

  it('lastPerformanceAvg prefers each item latest MOBILE score and falls back to DESKTOP', async () => {
    const proj = (await call('POST', '/api/projects', adminCookie, { name: 'Mix' })).json().project;
    const mk = (label: string) =>
      prisma.monitoredItem.create({
        data: {
          projectId: proj.id,
          label,
          url: `https://${label}.example.com`,
          cronExpression: '0 8 * * *',
          scheduleSummary: 's',
        },
      });
    const both = await mk('both');
    const desktopOnly = await mk('desk');
    const run = (itemId: string, strategy: 'MOBILE' | 'DESKTOP', score: number, minsAgo: number) =>
      prisma.pagespeedRun.create({
        data: {
          itemId,
          projectId: proj.id,
          strategy,
          triggerType: 'CRON',
          status: 'SUCCESS',
          performanceScore: score,
          executedAt: new Date(Date.now() - minsAgo * 60_000),
        },
      });
    await run(both.id, 'MOBILE', 20, 120); // old mobile, superseded
    await run(both.id, 'MOBILE', 60, 30); // latest mobile: wins
    await run(both.id, 'DESKTOP', 95, 29); // newer desktop: ignored while mobile exists
    await run(desktopOnly.id, 'DESKTOP', 80, 10); // fallback
    const detail = (await call('GET', `/api/projects/${proj.slug}`, adminCookie)).json().project;
    expect(detail.lastPerformanceAvg).toBe(70); // (60 + 80) / 2
    const list = (await call('GET', '/api/projects', adminCookie)).json().projects;
    expect(list.find((p: { slug: string }) => p.slug === proj.slug).lastPerformanceAvg).toBe(70);
  });

  it('lists ordered by name with itemsCount and lastPerformanceAvg of each item latest SUCCESS run', async () => {
    const zeta = (await call('POST', '/api/projects', adminCookie, { name: 'Zeta' })).json()
      .project;
    const alpha = (await call('POST', '/api/projects', adminCookie, { name: 'Alpha' })).json()
      .project;
    await call('POST', '/api/projects', adminCookie, { name: 'Empty' });
    const mk = (projectId: string, label: string) =>
      prisma.monitoredItem.create({
        data: {
          projectId,
          label,
          url: `https://${label}.example.com`,
          cronExpression: '0 8 * * *',
          scheduleSummary: 's',
        },
      });
    const i1 = await mk(alpha.id, 'a1');
    const i2 = await mk(alpha.id, 'a2');
    await mk(zeta.id, 'z1'); // no runs
    const run = (
      itemId: string,
      score: number | null,
      status: 'SUCCESS' | 'ERROR',
      minsAgo: number,
    ) =>
      prisma.pagespeedRun.create({
        data: {
          itemId,
          projectId: alpha.id,
          strategy: 'MOBILE',
          triggerType: 'CRON',
          status,
          performanceScore: score,
          executedAt: new Date(Date.now() - minsAgo * 60_000),
        },
      });
    await run(i1.id, 10, 'SUCCESS', 60); // old, ignored
    await run(i1.id, 80, 'SUCCESS', 30); // latest success for i1
    await run(i1.id, null, 'ERROR', 5); // newer error, ignored
    await run(i2.id, 91, 'SUCCESS', 10); // i2
    const res = await call('GET', '/api/projects', memberCookie);
    expect(res.statusCode).toBe(200);
    const { projects } = res.json();
    expect(projects.map((p: { name: string }) => p.name)).toEqual(['Alpha', 'Empty', 'Zeta']);
    expect(projects[0]).toMatchObject({ itemsCount: 2, lastPerformanceAvg: 86 }); // (80+91)/2=85.5 -> 86
    expect(projects[1]).toMatchObject({ itemsCount: 0, lastPerformanceAvg: null });
    expect(projects[2]).toMatchObject({ itemsCount: 1, lastPerformanceAvg: null });
  });
});
