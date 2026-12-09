import { z } from 'zod';
import { describe, expect, it } from 'vitest';
import {
  compareArgsSchema,
  createItemSchema,
  createProjectSchema,
  createTokenSchema,
  createUserSchema,
  getItemHistoryArgsSchema,
  getProjectSummaryArgsSchema,
  listProjectItemsArgsSchema,
  loginSchema,
  metricsQuerySchema,
  updateItemSchema,
  updateProjectSchema,
  updateUserSchema,
} from '../src/index.js';

describe('auth/users', () => {
  it('login normalizes email', () => {
    expect(loginSchema.parse({ email: ' A@B.com ', password: 'x' }).email).toBe('a@b.com');
    expect(loginSchema.safeParse({ email: 'nope', password: 'x' }).success).toBe(false);
  });
  it('createUser defaults role MEMBER and enforces password length', () => {
    const u = createUserSchema.parse({ name: 'Ana', email: 'a@b.co', password: '12345678' });
    expect(u.role).toBe('MEMBER');
    expect(
      createUserSchema.safeParse({ name: 'Ana', email: 'a@b.co', password: '123' }).success,
    ).toBe(false);
  });
  it('updateUser requires at least one field', () => {
    expect(updateUserSchema.safeParse({}).success).toBe(false);
    expect(updateUserSchema.safeParse({ isActive: false }).success).toBe(true);
    expect(updateUserSchema.safeParse({ role: 'ROOT' }).success).toBe(false);
  });
});

describe('projects', () => {
  it('name 2-80 chars, description optional', () => {
    expect(createProjectSchema.safeParse({ name: 'a' }).success).toBe(false);
    expect(createProjectSchema.safeParse({ name: 'ab' }).success).toBe(true);
    expect(createProjectSchema.safeParse({ name: 'x'.repeat(81) }).success).toBe(false);
    expect(createProjectSchema.safeParse({ name: 'x'.repeat(80), description: 'd' }).success).toBe(
      true,
    );
  });
  it('update requires a field', () => {
    expect(updateProjectSchema.safeParse({}).success).toBe(false);
    expect(updateProjectSchema.safeParse({ name: 'Novo' }).success).toBe(true);
  });
});

describe('items', () => {
  const base = {
    label: 'Home',
    url: 'https://example.com',
    strategy: 'BOTH',
    cronExpression: '0 8 * * 1-5',
  };
  it('defaults timezone and isActive', () => {
    const i = createItemSchema.parse(base);
    expect(i.timezone).toBe('America/Sao_Paulo');
    expect(i.isActive).toBe(true);
  });
  it('rejects bad url, cron, timezone, strategy', () => {
    expect(createItemSchema.safeParse({ ...base, url: 'ftp://x.com' }).success).toBe(false);
    expect(createItemSchema.safeParse({ ...base, cronExpression: '* * *' }).success).toBe(false);
    expect(createItemSchema.safeParse({ ...base, timezone: 'Nope/Zone' }).success).toBe(false);
    expect(createItemSchema.safeParse({ ...base, strategy: 'TABLET' }).success).toBe(false);
  });
  it('update is partial but non-empty', () => {
    expect(updateItemSchema.safeParse({}).success).toBe(false);
    expect(updateItemSchema.safeParse({ isActive: false }).success).toBe(true);
    expect(updateItemSchema.safeParse({ cronExpression: '99 * * * *' }).success).toBe(false);
  });
});

describe('tokens', () => {
  it('expiresAt must be in the future', () => {
    const future = new Date(Date.now() + 86_400_000).toISOString();
    const past = new Date(Date.now() - 86_400_000).toISOString();
    expect(createTokenSchema.safeParse({ projectId: 'p', name: 'n' }).success).toBe(true);
    expect(
      createTokenSchema.safeParse({ projectId: 'p', name: 'n', expiresAt: future }).success,
    ).toBe(true);
    expect(
      createTokenSchema.safeParse({ projectId: 'p', name: 'n', expiresAt: past }).success,
    ).toBe(false);
    expect(createTokenSchema.safeParse({ projectId: 'p', name: '' }).success).toBe(false);
  });
});

describe('metrics query', () => {
  it('scores are per strategy: "all" and a missing strategy mean mobile', () => {
    expect(metricsQuerySchema.parse({ strategy: 'all' }).strategy).toBe('mobile');
    expect(metricsQuerySchema.parse({}).strategy).toBe('mobile');
    expect(metricsQuerySchema.parse({ strategy: 'desktop' }).strategy).toBe('desktop');
    expect(metricsQuerySchema.safeParse({ strategy: 'tablet' }).success).toBe(false);
  });
});

describe('mcp args', () => {
  it('get_project_summary defaults and custom rule', () => {
    const r = getProjectSummaryArgsSchema.parse({});
    expect(r.period).toBe('30d');
    expect(r.strategy).toBe('all');
    expect(getProjectSummaryArgsSchema.safeParse({ period: 'custom' }).success).toBe(false);
    expect(
      getProjectSummaryArgsSchema.safeParse({
        period: 'custom',
        startDate: '2026-01-01',
        endDate: '2026-01-10',
      }).success,
    ).toBe(true);
  });
  it('list_project_items takes optional project scope', () => {
    expect(listProjectItemsArgsSchema.safeParse({}).success).toBe(true);
    expect(listProjectItemsArgsSchema.safeParse({ projectSlug: 'x' }).success).toBe(true);
  });
  it('get_item_history requires itemId or url', () => {
    expect(getItemHistoryArgsSchema.safeParse({}).success).toBe(false);
    expect(getItemHistoryArgsSchema.safeParse({ itemId: 'i' }).success).toBe(true);
    expect(getItemHistoryArgsSchema.safeParse({ url: 'https://a.com' }).success).toBe(true);
    expect(getItemHistoryArgsSchema.safeParse({ url: 'ftp://a.com' }).success).toBe(false);
  });
  it('compare periods without itemId/url is a valid project-wide comparison', () => {
    const range = (s: string, e: string) => ({ startDate: s, endDate: e });
    const r = compareArgsSchema.safeParse({
      mode: 'periods',
      baseline: range('2026-01-01', '2026-01-07'),
      current: range('2026-01-08', '2026-01-14'),
    });
    expect(r.success).toBe(true);
  });
  it('compare strategies without itemId/url is rejected', () => {
    expect(compareArgsSchema.safeParse({ mode: 'strategies', period: '7d' }).success).toBe(false);
  });
  it('compare: strategies and periods modes', () => {
    expect(compareArgsSchema.safeParse({ mode: 'strategies', itemId: 'i' }).success).toBe(true);
    expect(compareArgsSchema.safeParse({ mode: 'strategies' }).success).toBe(false);
    const range = (s: string, e: string) => ({ startDate: s, endDate: e });
    expect(
      compareArgsSchema.safeParse({
        mode: 'periods',
        itemId: 'i',
        baseline: range('2026-01-01', '2026-01-07'),
        current: range('2026-01-08', '2026-01-14'),
      }).success,
    ).toBe(true);
    expect(
      compareArgsSchema.safeParse({
        mode: 'periods',
        baseline: range('2026-01-08', '2026-01-01'),
        current: range('2026-01-08', '2026-01-14'),
      }).success,
    ).toBe(false);
  });
  it('compare: per-mode rules on a single flat object', () => {
    const range = (s: string, e: string) => ({ startDate: s, endDate: e });
    const issues = (v: unknown) =>
      compareArgsSchema.safeParse(v).error?.issues.map((i) => [i.path.join('.'), i.message]);
    expect(issues({ mode: 'strategies' })).toEqual([['itemId', 'Informe itemId ou url']]);
    expect(issues({ mode: 'strategies', itemId: 'i', period: 'custom' })).toEqual([
      ['startDate', 'startDate é obrigatório no período custom'],
      ['endDate', 'endDate é obrigatório no período custom'],
    ]);
    expect(issues({ mode: 'periods' })!.map(([p]) => p)).toEqual(['baseline', 'current']);
    expect(
      issues({ mode: 'periods', baseline: range('2026-01-01', '2026-01-07') })!.map(([p]) => p),
    ).toEqual(['current']);
    expect(issues({ mode: 'bogus', itemId: 'i' })!.map(([p]) => p)).toEqual(['mode']);
    // strategies mode ignores (but still type-checks) baseline/current
    expect(
      compareArgsSchema.safeParse({
        mode: 'strategies',
        url: 'https://a.com',
        baseline: range('2026-01-01', '2026-01-07'),
      }).success,
    ).toBe(true);
  });
  it('compare schema is a plain object (no root union) for LLM tool APIs', () => {
    const json = z.toJSONSchema(compareArgsSchema, { io: 'input' }) as Record<string, unknown>;
    expect(json.type).toBe('object');
    expect(json).not.toHaveProperty('oneOf');
    expect(json).not.toHaveProperty('anyOf');
    expect(json).not.toHaveProperty('allOf');
    expect(Object.keys(json.properties as object)).toEqual(
      expect.arrayContaining([
        'mode',
        'itemId',
        'url',
        'period',
        'strategy',
        'baseline',
        'current',
      ]),
    );
  });
});
