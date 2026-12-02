import { McpServer } from '@modelcontextprotocol/server';
import {
  compareArgsSchema,
  getItemHistoryArgsSchema,
  getProjectSummaryArgsSchema,
  listProjectItemsArgsSchema,
} from '@vitalspulse/shared';
import { prisma } from '../lib/prisma.js';
import { toToolError, type McpToolContext } from './context.js';
import { compareStrategiesOrPeriods } from './tools/compare.js';
import { getItemHistoryAndDiagnostics } from './tools/history.js';
import { listProjectItems } from './tools/items.js';
import { getProjectSummary } from './tools/summary.js';

/** Spec §4.3, verbatim. */
export const MCP_INSTRUCTIONS =
  'Você está conectado ao servidor MCP do VitalsPulse, responsável por métricas históricas do Google PageSpeed Insights (Lighthouse) e Core Web Vitals. Sempre comece chamando `get_project_summary` ou `list_project_items` para confirmar o escopo do projeto e as URLs monitoradas antes de tirar conclusões. Ao diagnosticar quedas de nota, use `get_item_history_and_diagnostics` para verificar quais métricas (`LCP`, `INP`, `CLS`, `FCP`, `TTFB`) pioraram e priorize as oportunidades de maior impacto em milissegundos ou bytes. Nunca invente valores que não vieram das tools.';

interface Logger {
  error: (obj: unknown, msg?: string) => void;
}

const SCOPE_HINT =
  ' Opcional: projectName ou projectSlug (validados contra o projeto do token; outro projeto = erro de permissão).';
const PERIOD_HINT =
  ' period: 7d | 30d | 90d | 180d | 365d | custom (com startDate/endDate em YYYY-MM-DD); padrão 30d. Datas no fuso America/Sao_Paulo.';
const READ_ONLY = {
  readOnlyHint: true,
  destructiveHint: false,
  idempotentHint: true,
  openWorldHint: false,
};

/** One concise pt-BR line followed by the compact JSON (also sent as structuredContent). */
function toResult(summary: string, data: Record<string, unknown>) {
  return {
    content: [{ type: 'text' as const, text: `${summary}\n${JSON.stringify(data)}` }],
    structuredContent: data,
  };
}

/**
 * Builds a fresh McpServer bound to one authenticated token (stateless: one per HTTP request).
 * Every tool call is logged to usage_logs (source MCP_TOOL); logging never fails the call.
 */
export function createMcpServer(ctx: McpToolContext, log: Logger = console): McpServer {
  const server = new McpServer(
    { name: 'VitalsPulse', version: '1.0.0' },
    { instructions: MCP_INSTRUCTIONS },
  );

  async function run<A>(
    toolName: string,
    args: A,
    fn: (ctx: McpToolContext, args: A) => Promise<Record<string, unknown>>,
    summarize: (data: Record<string, unknown>) => string,
  ) {
    const started = performance.now();
    let statusCode = 200;
    try {
      const data = await fn(ctx, args);
      return toResult(summarize(data), data);
    } catch (err) {
      const toolError = toToolError(err);
      if (!toolError) {
        statusCode = 500;
        log.error({ err, toolName }, 'MCP tool failed');
        return {
          content: [{ type: 'text' as const, text: 'Erro interno ao executar a tool.' }],
          isError: true,
        };
      }
      statusCode = toolError.statusCode;
      return { content: [{ type: 'text' as const, text: toolError.message }], isError: true };
    } finally {
      await prisma.usageLog
        .create({
          data: {
            source: 'MCP_TOOL',
            actionName: toolName,
            tokenId: ctx.tokenId,
            projectId: ctx.project.id,
            statusCode,
            success: statusCode === 200,
            latencyMs: Math.round(performance.now() - started),
          },
        })
        .catch((err: unknown) => log.error({ err, toolName }, 'failed to write MCP usage log'));
    }
  }

  const label = `${ctx.project.name} (${ctx.project.slug})`;

  server.registerTool(
    'get_project_summary',
    {
      title: 'Resumo do projeto',
      description:
        'Médias de performance/acessibilidade/boas práticas/SEO e Core Web Vitals (LCP, INP, CLS, FCP, TTFB, com status good/needs-improvement/poor) do projeto no período, comparação (delta) com o período anterior de mesma duração, médias por URL e quantidade de itens. strategy: mobile | desktop | all (padrão all).' +
        PERIOD_HINT +
        SCOPE_HINT,
      inputSchema: getProjectSummaryArgsSchema,
      annotations: READ_ONLY,
    },
    (args) =>
      run(
        'get_project_summary',
        args,
        getProjectSummary,
        (d) =>
          `Resumo do projeto ${label}: ${String(d.runsCount)} execuções com sucesso no período.`,
      ),
  );

  server.registerTool(
    'list_project_items',
    {
      title: 'Listar URLs monitoradas',
      description:
        'Lista todas as URLs (itens) do projeto com id, status ativo/pausado, expressão cron, resumo do agendamento, fuso, próxima execução, último status e o resultado mais recente de cada estratégia (mobile/desktop).' +
        SCOPE_HINT,
      inputSchema: listProjectItemsArgsSchema,
      annotations: READ_ONLY,
    },
    (args) =>
      run(
        'list_project_items',
        args,
        listProjectItems,
        (d) => `Projeto ${label}: ${(d.items as unknown[]).length} URL(s) monitorada(s).`,
      ),
  );

  server.registerTool(
    'get_item_history_and_diagnostics',
    {
      title: 'Histórico e diagnósticos de uma URL',
      description:
        'Série temporal das execuções de uma URL (itemId ou url; até as 200 mais recentes do período, em ordem cronológica) com scores e métricas (LCP, INP, CLS, FCP, TTFB, TBT) para identificar quando houve queda, mais as principais oportunidades do Lighthouse da execução bem-sucedida mais recente de cada estratégia. strategy: mobile | desktop | all.' +
        PERIOD_HINT +
        SCOPE_HINT,
      inputSchema: getItemHistoryArgsSchema,
      annotations: READ_ONLY,
    },
    (args) =>
      run('get_item_history_and_diagnostics', args, getItemHistoryAndDiagnostics, (d) => {
        const item = d.item as { label: string; url: string };
        return `Histórico de ${item.label} (${item.url}): ${(d.runs as unknown[]).length} de ${String(d.totalRunsInRange)} execuções no período.`;
      }),
  );

  server.registerTool(
    'compare_strategies_or_periods',
    {
      title: 'Comparar estratégias ou períodos',
      description:
        'mode "strategies": compara as médias Mobile vs Desktop de uma URL (itemId ou url obrigatório) no período. mode "periods": compara dois intervalos de datas (baseline e current, cada um com startDate/endDate em YYYY-MM-DD), do projeto inteiro ou de uma URL (itemId/url opcional), apontando em `regressions` as métricas que pioraram (scores menores = pior; LCP, INP, CLS, FCP, TTFB maiores = pior).' +
        SCOPE_HINT,
      inputSchema: compareArgsSchema,
      annotations: READ_ONLY,
    },
    (args) =>
      run('compare_strategies_or_periods', args, compareStrategiesOrPeriods, (d) =>
        d.mode === 'strategies'
          ? `Comparação Mobile x Desktop de ${(d.item as { label: string }).label} no projeto ${label}.`
          : `Comparação de períodos no projeto ${label}: ${
              (d.regressedWebVitals as string[]).length > 0
                ? `Web Vitals que pioraram: ${(d.regressedWebVitals as string[]).join(', ')}.`
                : 'nenhum Web Vital piorou.'
            }`,
      ),
  );

  return server;
}
