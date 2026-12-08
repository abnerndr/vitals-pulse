import { Client, StreamableHTTPClientTransport } from '@modelcontextprotocol/client';
import type { FastifyInstance } from 'fastify';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { buildApp } from '../src/app.js';
import { loadEnv } from '../src/config/env.js';
import { prisma } from '../src/lib/prisma.js';
import { generateToken, hashToken, TOKEN_PREFIX_LENGTH } from '../src/lib/tokens.js';
import { MCP_INSTRUCTIONS } from '../src/mcp/server.js';
import { createUser, resetAll } from './support/helpers.js';

// structuredContent is an untyped JSON object; tests navigate it freely.
// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Json = any;

const ALLOWED_ORIGIN = 'https://inspector.example.com';
const SPEC_INSTRUCTIONS =
  'Você está conectado ao servidor MCP do VitalsPulse, responsável por métricas históricas do Google PageSpeed Insights (Lighthouse) e Core Web Vitals. Sempre comece chamando `get_project_summary` ou `list_project_items` para confirmar o escopo do projeto e as URLs monitoradas antes de tirar conclusões. Ao diagnosticar quedas de nota, use `get_item_history_and_diagnostics` para verificar quais métricas (`LCP`, `INP`, `CLS`, `FCP`, `TTFB`) pioraram e priorize as oportunidades de maior impacto em milissegundos ou bytes. Nunca invente valores que não vieram das tools.';
const INIT = {
  jsonrpc: '2.0',
  id: 1,
  method: 'initialize',
  params: {
    protocolVersion: '2025-06-18',
    capabilities: {},
    clientInfo: { name: 'inject-test', version: '0.0.0' },
  },
};

let app: FastifyInstance;
let secret: string;
let tokenId: string;
let projectId: string;

async function makeToken(extra: { revokedAt?: Date; expiresAt?: Date } = {}) {
  const user = await prisma.user.findFirstOrThrow();
  const s = generateToken();
  const t = await prisma.secretToken.create({
    data: {
      projectId,
      name: 'Cursor',
      tokenPrefix: s.slice(0, TOKEN_PREFIX_LENGTH),
      tokenHash: hashToken(s),
      createdById: user.id,
      ...extra,
    },
  });
  return { secret: s, id: t.id };
}

beforeAll(async () => {
  app = await buildApp({
    logger: false,
    env: loadEnv({ ...process.env, MCP_ALLOWED_ORIGINS: ALLOWED_ORIGIN }),
  });
  await app.ready();
});

beforeEach(async () => {
  await resetAll();
  const user = await createUser({ role: 'ADMIN' });
  const project = await prisma.project.create({
    data: {
      name: 'Loja Virtual',
      slug: 'loja-virtual',
      createdById: user.id,
      organizationId: user.organizationId,
    },
  });
  projectId = project.id;
  await prisma.project.create({
    data: {
      name: 'Outro',
      slug: 'outro',
      createdById: user.id,
      organizationId: user.organizationId,
    },
  });
  const item = await prisma.monitoredItem.create({
    data: {
      projectId,
      label: 'Home',
      url: 'https://loja.example.com/',
      cronExpression: '0 8 * * *',
      scheduleSummary: 'Todos os dias às 08:00',
    },
  });
  await prisma.pagespeedRun.create({
    data: {
      itemId: item.id,
      projectId,
      strategy: 'MOBILE',
      triggerType: 'CRON',
      status: 'SUCCESS',
      performanceScore: 72,
      lcpMs: 3100,
      fieldInpMs: 180,
      cls: 0.02,
      executedAt: new Date(Date.now() - 86400e3),
    },
  });
  ({ secret, id: tokenId } = await makeToken());
});

afterAll(async () => {
  await resetAll();
  await app.close();
  await prisma.$disconnect();
});

const post = (headers: Record<string, string | undefined>, payload: unknown = INIT) =>
  app.inject({
    method: 'POST',
    url: '/mcp',
    headers: {
      'content-type': 'application/json',
      accept: 'application/json, text/event-stream',
      ...(Object.fromEntries(Object.entries(headers).filter(([, v]) => v !== undefined)) as Record<
        string,
        string
      >),
    },
    payload: JSON.stringify(payload),
  });

describe('/mcp HTTP gates', () => {
  it('401 + WWW-Authenticate without a token or with a malformed one', async () => {
    for (const headers of [{}, { authorization: 'Bearer nope' }, { authorization: secret }]) {
      const res = await post(headers);
      expect(res.statusCode).toBe(401);
      expect(res.headers['www-authenticate']).toBe('Bearer');
      expect(res.json()).toEqual({ error: 'Token inválido' });
    }
  });

  it('401 for revoked and expired tokens', async () => {
    const revoked = await makeToken({ revokedAt: new Date() });
    const expired = await makeToken({ expiresAt: new Date(Date.now() - 1000) });
    for (const t of [revoked, expired]) {
      const res = await post({ authorization: `Bearer ${t.secret}` });
      expect(res.statusCode).toBe(401);
      expect(res.headers['www-authenticate']).toBe('Bearer');
    }
  });

  it('403 when Origin is present and not allowed (checked before the token)', async () => {
    for (const headers of [
      { origin: 'https://evil.example.com', authorization: `Bearer ${secret}` },
      { origin: 'http://localhost:3000', authorization: `Bearer ${secret}` }, // WEB_ORIGIN is not an MCP origin
      { origin: 'https://evil.example.com' },
      { origin: 'null', authorization: `Bearer ${secret}` },
      { origin: 'not a url', authorization: `Bearer ${secret}` },
    ]) {
      const res = await post(headers);
      expect(res.statusCode).toBe(403);
      expect(res.json()).toEqual({ error: 'Origin não permitida' });
    }
  });

  it('accepts a valid token without Origin or with an allowed Origin', async () => {
    for (const headers of [
      { authorization: `Bearer ${secret}` },
      { authorization: `Bearer ${secret}`, origin: ALLOWED_ORIGIN },
      // Compared as a parsed origin: scheme/host case and the default port do not matter.
      { authorization: `Bearer ${secret}`, origin: 'HTTPS://Inspector.Example.com:443' },
    ]) {
      const res = await post(headers);
      expect(res.statusCode).toBe(200);
      expect(res.headers['mcp-session-id']).toBeUndefined(); // stateless
      expect(res.body).toContain('"serverInfo"');
      expect(res.body).toContain('VitalsPulse');
    }
  });

  it('rate limits POST /mcp per IP', async () => {
    const limited = await buildApp({
      logger: false,
      mcpRateLimitMax: 2,
      env: loadEnv({ ...process.env, MCP_ALLOWED_ORIGINS: ALLOWED_ORIGIN }),
    });
    try {
      const send = () =>
        limited.inject({ method: 'POST', url: '/mcp', headers: { authorization: 'Bearer x' } });
      expect((await send()).statusCode).toBe(401);
      expect((await send()).statusCode).toBe(401);
      expect((await send()).statusCode).toBe(429);
    } finally {
      await limited.close();
    }
  });

  it('GET and DELETE /mcp answer 405 with Allow: POST', async () => {
    for (const method of ['GET', 'DELETE'] as const) {
      const res = await app.inject({ method, url: '/mcp' });
      expect(res.statusCode).toBe(405);
      expect(res.headers.allow).toBe('POST');
      expect(res.json()).toMatchObject({ jsonrpc: '2.0', error: { code: -32000 }, id: null });
    }
  });

  it('is exempt from the web CORS config; allowed MCP origins get their own CORS', async () => {
    const preflight = (origin: string) =>
      app.inject({
        method: 'OPTIONS',
        url: '/mcp',
        headers: {
          origin,
          'access-control-request-method': 'POST',
          'access-control-request-headers': 'authorization,content-type',
        },
      });
    const web = await preflight('http://localhost:3000');
    expect(web.headers['access-control-allow-origin']).toBeUndefined();
    expect(web.headers['access-control-allow-credentials']).toBeUndefined();
    const allowed = await preflight(ALLOWED_ORIGIN);
    expect(allowed.statusCode).toBe(204);
    expect(allowed.headers['access-control-allow-origin']).toBe(ALLOWED_ORIGIN);
    expect(allowed.headers['access-control-allow-credentials']).toBeUndefined();
    expect(String(allowed.headers['access-control-allow-headers'])).toMatch(/authorization/i);

    const res = await post({ authorization: `Bearer ${secret}`, origin: ALLOWED_ORIGIN });
    expect(res.headers['access-control-allow-origin']).toBe(ALLOWED_ORIGIN);
    // The browser CORS config of the web app still applies to /api routes.
    const api = await app.inject({
      method: 'GET',
      url: '/health',
      headers: { origin: 'http://localhost:3000' },
    });
    expect(api.headers['access-control-allow-origin']).toBe('http://localhost:3000');
  });
});

describe('/mcp end-to-end with the SDK client (Streamable HTTP)', () => {
  let baseUrl: URL;

  beforeAll(async () => {
    const address = await app.listen({ port: 0, host: '127.0.0.1' });
    baseUrl = new URL('/mcp', address);
  });

  async function connect(token = secret) {
    const client = new Client({ name: 'vitest', version: '0.0.0' });
    const transport = new StreamableHTTPClientTransport(baseUrl, {
      requestInit: { headers: { Authorization: `Bearer ${token}` } },
    });
    await client.connect(transport);
    return client;
  }

  it('advertises the verbatim instructions and exactly the 4 tools', async () => {
    expect(MCP_INSTRUCTIONS).toBe(SPEC_INSTRUCTIONS);
    const client = await connect();
    try {
      expect(client.getInstructions()).toBe(SPEC_INSTRUCTIONS);
      const { tools } = await client.listTools();
      expect(tools.map((t) => t.name).sort()).toEqual([
        'compare_strategies_or_periods',
        'get_item_history_and_diagnostics',
        'get_project_summary',
        'list_project_items',
      ]);
      // Anthropic/OpenAI/Gemini tool APIs reject root unions: every schema is a plain object.
      for (const t of tools) {
        expect(t.inputSchema.type).toBe('object');
        expect(t.inputSchema.properties).toBeTypeOf('object');
        for (const k of ['oneOf', 'anyOf', 'allOf']) expect(t.inputSchema).not.toHaveProperty(k);
      }
      const compareSchema = tools.find((t) => t.name === 'compare_strategies_or_periods')!;
      expect(Object.keys(compareSchema.inputSchema.properties ?? {})).toEqual(
        expect.arrayContaining(['mode', 'itemId', 'url', 'period', 'baseline', 'current']),
      );
      const summary = tools.find((t) => t.name === 'get_project_summary')!;
      expect(Object.keys(summary.inputSchema.properties ?? {})).toEqual(
        expect.arrayContaining(['projectName', 'projectSlug', 'period', 'strategy']),
      );
    } finally {
      await client.close();
    }
  });

  it('runs get_project_summary with the project name and logs usage', async () => {
    const client = await connect();
    try {
      const ok = await client.callTool({
        name: 'get_project_summary',
        arguments: { projectName: 'loja virtual', period: '7d', strategy: 'mobile' },
      });
      expect(ok.isError).toBeFalsy();
      const data = ok.structuredContent as Json;
      expect(data.project).toEqual({ name: 'Loja Virtual', slug: 'loja-virtual' });
      expect(Object.keys(data.byStrategy)).toEqual(['mobile']);
      const mobile = data.byStrategy.mobile;
      expect(mobile.runsCount).toBe(1);
      expect(mobile.lab.current.performance).toBe(72);
      expect(mobile.lab.current.lcpMs).toBe(3100);
      expect(mobile.lab.current.fcpMs).toBeNull(); // never invented
      // Core Web Vitals are field (CrUX) data: this run has none, so LCP stays empty.
      expect(mobile.coreWebVitals[0]).toMatchObject({ metric: 'LCP', value: null, status: null });
      const text = (ok.content as { type: string; text: string }[])[0]!;
      expect(text.type).toBe('text');
      expect(text.text).toContain('Loja Virtual');
      expect(text.text).toContain('"runsCount":1');

      const denied = await client.callTool({
        name: 'get_project_summary',
        arguments: { projectName: 'Outro' },
      });
      expect(denied.isError).toBe(true);
      expect((denied.content as { text: string }[])[0]!.text).toBe(
        "Este token só tem acesso ao projeto 'Loja Virtual' (loja-virtual).",
      );
      expect(denied.structuredContent).toBeUndefined();

      const items = await client.callTool({ name: 'list_project_items', arguments: {} });
      expect((items.structuredContent as Json).items).toHaveLength(1);
    } finally {
      await client.close();
    }

    const logs = await prisma.usageLog.findMany({ orderBy: { createdAt: 'asc' } });
    expect(logs.map((l) => [l.source, l.actionName, l.statusCode, l.success])).toEqual([
      ['MCP_TOOL', 'get_project_summary', 200, true],
      ['MCP_TOOL', 'get_project_summary', 403, false],
      ['MCP_TOOL', 'list_project_items', 200, true],
    ]);
    for (const l of logs) {
      expect(l).toMatchObject({ tokenId, projectId, userId: null });
      expect(l.latencyMs).toBeGreaterThanOrEqual(0);
    }
  });

  it('runs history and compare tools; invalid args come back as tool errors', async () => {
    const client = await connect();
    try {
      const history = await client.callTool({
        name: 'get_item_history_and_diagnostics',
        arguments: { url: 'https://loja.example.com', period: '7d' },
      });
      expect(history.isError).toBeFalsy();
      expect((history.structuredContent as Json).runs).toHaveLength(1);

      const compare = await client.callTool({
        name: 'compare_strategies_or_periods',
        arguments: { mode: 'strategies', url: 'https://loja.example.com/' },
      });
      expect(compare.isError).toBeFalsy();
      expect((compare.structuredContent as Json).mobile.lab.performance).toBe(72);
      expect((compare.structuredContent as Json).desktop.lab.performance).toBeNull();

      const invalid = await client.callTool({
        name: 'compare_strategies_or_periods',
        arguments: { mode: 'strategies' }, // itemId or url required
      });
      expect(invalid.isError).toBe(true);
      expect((invalid.content as { text: string }[])[0]!.text).toMatch(/Informe itemId ou url/);

      const foreign = await client.callTool({
        name: 'get_item_history_and_diagnostics',
        arguments: { url: 'https://elsewhere.example.com/' },
      });
      expect(foreign.isError).toBe(true);
      expect((foreign.content as { text: string }[])[0]!.text).toBe(
        'Item não encontrado neste projeto.',
      );
    } finally {
      await client.close();
    }
  });

  it('rejects the SDK client without a valid token', async () => {
    await expect(connect('vps_live_invalid')).rejects.toThrow();
  });
});
