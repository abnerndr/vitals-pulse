import type { RunStrategy } from './enums.js';

const MAX_URL = 2048;

/** PageSpeed Insights report for a measured page. Null when the page URL is not http(s). */
export function pagespeedReportUrl(pageUrl: string, strategy: RunStrategy): string | null {
  const trimmed = pageUrl.trim();
  if (trimmed.length === 0 || trimmed.length > MAX_URL) return null;
  let page: URL;
  try {
    page = new URL(trimmed);
  } catch {
    return null;
  }
  if (page.protocol !== 'http:' && page.protocol !== 'https:') return null;
  const report = new URL('https://pagespeed.web.dev/analysis');
  report.searchParams.set('url', page.href);
  report.searchParams.set('form_factor', strategy === 'MOBILE' ? 'mobile' : 'desktop');
  return report.toString();
}
