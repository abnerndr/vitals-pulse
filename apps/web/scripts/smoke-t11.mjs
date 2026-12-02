/* global document, window */
// Browser smoke for T11 (Dashboard Global). Requires the running stack (web + API + local Postgres):
//   WEB_URL (default http://localhost:3000), API_URL (default http://localhost:3333),
//   SMOKE_ADMIN_EMAIL / SMOKE_ADMIN_PASSWORD, PGPASSWORD/psql access to db `vitalspulse`.
// Seeds rows via psql (t11-seed.sql), removes them again in `finally` (t11-cleanup.sql).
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

const stamp = Date.now();
const member = {
  name: 'Membro T11',
  email: `member-t11-${stamp}@example.com`,
  password: 'member-pass-123',
};
const step = (m) => console.log(`ok  ${m}`);
const shot = (page, name, opts = {}) =>
  page.screenshot({ path: `${SHOTS}/T11-${name}.png`, ...opts });

async function login(page, email, password) {
  await page.goto(`${WEB}/login`);
  await page.getByLabel('E-mail').fill(email);
  await page.getByLabel('Senha').fill(password);
  await page.getByRole('button', { name: 'Entrar' }).click();
  await page.waitForURL(`${WEB}/`);
}

const dashboardBody = (over = {}) => ({
  projectsCount: 0,
  itemsCount: 0,
  activeItemsCount: 0,
  runs: { total: 0, success: 0, error: 0 },
  psiUsage: { today: 0, month: 0, dailyLimit: 25000 },
  mcpCalls: { today: 0, month: 0 },
  series: [],
  projects: [],
  activeUsers: 1,
  ...over,
});

sql('t11-cleanup.sql');
sql('t11-seed.sql');
const browser = await chromium.launch({
  executablePath: process.env.CHROME_PATH ?? '/usr/bin/google-chrome',
  headless: true,
  args: ['--no-sandbox'],
});
let memberId;
let adminCtx;

try {
  adminCtx = await browser.newContext({
    viewport: { width: 1280, height: 800 },
    reducedMotion: 'reduce', // deterministic chart screenshots
  });
  const page = await adminCtx.newPage();
  let ignoreConsole = false;
  const consoleProblems = [];
  page.on('console', (msg) => {
    if (ignoreConsole) return;
    if (msg.type() === 'error' || /hydrat/i.test(msg.text())) {
      consoleProblems.push(`${msg.type()}: ${msg.text()}`);
    }
  });
  page.on('pageerror', (e) => consoleProblems.push(`pageerror: ${e.message}`));

  await login(page, ADMIN_EMAIL, ADMIN_PASSWORD);
  const kpis = page.getByTestId('kpi-card');
  await kpis.first().waitFor();
  assert.equal(await kpis.count(), 5, 'ADMIN sees 5 KPI cards');
  await page.getByRole('heading', { name: 'Dashboard', level: 1 }).waitFor();
  await page.getByTestId('kpi-card').filter({ hasText: 'Usuários ativos' }).waitFor();
  await page
    .getByTestId('kpi-card')
    .filter({ hasText: 'Uso Google PSI hoje' })
    .getByText('25.000')
    .waitFor();
  await page.getByRole('progressbar').waitFor();
  step('ADMIN: 5 KPI cards incl. Usuários ativos and PSI / 25.000 with progress bar');

  const grid = page.getByTestId('projects-grid');
  await grid.getByRole('link', { name: /Loja Verde T11/ }).waitFor();
  assert.equal((await grid.locator('[data-band=good]').count()) >= 1, true);
  assert.equal((await grid.locator('[data-band=average]').count()) >= 1, true);
  assert.equal((await grid.locator('[data-band=poor]').count()) >= 1, true);
  const none = grid.getByRole('link', { name: /Sem Coletas T11/ }).locator('[data-band=none]');
  assert.equal((await none.textContent())?.trim(), '—');
  step('projects grid shows good/average/poor badges and "—" without score');

  await page.locator('.recharts-surface').nth(1).waitFor();
  assert.ok((await page.locator('.recharts-surface').count()) >= 2, 'both charts rendered');
  await page
    .locator('.recharts-area')
    .first()
    .hover()
    .catch(() => {});
  await page.waitForTimeout(1800);
  await page.mouse.move(520, 450);
  await page.waitForTimeout(300);
  await page.evaluate(() => window.scrollTo(0, 0));
  await page.waitForTimeout(300);
  await shot(page, 'desktop-light', { fullPage: true });
  step('charts rendered; screenshot desktop light');

  await grid.getByRole('link', { name: /Loja Verde T11/ }).click();
  await page.waitForURL(`${WEB}/projects/loja-verde-t11`);
  await page.goBack();
  await page.waitForURL(`${WEB}/`);
  step('project card links to /projects/<slug>');

  await page.getByRole('button', { name: '7 dias' }).click();
  await page.waitForURL('**/?days=7');
  assert.equal(
    await page.getByRole('button', { name: '7 dias' }).getAttribute('aria-pressed'),
    'true',
  );
  await page.reload();
  await page.getByRole('button', { name: '7 dias' }).waitFor();
  assert.equal(
    await page.getByRole('button', { name: '7 dias' }).getAttribute('aria-pressed'),
    'true',
  );
  await page.getByRole('button', { name: '90 dias' }).click();
  await page.waitForURL('**/?days=90');
  await page.getByText('últimos 90 dias').first().waitFor();
  step('period selector stored in ?days= and survives reload');
  await page.getByRole('button', { name: '30 dias' }).click();
  await page.waitForURL('**/?days=30');

  await page.goto(`${WEB}/?days=abc`);
  await page.waitForURL('**/?days=30');
  step('garbage ?days= is normalized in the URL');
  await page.getByRole('button', { name: 'Criar Projeto' }).first().click();
  await page.getByLabel('Nome do projeto').waitFor();
  await page.keyboard.press('Escape');
  await page.getByRole('link', { name: /Gerar token MCP/ }).waitFor();
  await page.getByRole('link', { name: /Ver uso & cotas/ }).waitFor();
  step('header CTA opens create dialog; quick actions (token, usage) present for ADMIN');

  await page.getByRole('button', { name: 'Alternar tema' }).click();
  await page
    .waitForFunction(() => document.documentElement.classList.contains('dark'))
    .catch(async () => {
      await page.getByRole('button', { name: 'Alternar tema' }).click();
    });
  assert.ok(await page.evaluate(() => document.documentElement.classList.contains('dark')));
  await page.waitForTimeout(1800);
  await page.mouse.move(520, 450);
  await page.evaluate(() => window.scrollTo(0, 0));
  await page.waitForTimeout(300);
  await shot(page, 'desktop-dark', { fullPage: true });
  step('screenshot desktop dark');

  await page.getByRole('button', { name: 'Alternar tema' }).click();
  await page.setViewportSize({ width: 390, height: 844 });
  await page.waitForTimeout(600);
  const overflow = await page.evaluate(
    () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
  );
  assert.ok(overflow <= 0, `no horizontal overflow at 390px (got ${overflow})`);
  await shot(page, 'mobile', { fullPage: true });
  step('mobile 390px: no horizontal overflow; screenshot');
  await page.setViewportSize({ width: 1280, height: 800 });

  // loading skeleton: delay the API response
  await page.route('**/api/dashboard/global*', async (route) => {
    await new Promise((r) => setTimeout(r, 4000));
    await route.continue();
  });
  await page.goto(`${WEB}/?days=14`);
  await page.getByTestId('dashboard-skeleton').waitFor();
  await page.waitForTimeout(400);
  await shot(page, 'loading', { fullPage: true });
  await page.getByTestId('kpi-card').first().waitFor({ timeout: 10000 });
  await page.unroute('**/api/dashboard/global*');
  step('loading skeleton shown while the request is pending');

  // empty state (API response mocked)
  await page.route('**/api/dashboard/global*', (route) => route.fulfill({ json: dashboardBody() }));
  await page.goto(`${WEB}/`);
  await page.getByTestId('empty-state').waitFor();
  await page.getByText('Crie seu primeiro projeto').waitFor();
  await page
    .getByTestId('empty-state')
    .getByRole('button', { name: 'Criar primeiro projeto' })
    .click();
  await page.getByLabel('Nome do projeto').waitFor();
  await page.keyboard.press('Escape');
  await page.waitForTimeout(400);
  await shot(page, 'empty', { fullPage: true });
  step('empty state guides to create the first project (CTA opens dialog)');
  await page.unroute('**/api/dashboard/global*');

  // console must be clean up to here; error state intentionally produces a failed request
  assert.deepEqual(consoleProblems, [], `console problems:\n${consoleProblems.join('\n')}`);
  step('browser console: no errors / hydration warnings');
  ignoreConsole = true;

  let fail = true;
  await page.route('**/api/dashboard/global*', (route) =>
    fail ? route.fulfill({ status: 500, json: { error: 'boom' } }) : route.continue(),
  );
  await page.goto(`${WEB}/`);
  await page
    .getByRole('alert')
    .getByText('Não foi possível carregar o dashboard')
    .waitFor({ timeout: 20000 });
  await shot(page, 'error');
  fail = false;
  await page.getByRole('button', { name: 'Tentar de novo' }).click();
  await page.getByTestId('kpi-card').first().waitFor();
  step('error state with retry recovers');
  await page.unroute('**/api/dashboard/global*');

  // MEMBER
  const res = await adminCtx.request.post(`${API}/api/users`, {
    data: { ...member, role: 'MEMBER' },
    headers: { Origin: WEB },
  });
  assert.equal(res.status(), 201, `create member: ${res.status()}`);
  memberId = (await res.json()).user.id;
  const memberCtx = await browser.newContext({ viewport: { width: 1280, height: 800 } });
  const mp = await memberCtx.newPage();
  await login(mp, member.email, member.password);
  await mp.getByTestId('kpi-card').first().waitFor();
  assert.equal(await mp.getByTestId('kpi-card').count(), 4, 'MEMBER sees 4 KPI cards');
  assert.equal(await mp.getByTestId('kpi-card').filter({ hasText: 'Usuários ativos' }).count(), 0);
  assert.equal(await mp.getByRole('link', { name: /Ver uso & cotas/ }).count(), 0);
  await mp.getByRole('link', { name: /Gerar token MCP/ }).waitFor();
  await shot(mp, 'member', { fullPage: true });
  step('MEMBER: Usuários ativos KPI and "Ver uso & cotas" hidden');
  await memberCtx.close();

  console.log('SMOKE T11 PASSED');
} catch (e) {
  console.error('SMOKE T11 FAILED', e);
  process.exitCode = 1;
} finally {
  try {
    if (memberId && adminCtx) {
      await adminCtx.request.patch(`${API}/api/users/${memberId}`, {
        data: { isActive: false },
        headers: { Origin: WEB },
      });
    }
  } catch {
    /* best effort */
  }
  await browser.close();
  sql('t11-cleanup.sql');
  step('cleanup: seeded rows removed, member deactivated');
}
