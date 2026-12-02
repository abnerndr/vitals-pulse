import type { FastifyCorsOptions } from '@fastify/cors';
import { NodeStreamableHTTPServerTransport } from '@modelcontextprotocol/node';
import type { FastifyPluginAsync, FastifyReply } from 'fastify';
import { HttpError } from '../lib/http-error.js';
import { authenticateBearer } from '../lib/tokens.js';
import { createMcpServer } from '../mcp/server.js';

declare module 'fastify' {
  interface FastifyContextConfig {
    /** Per-route @fastify/cors override (false disables CORS for the route). */
    cors?: false | FastifyCorsOptions;
  }
}

export interface McpRoutesOptions {
  /** Normalized browser Origins allowed on /mcp (env MCP_ALLOWED_ORIGINS). */
  allowedOrigins: string[];
  /** Max POST /mcp requests per IP per minute. */
  rateLimitMax: number;
}

const jsonRpcError = (code: number, message: string) => ({
  jsonrpc: '2.0',
  error: { code, message },
  id: null,
});

/**
 * Remote MCP server (spec §4.2), Streamable HTTP in stateless mode: every POST gets a fresh
 * McpServer + transport bound to the bearer token's project. Gates (plain HTTP errors, before any
 * MCP handling): Origin allowlist (R7: absent = CLI/desktop client, allowed) then the bearer token.
 */
export const mcpRoutes: FastifyPluginAsync<McpRoutesOptions> = async (
  app,
  { allowedOrigins, rateLimitMax },
) => {
  // Compared as a parsed origin (case, default port); "null" or unparsable values are rejected.
  const isAllowedOrigin = (origin: string) => {
    try {
      return allowedOrigins.includes(new URL(origin).origin);
    } catch {
      return false;
    }
  };

  // /mcp is not part of the web app's credentialed CORS (WEB_ORIGIN): only MCP_ALLOWED_ORIGINS get
  // CORS headers (no credentials), and with an empty list CORS is disabled for the route.
  const config = {
    cors:
      allowedOrigins.length > 0
        ? {
            origin: allowedOrigins,
            credentials: false,
            methods: ['POST'],
            allowedHeaders: [
              'Authorization',
              'Content-Type',
              'Accept',
              'Mcp-Protocol-Version',
              'Mcp-Session-Id',
              'Last-Event-ID',
            ],
            exposedHeaders: ['WWW-Authenticate', 'Mcp-Session-Id'],
          }
        : (false as const),
  };

  const methodNotAllowed = async (_request: unknown, reply: FastifyReply) =>
    reply.code(405).header('Allow', 'POST').send(jsonRpcError(-32000, 'Method not allowed.'));
  app.get('/mcp', { config }, methodNotAllowed);
  app.delete('/mcp', { config }, methodNotAllowed);
  // Reached only when the CORS hook did not answer a preflight itself.
  app.options('/mcp', { config }, methodNotAllowed);

  const postConfig = { ...config, rateLimit: { max: rateLimitMax, timeWindow: '1 minute' } };
  app.post('/mcp', { config: postConfig }, async (request, reply) => {
    const { origin } = request.headers;
    if (origin !== undefined && !isAllowedOrigin(origin)) {
      return reply.code(403).send({ error: 'Origin não permitida' });
    }

    let auth: Awaited<ReturnType<typeof authenticateBearer>>;
    try {
      auth = await authenticateBearer(request.headers.authorization, { log: request.log });
    } catch (err) {
      if (err instanceof HttpError && err.statusCode === 401) {
        return reply.code(401).header('WWW-Authenticate', 'Bearer').send({ error: err.message });
      }
      throw err;
    }

    const server = createMcpServer({ tokenId: auth.token.id, project: auth.project }, request.log);
    const transport = new NodeStreamableHTTPServerTransport({ sessionIdGenerator: undefined });

    // From here on the SDK writes the raw response. Headers already set on the Fastify reply (CORS)
    // are not flushed by a hijacked reply, so copy them onto the raw response first.
    reply.hijack();
    for (const [name, value] of Object.entries(reply.getHeaders())) {
      if (value !== undefined) reply.raw.setHeader(name, value);
    }
    reply.raw.on('close', () => {
      void transport.close();
      void server.close();
    });
    try {
      await server.connect(transport);
      await transport.handleRequest(request.raw, reply.raw, request.body);
    } catch (err) {
      request.log.error({ err }, 'MCP request failed');
      if (!reply.raw.headersSent) {
        reply.raw.writeHead(500, { 'content-type': 'application/json' });
        reply.raw.end(JSON.stringify(jsonRpcError(-32603, 'Internal server error')));
      } else {
        reply.raw.end(); // ends the stream so 'close' fires and the server/transport are released
      }
    }
  });
};
