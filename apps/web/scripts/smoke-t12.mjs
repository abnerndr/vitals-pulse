/* global document, window, getComputedStyle */
// Browser smoke for T12 (Dashboard do Projeto). Requires the running stack (web + API + Postgres):
//   WEB_URL (default http://localhost:3000), API_URL (default http://localhost:3333),
//   SMOKE_ADMIN_EMAIL / SMOKE_ADMIN_PASSWORD, psql access to db `vitalspulse`, CHROME_PATH.
// Seeds rows via psql (t12-seed.sql) and removes them in `finally` (t12-cleanup.sql).
import { chromium } from 'playwright-core';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const WEB = process.env.WEB_URL ?? 'http://localhost:3000';
const API = process.env.API_URL ?? 'http://localhost:3333';
const ADMIN_EMAIL = process.env.SMOKE_ADMIN_EMAIL ?? 'admin@example.com';
const ADMIN_PASSWORD = process.env.SMOKE_ADMIN_PASSWORD ?? 'change-me-please';
const SHOTS = process.env.SHOTS_DIR ?? '../../.superpowers/sdd/action-plan/shots';
const DB_URL =
  process.env.SMOKE_DATABASE_URL ?? 'postgresql://postgres:postgres@localhost:5432/vitalspulse';
mkdirSync(SHOTS, { recursive: true });

const sql = (file) =>
  execFileSync(
    'psql',
    [DB_URL, '-v', 'ON_ERROR_STOP=1', '-q', '-f', fileURLToPath(new URL(file, import.meta.url))],
    { stdio: 'inherit' },
  );
const step = (m) => console.log(`ok  ${m}`);
const shot = (page, name, opts = {}) =>
  page.screenshot({ path: `${SHOTS}/T12-${name}.png`, ...opts });

const P1 = `${WEB}/projects/loja-dashboard-t12`;

async function login(page) {
  await page.goto(`${WEB}/login`);
  await page.getByLabel('E-mail').fill(ADMIN_EMAIL);
  await page.getByLabel('Senha').fill(ADMIN_PASSWORD);
  await page.getByRole('button', { name: 'Entrar' }).click();
  await page.waitForURL(`${WEB}/`);
}

function watchConsole(page, sink) {
  page.on('console', (msg) => {
    // "Failed to load resource" lines come from the 4xx/5xx the negative tests provoke on purpose.
    if (/Failed to load resource/.test(msg.text())) return;
    if (msg.type() === 'error' || /hydrat/i.test(msg.text())) {
      sink.push(`${msg.type()}: ${msg.text()}`);
    }
  });
  page.on('pageerror', (e) => sink.push(`pageerror: ${e.message}`));
}

/** Waits until the overview shows data for N runs (data-runs attribute). */
async function waitRuns(page, n) {
  await page.waitForFunction(
    (runs) => {
      const el = document.querySelector('[data-testid=overview-content]');
      return el?.getAttribute('data-runs') === String(runs) && !el.className.includes('opacity-60');
    },
    n,
    { timeout: 15000 },
  );
}

/** Range start/end/middle cells must have a visible background different from their text color. */
async function assertRangeReadable(page) {
  const info = await page.evaluate(() => {
    const pick = (sel) => {
      const el = document.querySelector(sel);
      if (!el) return null;
      const cs = getComputedStyle(el);
      return { bg: cs.backgroundColor, color: cs.color };
    };
    return {
      start: pick('button[data-range-start=true]'),
      middle: pick('button[data-range-middle=true]'),
      end: pick('button[data-range-end=true]'),
    };
  });
  for (const [k, v] of Object.entries(info)) {
    assert.ok(v, `range ${k} cell rendered`);
    assert.notEqual(v.bg, 'rgba(0, 0, 0, 0)', `range ${k} has a background`);
    assert.notEqual(v.bg, v.color, `range ${k} text differs from its background`);
  }
  // middle must be lighter than start/end (accent vs primary)
  assert.notEqual(info.middle.bg, info.start.bg);
}

async function settle(page) {
  await page.waitForTimeout(400);
  await page.mouse.move(2, 2);
}

sql('t12-cleanup.sql');
sql('t12-seed.sql');
const browser = await chromium.launch({
  executablePath: process.env.CHROME_PATH ?? '/usr/bin/google-chrome',
  headless: true,
  args: ['--no-sandbox'],
});
const consoleProblems = [];

try {
  const ctx = await browser.newContext({
    viewport: { width: 1280, height: 900 },
    reducedMotion: 'reduce',
    colorScheme: 'light',
  });
  const page = await ctx.newPage();
  watchConsole(page, consoleProblems);
  const metricsRequests = [];
  page.on('request', (r) => {
    if (r.url().includes('/metrics')) metricsRequests.push(new URL(r.url()));
  });
  await login(page);

  // --- overview renders
  await page.goto(P1);
  await page.getByRole('heading', { name: 'Loja Dashboard T12', level: 1 }).waitFor();
  await page.getByText('Loja virtual: home, produto e checkout').waitFor();
  assert.equal((await page.getByTestId('items-count').textContent())?.trim(), '3');
  await page.getByText(/Última coleta: \d\d\/\d\d\/\d{4} \d\d:\d\d/).waitFor();
  await page.getByTestId('overview-content').waitFor();
  assert.equal(await page.getByTestId('score-gauge').count(), 4);
  assert.equal(await page.getByTestId('cwv-card').count(), 5);
  const perf = page.getByRole('img', { name: /^Performance \d+ de 100$/ });
  await perf.waitFor();
  const perfLabel = await perf.getAttribute('aria-label');
  const perfValue = Number(/(\d+) de 100/.exec(perfLabel)[1]);
  assert.ok(perfValue >= 50 && perfValue < 90, `performance ${perfValue} is amber band`);
  assert.equal(
    (await page.locator('[data-testid=score-gauge][data-band=average]').count()) >= 1,
    true,
  );
  assert.equal(
    (await page.locator('[data-testid=score-gauge][data-band=good]').count()) >= 1,
    true,
  );
  for (const m of ['lcp', 'inp', 'cls', 'fcp', 'ttfb']) {
    await page.locator(`[data-testid=cwv-card][data-metric=${m}]`).waitFor();
  }
  const lcp = page.locator('[data-testid=cwv-card][data-metric=lcp]');
  assert.match(await lcp.textContent(), /\d,\d s/);
  assert.match(await lcp.textContent(), /Ruim|Precisa Melhorar|Bom/);
  await page.locator('.recharts-surface').nth(1).waitFor();
  assert.ok((await page.locator('.recharts-surface').count()) >= 2, 'both charts rendered');
  assert.ok((await page.locator('.recharts-line-curve').count()) >= 1, 'evolution line drawn');
  assert.ok((await page.locator('.recharts-bar-rectangle').count()) === 3, '3 URL bars');
  const first = metricsRequests.at(-1);
  assert.equal(first.searchParams.get('period'), '30d');
  assert.equal(first.searchParams.get('strategy'), 'all');
  step('overview: header, 4 gauges (bands), 5 CWV cards, evolution + comparison charts');
  await settle(page);
  await shot(page, 'desktop-light', { fullPage: true });

  // hover tooltip on comparison bar
  await page.locator('.recharts-bar-rectangle').first().hover();
  await page.getByText('Coletas', { exact: true }).waitFor();
  await page.mouse.move(2, 2);
  step('comparison tooltip shows LCP/CLS');

  // --- period filter
  await waitRuns(page, 180);
  await page.getByRole('button', { name: '7 dias' }).click();
  await page.waitForURL(/[?&]period=7d/);
  await waitRuns(page, 42);
  assert.equal(
    await page.getByRole('button', { name: '7 dias' }).getAttribute('aria-pressed'),
    'true',
  );
  assert.equal(metricsRequests.at(-1).searchParams.get('period'), '7d');
  step('7 dias -> URL ?period=7d, data refetched (42 runs)');
  await page.getByRole('button', { name: '3 meses' }).click();
  await page.waitForURL(/[?&]period=90d/);
  await waitRuns(page, 270);
  step('3 meses -> ?period=90d (270 runs, weekly buckets)');
  await page.waitForFunction(
    () =>
      [...document.querySelectorAll('.recharts-cartesian-axis-tick-value')].some((e) =>
        /sem \d\d\/\d\d/.test(e.textContent ?? ''),
      ),
    undefined,
    { timeout: 10000 },
  );
  step('weekly granularity x ticks "sem dd/MM"');

  // --- custom range
  await page.getByTestId('custom-range-trigger').click();
  const dayBtn = (iso) => page.locator(`[data-day="${iso}"] button`);
  await page
    .getByRole('button', { name: /anterior|previous|Go to the Previous/i })
    .first()
    .click();
  await dayBtn('2026-11-10').click();
  await dayBtn('2026-11-20').click();
  await page.getByRole('button', { name: 'Aplicar' }).waitFor();
  await assertRangeReadable(page);
  await shot(page, 'custom-range-popover');
  await page.getByRole('button', { name: 'Aplicar' }).click();
  await page.waitForURL(/period=custom/);
  const u = new URL(page.url());
  assert.equal(u.searchParams.get('start'), '2026-11-10');
  assert.equal(u.searchParams.get('end'), '2026-11-20');
  await waitRuns(page, 66);
  assert.equal(
    await page.getByTestId('custom-range-trigger').textContent(),
    '10/11/2026 – 20/11/2026',
  );
  const req = metricsRequests.at(-1);
  assert.equal(req.searchParams.get('startDate'), '2026-11-10');
  assert.equal(req.searchParams.get('endDate'), '2026-11-20');
  step('custom range 10/11-20/11 -> URL start/end, 66 runs, request startDate/endDate');

  // --- strategy
  await page.getByRole('combobox', { name: 'Estratégia' }).click();
  await page.getByRole('option', { name: 'Mobile' }).click();
  await page.waitForURL(/strategy=mobile/);
  await waitRuns(page, 33);
  assert.equal(metricsRequests.at(-1).searchParams.get('strategy'), 'mobile');
  step('strategy Mobile -> ?strategy=mobile, 33 runs');

  // --- item
  await page.getByRole('combobox', { name: 'URL' }).click();
  await page.getByRole('option', { name: 'Produto' }).click();
  await page.waitForURL(/item=t12-i2/);
  await waitRuns(page, 11);
  assert.equal(metricsRequests.at(-1).searchParams.get('itemId'), 't12-i2');
  assert.equal(await page.locator('.recharts-bar-rectangle').count(), 1);
  step('item Produto -> ?item=t12-i2, 11 runs, 1 bar');

  // reload keeps state
  await page.reload();
  await waitRuns(page, 11);
  assert.equal(await page.getByRole('combobox', { name: 'Estratégia' }).textContent(), 'Mobile');
  assert.equal(await page.getByRole('combobox', { name: 'URL' }).textContent(), 'Produto');
  step('reload restores all filters from the URL');

  // --- tabs keep filters in URL
  await page.getByRole('tab', { name: 'Itens' }).click();
  await page.waitForURL(/tab=items/);
  assert.match(page.url(), /item=t12-i2/);
  await page.getByTestId('items-list').waitFor();
  assert.equal(await page.getByTestId('items-list').locator('li').count(), 3);
  await page.getByText('Diário às 08:00').first().waitFor();
  step('Itens tab: ?tab=items, filters kept, 3 items listed');
  await page.getByRole('tab', { name: 'Visão Geral' }).click();
  await waitRuns(page, 11);
  assert.doesNotMatch(page.url(), /tab=/);
  await page.goBack();
  await page.getByTestId('items-list').waitFor();
  step('back to Visão Geral and browser back works');

  // --- URL normalization
  await page.goto(`${P1}?period=abc&strategy=x&tab=zzz&item=nope`);
  await page.waitForFunction(() => window.location.search === '');
  await page.getByTestId('overview-content').waitFor();
  step('garbage params normalized in the URL (item that does not exist dropped)');

  // --- skeleton + error with mocked API
  const metricsGlob = `${API}/api/projects/*/metrics*`;
  await page.route(metricsGlob, async (route) => {
    await new Promise((r) => setTimeout(r, 1500));
    await route.continue().catch(() => {});
  });
  await page.goto(`${P1}?period=7d`);
  await page.getByLabel('Carregando métricas').first().waitFor();
  await shot(page, 'loading');
  await page.getByTestId('overview-content').waitFor();
  await page.unroute(metricsGlob);
  step('loading skeleton shown while metrics load');
  await page.route(metricsGlob, (route) =>
    route.fulfill({
      status: 500,
      contentType: 'application/json',
      body: '{"error":"Falha simulada"}',
    }),
  );
  await page.goto(`${P1}?period=180d`);
  await page.getByRole('alert').getByText('Falha simulada').waitFor();
  await page.unroute(metricsGlob);
  await page.getByRole('button', { name: 'Tentar de novo' }).click();
  await page.getByTestId('overview-content').waitFor();
  step('metrics error state with working retry');

  // --- TBT (lab) fallback when no INP
  await page.goto(`${WEB}/projects/sem-inp-t12`);
  const tbt = page.locator('[data-testid=cwv-card][data-metric=tbt]');
  await tbt.waitFor();
  assert.match(await tbt.textContent(), /TBT \(lab\)/);
  assert.equal(await page.locator('[data-testid=cwv-card][data-metric=inp]').count(), 0);
  step('INP null -> TBT (lab) card');

  // --- no runs in the period
  await page.goto(`${WEB}/projects/sem-coletas-t12`);
  await page
    .getByRole('status')
    .getByText(/Nenhuma coleta/)
    .waitFor();
  assert.equal((await page.getByTestId('score-gauge').first().textContent())?.includes('—'), true);
  step('project with items but no runs: empty hint + dashes');

  // --- empty project
  await page.goto(`${WEB}/projects/vazio-t12`);
  await page.getByTestId('project-empty').waitFor();
  await shot(page, 'empty');
  await page.getByRole('button', { name: 'Cadastrar primeira URL' }).click();
  await page.waitForURL(/tab=items/);
  await page.getByTestId('items-empty').waitFor();
  step('empty project: CTA "Cadastrar primeira URL" switches to ?tab=items');

  // --- 404
  await page.goto(`${WEB}/projects/nao-existe-t12`);
  await page.getByRole('heading', { name: 'Projeto não encontrado' }).waitFor();
  await page.getByRole('link', { name: 'Voltar ao dashboard' }).click();
  await page.waitForURL(`${WEB}/`);
  step('404 -> "Projeto não encontrado" with link to /');

  // --- rename + delete on a throwaway project
  const created = await ctx.request.post(`${API}/api/projects`, {
    data: { name: 'Descartavel T12 tmp' },
  });
  assert.equal(created.status(), 201);
  const tmp = (await created.json()).project;
  await page.goto(`${WEB}/projects/${tmp.slug}`);
  await page.getByRole('heading', { name: 'Descartavel T12 tmp', level: 1 }).waitFor();
  await page.getByRole('button', { name: 'Ações do projeto' }).click();
  await page.getByRole('menuitem', { name: 'Renomear' }).click();
  await page.getByLabel('Nome do projeto').fill('Renomeado T12 tmp');
  await page.getByRole('button', { name: 'Salvar' }).click();
  await page.getByRole('heading', { name: 'Renomeado T12 tmp', level: 1 }).waitFor();
  await page
    .getByRole('link', { name: /Renomeado T12 tmp/ })
    .first()
    .waitFor(); // sidebar
  assert.equal(new URL(page.url()).pathname, `/projects/${tmp.slug}`);
  step('rename: header + sidebar updated, slug unchanged');
  await page.getByRole('button', { name: 'Ações do projeto' }).click();
  await page.getByRole('menuitem', { name: 'Excluir' }).click();
  await page.getByRole('heading', { name: 'Excluir projeto' }).waitFor();
  await shot(page, 'delete-confirm');
  await page.getByRole('button', { name: 'Excluir projeto' }).click();
  await page.waitForURL(`${WEB}/`);
  const gone = await ctx.request.get(`${API}/api/projects/${tmp.slug}`);
  assert.equal(gone.status(), 404);
  assert.equal(await page.getByRole('link', { name: /Renomeado T12 tmp/ }).count(), 0);
  step('delete: confirm dialog, redirect to /, project gone (API 404, sidebar updated)');

  // recreating a project with the same name (same slug) must not show the deleted one's cache
  const again = await ctx.request.post(`${API}/api/projects`, {
    data: { name: 'Descartavel T12 tmp' },
  });
  assert.equal(again.status(), 201);
  assert.equal((await again.json()).project.slug, tmp.slug, 'slug reused');
  await page.goto(`${WEB}/projects/${tmp.slug}`);
  await page.getByTestId('project-empty').waitFor();
  await ctx.request.delete(`${API}/api/projects/${tmp.slug}`);
  step('slug reuse after delete shows the fresh (empty) project');

  // --- mobile
  const mctx = await browser.newContext({
    viewport: { width: 390, height: 844 },
    reducedMotion: 'reduce',
    isMobile: true,
    hasTouch: true,
  });
  const mpage = await mctx.newPage();
  watchConsole(mpage, consoleProblems);
  await login(mpage);
  await mpage.goto(P1);
  await mpage.getByTestId('overview-content').waitFor();
  await mpage.locator('.recharts-surface').nth(1).waitFor();
  const overflow = await mpage.evaluate(
    () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
  );
  assert.ok(overflow <= 0, `no horizontal overflow at 390px (got ${overflow})`);
  const g = await mpage
    .getByTestId('score-gauge')
    .evaluateAll((els) => els.map((e) => e.getBoundingClientRect().top));
  assert.equal(g[0], g[1], 'gauges 2x2: first two share a row');
  assert.ok(g[2] > g[0] && g[2] === g[3], 'gauges 2x2: next two on the second row');
  await settle(mpage);
  await shot(mpage, 'mobile', { fullPage: true });
  step('mobile 390px: no overflow, gauges 2x2');
  await mctx.close();

  // --- dark
  const dctx = await browser.newContext({
    viewport: { width: 1280, height: 900 },
    reducedMotion: 'reduce',
    colorScheme: 'dark',
  });
  const dpage = await dctx.newPage();
  watchConsole(dpage, consoleProblems);
  await login(dpage);
  await dpage.goto(P1);
  await dpage.getByTestId('overview-content').waitFor();
  await dpage.locator('.recharts-surface').nth(1).waitFor();
  await settle(dpage);
  await shot(dpage, 'desktop-dark', { fullPage: true });
  step('dark theme screenshot');
  await dpage.getByTestId('custom-range-trigger').click();
  await dpage
    .getByRole('button', { name: /anterior|previous|Go to the Previous/i })
    .first()
    .click();
  await dpage.locator('[data-day="2026-11-10"] button').click();
  await dpage.locator('[data-day="2026-11-20"] button').click();
  await assertRangeReadable(dpage);
  await shot(dpage, 'custom-range-popover-dark');
  step('dark custom range popover readable');
  await dctx.close();

  assert.deepEqual(consoleProblems, [], `console problems:\n${consoleProblems.join('\n')}`);
  step('no console errors / hydration warnings');
  await ctx.close();
} finally {
  await browser.close();
  sql('t12-cleanup.sql');
}
console.log('T12 smoke passed');
