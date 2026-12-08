/** Pure extraction of the normalized metrics from a PSI v5 response. Never keeps the raw payload. */

interface Audit {
  title?: string;
  description?: string;
  score?: number | null;
  numericValue?: number | null;
  details?: { type?: string; overallSavingsMs?: number; overallSavingsBytes?: number };
}

interface CruxExperience {
  metrics?: Record<string, { percentile?: number; category?: string } | undefined>;
  overall_category?: string;
  /** True when Google had no data for the URL and answered with the origin's. */
  origin_fallback?: boolean;
}

export interface PsiApiResponse {
  lighthouseResult?: {
    requestedUrl?: string;
    finalUrl?: string;
    lighthouseVersion?: string;
    /** When Google ran this analysis (ISO); repeats when PSI serves a cached result. */
    fetchTime?: string;
    runWarnings?: string[];
    categories?: Record<string, { score?: number | null } | undefined>;
    audits?: Record<string, Audit | undefined>;
  };
  loadingExperience?: CruxExperience;
  originLoadingExperience?: CruxExperience;
}

/** Whether field (CrUX) data describes the URL itself or its whole origin. */
export type FieldScope = 'URL' | 'ORIGIN';

export interface Opportunity {
  id: string;
  title: string;
  description: string;
  savingsMs: number | null;
  savingsBytes: number | null;
  score: number | null;
}

export interface ParsedMetrics {
  performanceScore: number | null;
  accessibilityScore: number | null;
  bestPracticesScore: number | null;
  seoScore: number | null;
  // Lab (Lighthouse) metrics.
  lcpMs: number | null;
  fcpMs: number | null;
  speedIndexMs: number | null;
  tbtMs: number | null;
  cls: number | null;
  /** Lab audit `server-response-time` (not the field TTFB). */
  serverResponseMs: number | null;
  // Field (CrUX, 28 days, p75) metrics.
  fieldLcpMs: number | null;
  fieldInpMs: number | null;
  fieldCls: number | null;
  fieldFcpMs: number | null;
  fieldTtfbMs: number | null;
  fieldScope: FieldScope | null;
  cruxOverallCategory: string | null;
  opportunitiesJson: Opportunity[];
  /** Page PageSpeed loaded after redirects, else the URL it was asked to open. */
  analyzedUrl: string | null;
  lighthouseVersion: string | null;
  /** ISO time Google ran the analysis (lighthouseResult.fetchTime). */
  fetchTime: string | null;
  runWarnings: string[];
}

const MAX_OPPORTUNITIES = 10;
const MAX_DESCRIPTION = 300;
const MAX_URL = 2048;
const MAX_WARNING = 300;
const MAX_VERSION = 50;

function httpUrl(value: unknown): string | null {
  if (typeof value !== 'string') return null;
  const trimmed = value.trim();
  if (trimmed.length === 0 || trimmed.length > MAX_URL) return null;
  try {
    const url = new URL(trimmed);
    if (url.protocol !== 'http:' && url.protocol !== 'https:') return null;
    return url.href;
  } catch {
    return null;
  }
}

const num = (v: unknown): number | null => (typeof v === 'number' && Number.isFinite(v) ? v : null);
const roundOrNull = (v: unknown): number | null => {
  const n = num(v);
  return n === null ? null : Math.round(n);
};

function summarizeDescription(text: string | undefined): string {
  const plain = (text ?? '')
    .replace(/\[([^\]]*)\]\([^)]*\)/g, '$1')
    .replace(/\s+/g, ' ')
    .trim();
  return plain.length > MAX_DESCRIPTION
    ? `${plain.slice(0, MAX_DESCRIPTION - 1).trimEnd()}…`
    : plain;
}

export function extractOpportunities(audits: Record<string, Audit | undefined>): Opportunity[] {
  const list: Opportunity[] = [];
  for (const [id, audit] of Object.entries(audits)) {
    const d = audit?.details;
    if (!audit || !d) continue;
    const savingsMs = num(d.overallSavingsMs);
    const savingsBytes = num(d.overallSavingsBytes);
    const hasSavingsFields = savingsMs !== null || savingsBytes !== null;
    if (d.type !== 'opportunity' && !hasSavingsFields) continue;
    if (!((savingsMs ?? 0) > 0 || (savingsBytes ?? 0) > 0)) continue;
    const score = num(audit.score);
    if (score !== null && score >= 0.9) continue;
    list.push({
      id,
      title: audit.title ?? id,
      description: summarizeDescription(audit.description),
      savingsMs: roundOrNull(savingsMs),
      savingsBytes: roundOrNull(savingsBytes),
      score,
    });
  }
  list.sort(
    (a, b) =>
      (b.savingsMs ?? 0) - (a.savingsMs ?? 0) || (b.savingsBytes ?? 0) - (a.savingsBytes ?? 0),
  );
  return list.slice(0, MAX_OPPORTUNITIES);
}

const hasMetrics = (e: CruxExperience | undefined): e is CruxExperience =>
  !!e?.metrics && Object.keys(e.metrics).length > 0;

/** URL-level data when Google has it; otherwise the origin's, labelled as such. */
function pickField(json: PsiApiResponse): { exp: CruxExperience; scope: FieldScope } | null {
  const url = json.loadingExperience;
  if (hasMetrics(url) && !url.origin_fallback) return { exp: url, scope: 'URL' };
  if (hasMetrics(json.originLoadingExperience))
    return { exp: json.originLoadingExperience, scope: 'ORIGIN' };
  if (hasMetrics(url) && url.origin_fallback) return { exp: url, scope: 'ORIGIN' };
  return null;
}

function isoOrNull(v: unknown): string | null {
  if (typeof v !== 'string') return null;
  const t = Date.parse(v);
  return Number.isNaN(t) ? null : new Date(t).toISOString();
}

export function parsePsiResponse(json: PsiApiResponse): ParsedMetrics {
  const lh = json.lighthouseResult ?? {};
  const cats = lh.categories ?? {};
  const audits = lh.audits ?? {};
  const score = (key: string): number | null => {
    const s = num(cats[key]?.score);
    return s === null ? null : Math.round(s * 100);
  };
  const lab = (id: string): number | null => roundOrNull(audits[id]?.numericValue);
  const field = pickField(json);
  const p75 = (key: string): number | null => num(field?.exp.metrics?.[key]?.percentile);
  const fieldRounded = (key: string): number | null => {
    const v = p75(key);
    return v === null ? null : Math.round(v);
  };
  const fieldClsRaw = p75('CUMULATIVE_LAYOUT_SHIFT_SCORE');
  const version =
    typeof lh.lighthouseVersion === 'string' && lh.lighthouseVersion.trim()
      ? lh.lighthouseVersion.trim().slice(0, MAX_VERSION)
      : null;
  return {
    performanceScore: score('performance'),
    accessibilityScore: score('accessibility'),
    bestPracticesScore: score('best-practices'),
    seoScore: score('seo'),
    lcpMs: lab('largest-contentful-paint'),
    fcpMs: lab('first-contentful-paint'),
    speedIndexMs: lab('speed-index'),
    tbtMs: lab('total-blocking-time'),
    cls: num(audits['cumulative-layout-shift']?.numericValue),
    serverResponseMs: lab('server-response-time'),
    fieldLcpMs: fieldRounded('LARGEST_CONTENTFUL_PAINT_MS'),
    fieldInpMs: fieldRounded('INTERACTION_TO_NEXT_PAINT'),
    // CrUX reports the CLS percentile multiplied by 100.
    fieldCls: fieldClsRaw === null ? null : fieldClsRaw / 100,
    fieldFcpMs: fieldRounded('FIRST_CONTENTFUL_PAINT_MS'),
    fieldTtfbMs: fieldRounded('EXPERIMENTAL_TIME_TO_FIRST_BYTE'),
    fieldScope: field?.scope ?? null,
    cruxOverallCategory: field?.exp.overall_category ?? null,
    opportunitiesJson: extractOpportunities(audits),
    analyzedUrl: httpUrl(lh.finalUrl) ?? httpUrl(lh.requestedUrl),
    lighthouseVersion: version,
    fetchTime: isoOrNull(lh.fetchTime),
    runWarnings: Array.isArray(lh.runWarnings)
      ? lh.runWarnings
          .filter((w): w is string => typeof w === 'string')
          .map((w) => w.slice(0, MAX_WARNING))
      : [],
  };
}
