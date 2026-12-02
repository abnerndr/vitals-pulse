import { describe, expect, it } from 'vitest';
import {
  buildMcpSnippets,
  buildSuggestedPrompt,
  mcpEndpoint,
  mcpServerName,
  TOKEN_PLACEHOLDER,
} from './mcp-config';

const URL_ = 'https://api-vitals.example.com/mcp';
const TOKEN = 'vps_live_abc123XYZ';

describe('mcpEndpoint', () => {
  it('appends /mcp and tolerates trailing slashes', () => {
    expect(mcpEndpoint('http://localhost:3333')).toBe('http://localhost:3333/mcp');
    expect(mcpEndpoint('https://api.x.com//')).toBe('https://api.x.com/mcp');
  });
});

describe('buildMcpSnippets', () => {
  const snippets = buildMcpSnippets({ url: URL_, token: TOKEN, projectSlug: 'loja-virtual' });
  const parsed = Object.fromEntries(Object.entries(snippets).map(([k, v]) => [k, JSON.parse(v)]));

  it('produces valid JSON for every client, keyed by the project server name', () => {
    for (const cfg of Object.values(parsed)) {
      expect(Object.keys(cfg.mcpServers)).toEqual(['vitalspulse-loja-virtual']);
    }
  });

  it('Cursor: url + Bearer header with the token', () => {
    expect(parsed.cursor.mcpServers['vitalspulse-loja-virtual']).toEqual({
      url: URL_,
      headers: { Authorization: `Bearer ${TOKEN}` },
    });
  });

  it('Windsurf and Antigravity use serverUrl', () => {
    for (const id of ['windsurf', 'antigravity']) {
      expect(parsed[id].mcpServers['vitalspulse-loja-virtual']).toEqual({
        serverUrl: URL_,
        headers: { Authorization: `Bearer ${TOKEN}` },
      });
    }
  });

  it('Claude Desktop goes through mcp-remote with the token in env', () => {
    const s = parsed['claude-desktop'].mcpServers['vitalspulse-loja-virtual'];
    expect(s.command).toBe('npx');
    expect(s.args).toEqual([
      '-y',
      'mcp-remote',
      URL_,
      '--header',
      'Authorization: Bearer ${VITALS_TOKEN}',
    ]);
    expect(s.env).toEqual({ VITALS_TOKEN: TOKEN });
  });

  it('without a token every snippet carries the placeholder, never a secret', () => {
    const generic = buildMcpSnippets({ url: URL_ });
    for (const text of Object.values(generic)) {
      expect(() => JSON.parse(text)).not.toThrow();
      expect(text).toContain(TOKEN_PLACEHOLDER);
      expect(text).toContain(URL_);
    }
    expect(Object.keys(JSON.parse(generic.cursor).mcpServers)).toEqual(['vitalspulse']);
  });

  it('keeps special characters in the token JSON-safe', () => {
    const tricky = buildMcpSnippets({ url: URL_, token: 'a"b\\c' });
    expect(JSON.parse(tricky.cursor).mcpServers.vitalspulse.headers.Authorization).toBe(
      'Bearer a"b\\c',
    );
  });
});

describe('mcpServerName', () => {
  it('falls back to vitalspulse', () => {
    expect(mcpServerName()).toBe('vitalspulse');
    expect(mcpServerName('x')).toBe('vitalspulse-x');
  });
});

describe('buildSuggestedPrompt', () => {
  it('fills the project name and keeps "30 dias" and the rest verbatim (spec 4.3)', () => {
    const p = buildSuggestedPrompt('Loja Virtual');
    expect(p).toBe(
      'Analise a performance do projeto Loja Virtual nos últimos 30 dias usando as ferramentas do VitalsPulse. Liste primeiro a média global de Mobile e Desktop, destaque as URLs com pior Performance ou Core Web Vitals fora do padrão recomendado (LCP > 2.5s, INP > 200ms, CLS > 0.1) e sugira um plano de ação priorizado com base nos diagnósticos do Lighthouse.',
    );
    expect(p).not.toContain('[');
  });
});
