// `pnpm lighthouse`: Lighthouse (mobile + desktop) against the production build of apps/web.
// Starts the same isolated stack as `pnpm e2e` (fresh DB vitalspulse_e2e, PSI mock), creates one project
// with one collected run so the authenticated pages have data, then audits /login (anonymous) and
// / + the project page (session cookie via extraHeaders). Prints a table and writes JSON to
// LH_OUT (default .superpowers/sdd/action-plan/lighthouse.json). Env: CHROME_PATH, E2E_SKIP_BUILD=1.
import lighthouse from 'lighthouse';
import desktopConfig from 'lighthouse/core/config/desktop-config.js';
import * as chromeLauncher from 'chrome-launcher';
import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { ROOT, build, cfg, prepareDatabase, startStack, stopStack } from './e2e/stack.mjs';

const OUT = process.env.LH_OUT ?? join(ROOT, '.superpowers/sdd/action-plan/lighthouse.json');
const WEB = cfg.webUrl;
const API = cfg.apiUrl;
const call = async (method, path, body, cookie) => {
  const res = await fetch(`${API}${path}`, {
    method,
    headers: {
      'Content-Type': 'application/json',
      Origin: WEB,
      ...(cookie ? { Cookie: cookie } : {}),
    },
    body: body ? JSON.stringify(body) : undefined,
  });
  return { res, json: await res.json().catch(() => null) };
};

let chrome;
const rows = [];
try {
  await prepareDatabase();
  build({ skip: process.env.E2E_SKIP_BUILD === '1' });
  await startStack();

  const login = await call('POST', '/api/auth/login', {
    email: cfg.admin.email,
    password: cfg.admin.password,
  });
  const cookie = login.res.headers
    .getSetCookie()
    .map((c) => c.split(';')[0])
    .join('; ');
  const project = (await call('POST', '/api/projects', { name: 'Loja Lighthouse' }, cookie)).json
    .project;
  const item = (
    await call(
      'POST',
      `/api/projects/${project.slug}/items`,
      {
        label: 'Home',
        url: 'https://93.184.216.34/lh',
        strategy: 'BOTH',
        cronExpression: '0 3 * * *',
      },
      cookie,
    )
  ).json.item;
  await call('POST', `/api/items/${item.id}/run`, undefined, cookie);
  let collected = false;
  for (let i = 0; i < 60 && !collected; i++) {
    const { json } = await call('GET', `/api/projects/${project.slug}/items`, undefined, cookie);
    const status = json.items[0].lastStatus;
    if (status === 'ERROR') throw new Error('PSI run finished with ERROR (is the mock reachable?)');
    collected = status === 'SUCCESS';
    if (!collected) await new Promise((r) => setTimeout(r, 500));
  }
  if (!collected)
    throw new Error('the PSI run never reached SUCCESS; refusing to audit empty pages');

  chrome = await chromeLauncher.launch({
    chromePath: process.env.CHROME_PATH ?? '/usr/bin/google-chrome',
    chromeFlags: ['--headless=new', '--no-sandbox', '--disable-gpu'],
  });
  const targets = [
    ['/login (anônimo)', '/login', false],
    ['/ (dashboard)', '/', true],
    ['/projects/:slug (visão geral)', `/projects/${project.slug}`, true],
  ];
  for (const [label, path, authed] of targets) {
    for (const form of ['mobile', 'desktop']) {
      const flags = {
        port: chrome.port,
        output: 'json',
        logLevel: 'error',
        onlyCategories: ['performance', 'accessibility', 'best-practices', 'seo'],
        ...(authed ? { extraHeaders: { Cookie: cookie } } : {}),
      };
      const runner = await lighthouse(
        `${WEB}${path}`,
        flags,
        form === 'desktop' ? desktopConfig : undefined,
      );
      const lhr = runner.lhr;
      const a = lhr.audits;
      const score = (c) => Math.round((lhr.categories[c]?.score ?? 0) * 100);
      rows.push({
        page: label,
        form,
        finalUrl: lhr.finalDisplayedUrl,
        performance: score('performance'),
        accessibility: score('accessibility'),
        bestPractices: score('best-practices'),
        seo: score('seo'),
        fcpMs: Math.round(a['first-contentful-paint'].numericValue),
        lcpMs: Math.round(a['largest-contentful-paint'].numericValue),
        tbtMs: Math.round(a['total-blocking-time'].numericValue),
        cls: Number(a['cumulative-layout-shift'].numericValue.toFixed(3)),
        speedIndexMs: Math.round(a['speed-index'].numericValue),
        contrastNodes: (a['color-contrast']?.details?.items ?? []).map(
          (i) => `${i.node?.snippet?.slice(0, 110)} :: ${i.node?.explanation?.slice(0, 160)}`,
        ),
        failed: Object.values(a)
          .filter(
            (x) =>
              x.score !== null &&
              x.score < 0.9 &&
              x.scoreDisplayMode !== 'informative' &&
              x.scoreDisplayMode !== 'notApplicable' &&
              x.scoreDisplayMode !== 'manual',
          )
          .map((x) => `${x.id}(${Math.round(x.score * 100)})`),
      });
      console.log(
        `${label} [${form}] perf ${rows.at(-1).performance} a11y ${rows.at(-1).accessibility} bp ${rows.at(-1).bestPractices} seo ${rows.at(-1).seo} | LCP ${rows.at(-1).lcpMs}ms TBT ${rows.at(-1).tbtMs}ms CLS ${rows.at(-1).cls}`,
      );
      for (const n of rows.at(-1).contrastNodes) console.log(`    contrast: ${n}`);
      if (rows.at(-1).failed.length) console.log(`    below 90: ${rows.at(-1).failed.join(', ')}`);
    }
  }
  mkdirSync(dirname(OUT), { recursive: true });
  writeFileSync(OUT, JSON.stringify(rows, null, 2));
  console.log(`wrote ${OUT}`);
} finally {
  await chrome?.kill();
  await stopStack({ dropDb: true });
}
