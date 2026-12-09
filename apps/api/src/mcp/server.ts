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
const DATA_HINT =
  ' Laboratório (Lighthouse: notas, LCP, TBT, CLS, FCP, Speed Index) e campo (CrUX, usuários reais em 28 dias: LCP, INP, CLS, FCP, TTFB) vêm sempre separados. Core Web Vitals usa só dados de campo; sem dado de campo o valor é null, nunca preenchido com laboratório. O campo traz `scope`: URL (dados da própria página) ou ORIGIN (site inteiro).';
const STRATEGY_HINT =
  ' strategy: mobile | desktop | all (padrão all); "all" devolve Mobile e Desktop separados em `byStrategy`, nunca uma média dos dois.';

/** "Mobile: 3 execuções com sucesso; Desktop: 2" style line from a `byStrategy` object. */
function perStrategy(
  byStrategy: Record<string, unknown>,
  describe: (value: Record<string, unknown>) => string,
): string {
  const names: Record<string, string> = { mobile: 'Mobile', desktop: 'Desktop' };
  return Object.entries(byStrategy)
    .map(([k, v]) => `${names[k] ?? k}: ${describe(v as Record<string, unknown>)}`)
    .join('; ');
}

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
        'Resumo do projeto no período, por estratégia (`byStrategy.mobile` / `byStrategy.desktop`): médias de laboratório (performance, acessibilidade, boas práticas, SEO e métricas Lighthouse) e de campo, comparação (delta) com o período anterior de mesma duração, Core Web Vitals (LCP, INP, CLS, FCP, TTFB com status good/needs-improvement/poor) e médias por URL; mais a quantidade de itens.' +
        DATA_HINT +
        STRATEGY_HINT +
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
          `Resumo do projeto ${label}: ${perStrategy(
            d.byStrategy as Record<string, unknown>,
            (v) => `${String(v.runsCount)} execuções com sucesso`,
          )} no período.`,
      ),
  );

  server.registerTool(
    'list_project_items',
    {
      title: 'Listar URLs monitoradas',
      description:
        'Lista todas as URLs (itens) do projeto com id, status ativo/pausado, expressão cron, resumo do agendamento, fuso, próxima execução, último status (QUEUED = na fila de coletas) e o resultado mais recente de cada estratégia (mobile/desktop): `scores`, `lab`, `field` e `samples` (quantas execuções do PageSpeed a coleta fez, com a menor e a maior nota; as notas são a mediana; null com uma execução só).' +
        DATA_HINT +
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
        'Série temporal das execuções de uma URL (itemId ou url; até as 200 mais recentes do período, em ordem cronológica) para identificar quando houve queda. Cada execução traz `scores`, `lab` (LCP, CLS, FCP, TBT, Speed Index, tempo de resposta do servidor), `field` (scope, LCP, INP, CLS, FCP, TTFB), `samples` (quantidade, nota mínima e máxima das execuções do PageSpeed; a nota é a mediana) e `scheduledFor` (horário agendado do cron). Inclui as principais oportunidades do Lighthouse da execução bem-sucedida mais recente de cada estratégia. strategy: mobile | desktop | all (lista as duas, sem misturar médias).' +
        DATA_HINT +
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
        'mode "strategies": compara as médias Mobile vs Desktop de uma URL (itemId ou url obrigatório) no período; cada métrica traz `kind` (lab ou field). mode "periods": compara dois intervalos de datas (baseline e current, cada um com startDate/endDate em YYYY-MM-DD), do projeto inteiro ou de uma URL (itemId/url opcional), por estratégia em `byStrategy`, apontando em `regressions` as métricas que pioraram (scores menores = pior; tempos e CLS maiores = pior). `regressedWebVitals` usa só dados de campo. Valores de campo com escopos diferentes (URL x ORIGIN) não são comparados.' +
        DATA_HINT +
        STRATEGY_HINT +
        SCOPE_HINT,
      inputSchema: compareArgsSchema,
      annotations: READ_ONLY,
    },
    (args) =>
      run('compare_strategies_or_periods', args, compareStrategiesOrPeriods, (d) =>
        d.mode === 'strategies'
          ? `Comparação Mobile x Desktop de ${(d.item as { label: string }).label} no projeto ${label}.`
          : `Comparação de períodos no projeto ${label}: ${perStrategy(
              d.byStrategy as Record<string, unknown>,
              (v) => {
                const regressed = v.regressedWebVitals as string[];
                return regressed.length > 0
                  ? `Web Vitals (campo) que pioraram: ${regressed.join(', ')}`
                  : 'nenhum Web Vital (campo) piorou';
              },
            )}.`,
      ),
  );

  return server;
}
