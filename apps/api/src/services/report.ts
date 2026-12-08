import {
  pagespeedReportUrl,
  type FieldScope,
  type Opportunity,
  type RunSample,
  type RunStrategy,
} from '@vitalspulse/shared';
import { Prisma } from '../generated/prisma/client.js';
import { prisma } from '../lib/prisma.js';
import { STATS_TIMEZONE } from '../lib/stats.js';
import { performanceRange } from './pagespeed/samples.js';

export const REPORT_RANGES = ['day', 'last-month'] as const;
export type ReportRange = (typeof REPORT_RANGES)[number];

/** Safety cap so a busy month cannot build an unbounded document. */
export const REPORT_RUN_CAP = 5000;

export interface ReportWindow {
  start: Date;
  end: Date;
  /** "04/12/2026" for a day, "novembro de 2026" for the previous month. */
  label: string;
}

export interface ReportRun {
  executedAt: Date;
  strategy: RunStrategy;
  triggerType: 'CRON' | 'MANUAL';
  status: 'SUCCESS' | 'ERROR';
  errorMessage: string | null;
  analyzedUrl: string | null;
  performanceScore: number | null;
  accessibilityScore: number | null;
  bestPracticesScore: number | null;
  seoScore: number | null;
  /** Lab (Lighthouse) metrics. */
  lcpMs: number | null;
  cls: number | null;
  fcpMs: number | null;
  serverResponseMs: number | null;
  speedIndexMs: number | null;
  tbtMs: number | null;
  /** Field (CrUX) metrics and their scope (this URL or the whole origin). */
  fieldLcpMs: number | null;
  fieldInpMs: number | null;
  fieldCls: number | null;
  fieldFcpMs: number | null;
  fieldTtfbMs: number | null;
  fieldScope: FieldScope | null;
  sampleCount: number;
  samples: RunSample[] | null;
  durationMs: number | null;
  opportunities: Opportunity[];
}

export interface ReportItem {
  label: string;
  url: string;
  runs: ReportRun[];
}

export interface MetricsReport {
  projectName: string;
  projectSlug: string;
  range: ReportRange;
  window: ReportWindow;
  timezone: string;
  generatedAt: Date;
  items: ReportItem[];
  truncated: boolean;
}

const NUMBER = new Intl.NumberFormat('pt-BR', { maximumFractionDigits: 1 });

/** Local calendar window in America/Sao_Paulo. `day` is today; `last-month` is the previous calendar month. */
export async function resolveReportWindow(
  range: ReportRange,
  tz: string = STATS_TIMEZONE,
): Promise<ReportWindow> {
  const rows = await prisma.$queryRaw<{ start: Date; end_at: Date }[]>(
    range === 'day'
      ? Prisma.sql`
          WITH l AS (SELECT (now() AT TIME ZONE ${tz}::text)::date AS d)
          SELECT d::timestamp AT TIME ZONE ${tz}::text AS start,
                 (d + 1)::timestamp AT TIME ZONE ${tz}::text AS end_at
          FROM l`
      : Prisma.sql`
          WITH l AS (SELECT (now() AT TIME ZONE ${tz}::text)::timestamp AS local_now)
          SELECT (date_trunc('month', local_now) - interval '1 month') AT TIME ZONE ${tz}::text AS start,
                 date_trunc('month', local_now) AT TIME ZONE ${tz}::text AS end_at
          FROM l`,
  );
  const row = rows[0];
  if (!row) throw new Error('Não foi possível resolver o período do relatório');
  return { start: row.start, end: row.end_at, label: windowLabel(range, row.start, tz) };
}

function windowLabel(range: ReportRange, start: Date, tz: string): string {
  if (range === 'day') {
    return new Intl.DateTimeFormat('pt-BR', {
      timeZone: tz,
      day: '2-digit',
      month: '2-digit',
      year: 'numeric',
    }).format(start);
  }
  const month = new Intl.DateTimeFormat('pt-BR', {
    timeZone: tz,
    month: 'long',
    year: 'numeric',
  }).format(start);
  return month.charAt(0).toUpperCase() + month.slice(1);
}

function asOpportunities(value: unknown): Opportunity[] {
  if (!Array.isArray(value)) return [];
  const list: Opportunity[] = [];
  for (const raw of value) {
    if (typeof raw !== 'object' || raw === null) continue;
    const o = raw as Record<string, unknown>;
    if (typeof o.id !== 'string') continue;
    list.push({
      id: o.id,
      title: typeof o.title === 'string' ? o.title : o.id,
      ...(typeof o.description === 'string' ? { description: o.description } : {}),
      ...(typeof o.savingsMs === 'number' ? { savingsMs: o.savingsMs } : {}),
      ...(typeof o.savingsBytes === 'number' ? { savingsBytes: o.savingsBytes } : {}),
    });
  }
  return list;
}

export async function loadMetricsReport(input: {
  projectId: string;
  projectName: string;
  projectSlug: string;
  range: ReportRange;
  itemId?: string;
}): Promise<MetricsReport> {
  const window = await resolveReportWindow(input.range);
  const items = await prisma.monitoredItem.findMany({
    where: { projectId: input.projectId, ...(input.itemId ? { id: input.itemId } : {}) },
    orderBy: { label: 'asc' },
    select: { id: true, label: true, url: true },
  });
  const runs =
    items.length === 0
      ? []
      : await prisma.pagespeedRun.findMany({
          where: {
            projectId: input.projectId,
            itemId: { in: items.map((i) => i.id) },
            executedAt: { gte: window.start, lt: window.end },
          },
          orderBy: { executedAt: 'desc' },
          take: REPORT_RUN_CAP + 1,
        });
  const truncated = runs.length > REPORT_RUN_CAP;
  const kept = (truncated ? runs.slice(0, REPORT_RUN_CAP) : runs).reverse();
  const byItem = new Map<string, ReportRun[]>();
  for (const run of kept) {
    const list = byItem.get(run.itemId) ?? [];
    list.push({
      executedAt: run.executedAt,
      strategy: run.strategy,
      triggerType: run.triggerType,
      status: run.status,
      errorMessage: run.errorMessage,
      analyzedUrl: run.analyzedUrl,
      performanceScore: run.performanceScore,
      accessibilityScore: run.accessibilityScore,
      bestPracticesScore: run.bestPracticesScore,
      seoScore: run.seoScore,
      lcpMs: run.lcpMs,
      cls: run.cls,
      fcpMs: run.fcpMs,
      serverResponseMs: run.serverResponseMs,
      speedIndexMs: run.speedIndexMs,
      tbtMs: run.tbtMs,
      fieldLcpMs: run.fieldLcpMs,
      fieldInpMs: run.fieldInpMs,
      fieldCls: run.fieldCls,
      fieldFcpMs: run.fieldFcpMs,
      fieldTtfbMs: run.fieldTtfbMs,
      fieldScope: run.fieldScope,
      sampleCount: run.sampleCount,
      samples: Array.isArray(run.samplesJson) ? (run.samplesJson as unknown as RunSample[]) : null,
      durationMs: run.durationMs,
      opportunities: asOpportunities(run.opportunitiesJson),
    });
    byItem.set(run.itemId, list);
  }
  return {
    projectName: input.projectName,
    projectSlug: input.projectSlug,
    range: input.range,
    window,
    timezone: STATS_TIMEZONE,
    generatedAt: new Date(),
    truncated,
    items: items.map((item) => ({
      label: item.label,
      url: item.url,
      runs: byItem.get(item.id) ?? [],
    })),
  };
}

export function reportFilename(
  report: Pick<MetricsReport, 'projectSlug' | 'range'>,
  itemLabel?: string,
): string {
  const span = report.range === 'day' ? 'dia' : 'ultimo-mes';
  const item = itemLabel ? `-${fileSlug(itemLabel)}` : '';
  return `vitalspulse-${fileSlug(report.projectSlug)}${item}-${span}.html`;
}

function fileSlug(value: string): string {
  const slug = value
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 40)
    .replace(/-+$/g, '');
  return slug || 'relatorio';
}

function esc(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function stamp(date: Date, tz: string): string {
  return new Intl.DateTimeFormat('pt-BR', {
    timeZone: tz,
    day: '2-digit',
    month: '2-digit',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  }).format(date);
}

function score(value: number | null): string {
  return value == null ? '—' : String(Math.round(value));
}

function ms(value: number | null): string {
  if (value == null) return '—';
  if (value >= 1000) return `${NUMBER.format(value / 1000)} s`;
  return `${Math.round(value)} ms`;
}

function cls(value: number | null): string {
  if (value == null) return '—';
  return new Intl.NumberFormat('pt-BR', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 3,
  }).format(value);
}

function mean(values: Array<number | null>): number | null {
  const nums = values.filter((v): v is number => v != null);
  return nums.length === 0 ? null : nums.reduce((a, b) => a + b, 0) / nums.length;
}

function avg(values: Array<number | null>): string {
  const m = mean(values);
  return m === null ? '—' : NUMBER.format(m);
}

function avgMs(values: Array<number | null>): string {
  return ms(mean(values));
}

function link(href: string | null, text: string): string {
  if (!href) return esc(text);
  return `<a href="${esc(href)}">${esc(text)}</a>`;
}

function runPageUrl(run: ReportRun, itemUrl: string): string {
  return run.analyzedUrl ?? itemUrl;
}

/** Performance score, followed by the sample range when the run took several samples. */
function perfCell(run: ReportRun): string {
  const range =
    run.sampleCount > 1
      ? performanceRange((run.samples ?? []).map((s) => s.performanceScore))
      : null;
  return range
    ? `${score(run.performanceScore)} <small title="Mediana de ${run.sampleCount} execuções">(${score(range.min)}–${score(range.max)})</small>`
    : score(run.performanceScore);
}

function scopeText(scope: FieldScope | null): string {
  if (scope === 'URL') return 'Esta URL';
  if (scope === 'ORIGIN') return 'Origem';
  return '—';
}

const STRATEGY_TEXT = { MOBILE: 'Mobile', DESKTOP: 'Desktop' } as const;

function originOf(url: string): string {
  try {
    return new URL(url).origin.toLowerCase();
  } catch {
    return url;
  }
}

/**
 * Field INP average with the overview's rule: URL-scope runs if any, else origin-scope runs with
 * each origin counted once; runs without scope (older ones) never count.
 */
function fieldInpText(runs: ReportRun[], itemUrl: string): string {
  const url = runs.filter((r) => r.fieldScope === 'URL');
  if (url.length > 0) {
    return `INP médio (usuários reais, Esta URL) ${avgMs(url.map((r) => r.fieldInpMs))}`;
  }
  const byOrigin = new Map<string, Array<number | null>>();
  for (const r of runs) {
    if (r.fieldScope !== 'ORIGIN') continue;
    const origin = originOf(r.analyzedUrl ?? itemUrl);
    byOrigin.set(origin, [...(byOrigin.get(origin) ?? []), r.fieldInpMs]);
  }
  if (byOrigin.size === 0) return 'INP médio (usuários reais) —';
  return `INP médio (usuários reais, Origem) ${avgMs([...byOrigin.values()].map(mean))}`;
}

/** One line per strategy: lab and field averages are never mixed across Mobile and Desktop. */
function strategySummary(ok: ReportRun[], itemUrl: string): string {
  return (['MOBILE', 'DESKTOP'] as const)
    .map((strategy) => {
      const runs = ok.filter((r) => r.strategy === strategy);
      if (runs.length === 0) return null;
      return `${STRATEGY_TEXT[strategy]}: performance média ${avg(runs.map((r) => r.performanceScore))} · LCP médio (laboratório) ${avgMs(runs.map((r) => r.lcpMs))} · ${fieldInpText(runs, itemUrl)}`;
    })
    .filter((line): line is string => line !== null)
    .map((line) => `<br>${esc(line)}`)
    .join('');
}

/** Columns of the runs table (row-spanning cells of errors and opportunities use it). */
const COLUMNS = 21;

export function renderMetricsReport(report: MetricsReport): string {
  const tz = report.timezone;
  const title =
    report.range === 'day'
      ? `Relatório do dia ${report.window.label}`
      : `Relatório de ${report.window.label}`;
  const success = report.items.reduce(
    (n, item) => n + item.runs.filter((r) => r.status === 'SUCCESS').length,
    0,
  );
  const total = report.items.reduce((n, item) => n + item.runs.length, 0);
  const sections = report.items
    .map((item) => {
      const ok = item.runs.filter((r) => r.status === 'SUCCESS');
      const rows = item.runs
        .map((run) => {
          const page = runPageUrl(run, item.url);
          const psi = pagespeedReportUrl(page, run.strategy);
          const opp =
            run.opportunities.length === 0
              ? ''
              : `<tr class="opp"><td colspan="${COLUMNS}"><strong>Oportunidades:</strong> ${run.opportunities
                  .map((o) => {
                    const savings = [
                      o.savingsMs ? `-${ms(o.savingsMs)}` : '',
                      o.savingsBytes ? `-${Math.round(o.savingsBytes)} B` : '',
                    ]
                      .filter(Boolean)
                      .join(', ');
                    return `${esc(o.title)}${savings ? ` (${esc(savings)})` : ''}`;
                  })
                  .join('; ')}</td></tr>`;
          const error = run.errorMessage
            ? `<tr class="err"><td colspan="${COLUMNS}">${esc(run.errorMessage)}</td></tr>`
            : '';
          return `<tr>
            <td>${esc(stamp(run.executedAt, tz))}</td>
            <td>${run.strategy === 'MOBILE' ? 'Mobile' : 'Desktop'}</td>
            <td>${run.triggerType === 'CRON' ? 'Agendada' : 'Manual'}</td>
            <td>${run.status === 'SUCCESS' ? 'Sucesso' : 'Erro'}</td>
            <td>${perfCell(run)}</td>
            <td>${score(run.accessibilityScore)}</td>
            <td>${score(run.bestPracticesScore)}</td>
            <td>${score(run.seoScore)}</td>
            <td class="lab">${ms(run.lcpMs)}</td>
            <td class="lab">${ms(run.tbtMs)}</td>
            <td class="lab">${cls(run.cls)}</td>
            <td class="lab">${ms(run.fcpMs)}</td>
            <td class="lab">${ms(run.speedIndexMs)}</td>
            <td class="lab">${ms(run.serverResponseMs)}</td>
            <td>${scopeText(run.fieldScope)}</td>
            <td>${ms(run.fieldLcpMs)}</td>
            <td>${ms(run.fieldInpMs)}</td>
            <td>${cls(run.fieldCls)}</td>
            <td>${ms(run.fieldFcpMs)}</td>
            <td>${ms(run.fieldTtfbMs)}</td>
            <td>${psi ? link(psi, psi) : '—'}</td>
          </tr>${error}${opp}`;
        })
        .join('');
      const body =
        item.runs.length === 0
          ? '<p>Nenhuma execução neste período.</p>'
          : `<p class="summary">Execuções: ${item.runs.length} · Sucesso: ${ok.length}${strategySummary(ok, item.url)}</p>
            <table>
              <thead><tr>
                <th colspan="8"></th>
                <th colspan="6" class="lab">Laboratório (Lighthouse)</th>
                <th colspan="6">Usuários reais (CrUX, 28 dias)</th>
                <th></th>
              </tr><tr>
                <th>Data</th><th>Estratégia</th><th>Origem</th><th>Status</th>
                <th>Perf.</th><th>A11y</th><th>BP</th><th>SEO</th>
                <th class="lab">LCP</th><th class="lab">TBT</th><th class="lab">CLS</th><th class="lab">FCP</th><th class="lab">Speed Index</th><th class="lab">Resposta do servidor</th>
                <th>Escopo</th><th>LCP</th><th>INP</th><th>CLS</th><th>FCP</th><th>TTFB</th>
                <th>URL do PageSpeed</th>
              </tr></thead>
              <tbody>${rows}</tbody>
            </table>`;
      return `<section>
        <h2>${esc(item.label)}</h2>
        <p>${link(item.url.startsWith('http://') || item.url.startsWith('https://') ? item.url : null, item.url)}</p>
        ${body}
      </section>`;
    })
    .join('');

  return `<!DOCTYPE html>
<html lang="pt-BR">
<head>
  <meta charset="utf-8">
  <title>${esc(title)} — ${esc(report.projectName)}</title>
  <style>
    body { font-family: system-ui, sans-serif; color: #172033; margin: 2rem; line-height: 1.45; }
    h1 { font-size: 1.4rem; margin-bottom: 0.2rem; }
    h2 { font-size: 1.1rem; margin-bottom: 0.2rem; }
    p, td, th { font-size: 0.85rem; }
    .meta, .summary { color: #445; }
    table { border-collapse: collapse; width: 100%; margin: 0.6rem 0 1.5rem; }
    th, td { border: 1px solid #d5dbe3; padding: 0.3rem 0.4rem; text-align: left; vertical-align: top; }
    th { background: #f4f6f8; }
    a { color: #0b57d0; word-break: break-all; }
    .err td, .opp td { background: #fafafa; }
    .lab { background: #f8fafc; }
    small { color: #556; }
    section { break-inside: avoid; }
  </style>
</head>
<body>
  <h1>${esc(title)}</h1>
  <p class="meta">${esc(report.projectName)} · ${total} execuções · ${success} com sucesso · fuso ${esc(tz)} · gerado em ${esc(stamp(report.generatedAt, tz))}</p>
  <p class="meta">Para guardar em PDF, abra este arquivo no navegador e use Imprimir.</p>
  ${report.truncated ? `<p class="meta">O relatório mostra as ${REPORT_RUN_CAP} execuções mais recentes do período.</p>` : ''}
  ${sections || '<p>Nenhuma URL monitorada.</p>'}
</body>
</html>`;
}
