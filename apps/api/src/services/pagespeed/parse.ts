/** Pure extraction of the normalized metrics from a PSI v5 response. Never keeps the raw payload. */

interface Audit {
  title?: string;
  description?: string;
  score?: number | null;
  numericValue?: number | null;
  details?: { type?: string; overallSavingsMs?: number; overallSavingsBytes?: number };
}

export interface PsiApiResponse {
  lighthouseResult?: {
    requestedUrl?: string;
    finalUrl?: string;
    categories?: Record<string, { score?: number | null } | undefined>;
    audits?: Record<string, Audit | undefined>;
  };
  loadingExperience?: {
    metrics?: Record<string, { percentile?: number; category?: string } | undefined>;
    overall_category?: string;
  };
}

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
  lcpMs: number | null;
  fcpMs: number | null;
  ttfbMs: number | null;
  speedIndexMs: number | null;
  tbtMs: number | null;
  cls: number | null;
  inpMs: number | null;
  cruxOverallCategory: string | null;
  opportunitiesJson: Opportunity[];
  /** Page PageSpeed loaded after redirects, else the URL it was asked to open. */
  analyzedUrl: string | null;
}

const MAX_OPPORTUNITIES = 10;
const MAX_DESCRIPTION = 300;
const MAX_URL = 2048;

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

export function parsePsiResponse(json: PsiApiResponse): ParsedMetrics {
  const lh = json.lighthouseResult ?? {};
  const cats = lh.categories ?? {};
  const audits = lh.audits ?? {};
  const score = (key: string): number | null => {
    const s = num(cats[key]?.score);
    return s === null ? null : Math.round(s * 100);
  };
  const lab = (id: string): number | null => roundOrNull(audits[id]?.numericValue);
  const crux = json.loadingExperience;
  return {
    performanceScore: score('performance'),
    accessibilityScore: score('accessibility'),
    bestPracticesScore: score('best-practices'),
    seoScore: score('seo'),
    lcpMs: lab('largest-contentful-paint'),
    fcpMs: lab('first-contentful-paint'),
    ttfbMs: lab('server-response-time'),
    speedIndexMs: lab('speed-index'),
    tbtMs: lab('total-blocking-time'),
    cls: num(audits['cumulative-layout-shift']?.numericValue),
    inpMs: roundOrNull(crux?.metrics?.INTERACTION_TO_NEXT_PAINT?.percentile),
    cruxOverallCategory: crux?.overall_category ?? null,
    opportunitiesJson: extractOpportunities(audits),
    analyzedUrl: httpUrl(lh.finalUrl) ?? httpUrl(lh.requestedUrl),
  };
}
