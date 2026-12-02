/** Client configuration snippets and the suggested prompt for the MCP endpoint (docs/mcp-integration.md). */

export const TOKEN_PLACEHOLDER = 'vps_live_seu_token_aqui';
export const TOKEN_FILE_WARNING = 'Não versione este arquivo (contém o token).';

/** Where to put the snippet; with a real token only global (non-committable) locations. */
export function clientFileHint(
  client: (typeof MCP_CLIENTS)[number],
  hasRealToken: boolean,
): string {
  return hasRealToken ? (client.globalFile ?? client.file) : client.file;
}

export const PROMPT_PERIOD = '30 dias';

export type McpClientId = 'cursor' | 'claude-desktop' | 'windsurf' | 'antigravity';

/**
 * `file` is where the snippet goes. `globalFile` is used when a real token is shown: project-level
 * files (e.g. .cursor/mcp.json) are often committed, so only user-global paths are suggested then.
 */
export const MCP_CLIENTS: { id: McpClientId; label: string; file: string; globalFile?: string }[] =
  [
    {
      id: 'cursor',
      label: 'Cursor',
      file: '~/.cursor/mcp.json (ou .cursor/mcp.json no projeto)',
      globalFile: '~/.cursor/mcp.json (global)',
    },
    {
      id: 'claude-desktop',
      label: 'Claude Desktop',
      file: 'Settings > Developer > Edit Config (claude_desktop_config.json)',
    },
    {
      id: 'windsurf',
      label: 'Windsurf',
      file: 'Cascade > MCP Servers > View raw config (mcp_config.json)',
    },
    {
      id: 'antigravity',
      label: 'Antigravity',
      file: 'MCP Servers > Manage MCP Servers > View raw config (mcp_config.json)',
    },
  ];

/** `<API base>/mcp` (a trailing slash on the base is ignored). */
export function mcpEndpoint(apiUrl: string): string {
  return `${apiUrl.replace(/\/+$/, '')}/mcp`;
}

export interface McpSnippetInput {
  url: string;
  /** Full secret; omitted -> placeholder (generic instructions, never a real secret). */
  token?: string | undefined;
  /** Project slug, used to name the server so several projects can coexist in one client. */
  projectSlug?: string | undefined;
}

export function mcpServerName(projectSlug?: string): string {
  return projectSlug ? `vitalspulse-${projectSlug}` : 'vitalspulse';
}

/** Returns the JSON text (2-space indented) for each supported client. */
export function buildMcpSnippets({
  url,
  token,
  projectSlug,
}: McpSnippetInput): Record<McpClientId, string> {
  const name = mcpServerName(projectSlug);
  const secret = token || TOKEN_PLACEHOLDER;
  const bearer = `Bearer ${secret}`;
  const json = (value: unknown) => JSON.stringify(value, null, 2);
  return {
    cursor: json({ mcpServers: { [name]: { url, headers: { Authorization: bearer } } } }),
    'claude-desktop': json({
      mcpServers: {
        [name]: {
          command: 'npx',
          args: ['-y', 'mcp-remote', url, '--header', 'Authorization: Bearer ${VITALS_TOKEN}'],
          env: { VITALS_TOKEN: secret },
        },
      },
    }),
    windsurf: json({
      mcpServers: { [name]: { serverUrl: url, headers: { Authorization: bearer } } },
    }),
    antigravity: json({
      mcpServers: { [name]: { serverUrl: url, headers: { Authorization: bearer } } },
    }),
  };
}

/** Spec §4.3 suggested prompt, verbatim, with the project name filled in. */
export function buildSuggestedPrompt(projectName: string): string {
  return `Analise a performance do projeto ${projectName} nos últimos ${PROMPT_PERIOD} usando as ferramentas do VitalsPulse. Liste primeiro a média global de Mobile e Desktop, destaque as URLs com pior Performance ou Core Web Vitals fora do padrão recomendado (LCP > 2.5s, INP > 200ms, CLS > 0.1) e sugira um plano de ação priorizado com base nos diagnósticos do Lighthouse.`;
}
