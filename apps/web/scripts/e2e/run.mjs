/* global document, window, getComputedStyle */
// `pnpm e2e`: end-to-end validation of the VitalsPulse critical flows (spec §9 "Checklist Geral").
// Builds shared/api/web, creates a fresh DB (vitalspulse_e2e), starts a PSI mock + API + web (production
// builds), drives Chrome with Playwright and a real MCP client, prints a checklist and tears down.
// Env: CHROME_PATH, E2E_SKIP_BUILD=1, E2E_KEEP=1 (leave the stack up for manual smokes), SHOTS_DIR, E2E_API_PORT/E2E_WEB_PORT/E2E_PSI_PORT.
import { chromium } from 'playwright-core';
import { Client, StreamableHTTPClientTransport } from '@modelcontextprotocol/client';
import assert from 'node:assert/strict';
import { existsSync, mkdirSync, readFileSync, readdirSync, statSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { join, resolve, dirname } from 'node:path';
import {
  ROOT,
  apiLog,
  build,
  buildLog,
  cfg,
  prepareDatabase,
  preflightPorts,
  startStack,
  stopStack,
  webLog,
  withDb,
} from './stack.mjs';

const WEB = cfg.webUrl;
const API = cfg.apiUrl;
const SHOTS = process.env.SHOTS_DIR ?? join(ROOT, '.superpowers/sdd/action-plan/shots');
mkdirSync(SHOTS, { recursive: true });

const results = []; // { section, name, status: 'pass'|'fail'|'skip', detail }
const consoleProblems = [];
const http5xx = [];
const stamp = Date.now();
const MEMBER = {
  name: 'Membro E2E',
  email: `member-${stamp}@example.com`,
  password: 'Member-E2E-pass-1',
};
const PROJECT = `Loja E2E ${stamp}`;
const OTHER_PROJECT = `Outro E2E ${stamp}`;
const ITEM_URL = 'https://93.184.216.34/e2e';
const state = {};

async function check(section, name, fn) {
  const t0 = Date.now();
  try {
    const detail = await fn();
    results.push({ section, name, status: 'pass', detail });
    console.log(`  ✓ ${name} (${Date.now() - t0}ms)`);
  } catch (e) {
    results.push({ section, name, status: 'fail', detail: e.message.split('\n')[0] });
    console.log(
      `  ✗ ${name}\n      ${String(e.stack ?? e)
        .split('\n')
        .slice(0, 6)
        .join('\n      ')}`,
    );
  }
}
const skip = (section, name, detail) => {
  results.push({ section, name, status: 'skip', detail });
  console.log(`  ○ ${name} (${detail})`);
};

/** Node-side API call that records every >=500 answer. */
async function api(method, path, { body, cookie, headers = {} } = {}) {
  const hdrs = {
    ...(body ? { 'Content-Type': 'application/json' } : {}),
    ...(cookie ? { Cookie: cookie } : {}),
    Origin: WEB,
    ...headers,
  };
  for (const k of Object.keys(hdrs)) if (hdrs[k] === undefined) delete hdrs[k];
  const res = await fetch(`${API}${path}`, {
    method,
    headers: hdrs,
    body: body ? JSON.stringify(body) : undefined,
  });
  if (res.status >= 500) http5xx.push(`${method} ${path} -> ${res.status}`);
  const text = await res.text();
  let json = null;
  try {
    json = JSON.parse(text);
  } catch {
    /* not JSON */
  }
  return { status: res.status, json, text, headers: res.headers };
}
const cookieOf = async (ctx) => (await ctx.cookies()).map((c) => `${c.name}=${c.value}`).join('; ');

const EXPECTED_4XX = /\/api\/(auth\/(login|me)|users|usage|tokens)(\?|$|\/)/;

function track(ctx, label) {
  ctx.on('page', (page) => {
    page.on('console', (msg) => {
      // Only the 4xx the suite provokes on purpose (bad login, MEMBER denied) surface as
      // "Failed to load resource" and are ignored; any other resource failure is reported with its URL.
      if (/Failed to load resource/.test(msg.text())) {
        const url = msg.location().url ?? '';
        if (EXPECTED_4XX.test(url)) return;
        consoleProblems.push(`[${label}] unexpected resource failure: ${msg.text()} (${url})`);
        return;
      }
      if (msg.type() === 'error' || /hydrat/i.test(msg.text())) {
        consoleProblems.push(`[${label}] ${msg.type()}: ${msg.text()}`);
      }
    });
    page.on('pageerror', (e) => consoleProblems.push(`[${label}] pageerror: ${e.message}`));
  });
  ctx.on('response', (r) => {
    if (r.status() >= 500)
      http5xx.push(`[${label}] ${r.request().method()} ${r.url()} -> ${r.status()}`);
  });
}

async function login(page, email, password) {
  await page.goto(`${WEB}/login`);
  await page.getByLabel('E-mail').fill(email);
  await page.getByLabel('Senha').fill(password);
  await page.getByRole('button', { name: 'Entrar' }).click();
  await page.waitForURL(`${WEB}/`);
}
const sidebar = (page) => page.locator('[data-slot=sidebar]').first();

const overflow = (page) =>
  page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);

// ---------------------------------------------------------------------------------------------
console.log('VitalsPulse E2E');
let browser;
let exitCode = 0;
// Ctrl+C / kill / crash: tear the stack down (and drop the e2e DB) before exiting.
let shuttingDown = false;
async function shutdown(reason, code) {
  if (shuttingDown) return;
  shuttingDown = true;
  console.error(`\n${reason}: stopping the stack`);
  await stopStack({ dropDb: true }); // the browser dies with this process
  process.exit(code);
}
process.on('SIGINT', () => void shutdown('SIGINT', 130));
process.on('SIGTERM', () => void shutdown('SIGTERM', 143));
process.on('uncaughtException', (e) => {
  console.error(e);
  void shutdown('uncaughtException', 1);
});
try {
  console.log('> preparing database, building, starting stack');
  await preflightPorts(); // fail fast, before any database or build work
  await prepareDatabase();
  build({ skip: process.env.E2E_SKIP_BUILD === '1' });
  await startStack();
  console.log(`  stack up: web ${WEB}  api ${API}  psi-mock :${cfg.psiPort}  db ${cfg.dbName}`);

  browser = await chromium.launch({
    executablePath: process.env.CHROME_PATH ?? '/usr/bin/google-chrome',
    headless: true,
    args: ['--no-sandbox'],
  });
  const newCtx = (label, opts = {}) => {
    const c = browser.newContext({
      viewport: { width: 1280, height: 900 },
      reducedMotion: 'reduce',
      colorScheme: 'light',
      permissions: ['clipboard-read', 'clipboard-write'],
      ...opts,
    });
    return c.then((ctx) => (track(ctx, label), ctx));
  };

  const adminCtx = await newCtx('admin');
  const admin = await adminCtx.newPage();
  const memberCtx = await newCtx('member');
  const member = await memberCtx.newPage();

  // ================================= 2. Auth & Seed =================================
  console.log('> Auth & Seed');
  const S2 = 'Auth & Seed';
  await check(
    S2,
    'unauthenticated / redirects to /login; wrong password shows inline error',
    async () => {
      await admin.goto(`${WEB}/`);
      await admin.waitForURL('**/login');
      await admin.getByLabel('E-mail').fill(cfg.admin.email);
      await admin.getByLabel('Senha').fill('wrong-password');
      await admin.getByRole('button', { name: 'Entrar' }).click();
      await admin.getByText('Credenciais inválidas').waitFor();
    },
  );
  await check(S2, 'seed admin logs in and sees the admin menu', async () => {
    await admin.getByLabel('Senha').fill(cfg.admin.password);
    await admin.getByRole('button', { name: 'Entrar' }).click();
    await admin.waitForURL(`${WEB}/`);
    const nav = sidebar(admin);
    for (const n of ['Tokens MCP', 'Usuários', 'Uso & Cotas']) {
      await nav.getByRole('link', { name: n }).waitFor();
    }
    await admin.locator('[data-slot=badge]', { hasText: 'Admin' }).first().waitFor();
  });
  await check(S2, 'ADMIN creates a MEMBER user in /users and the new user logs in', async () => {
    await admin.goto(`${WEB}/users`);
    await admin.getByTestId('users-table').waitFor();
    await admin.getByTestId('new-user').click();
    const dlg = admin.getByTestId('new-user-dialog');
    await dlg.getByLabel('Nome').fill(MEMBER.name);
    await dlg.getByLabel('E-mail').fill(MEMBER.email);
    await dlg.getByLabel('Senha inicial').fill(MEMBER.password);
    await dlg.getByRole('button', { name: 'Criar usuário' }).click();
    await dlg.waitFor({ state: 'hidden' });
    const row = admin.getByTestId('user-row').filter({ hasText: MEMBER.email });
    await row.waitFor();
    assert.equal(await row.getByTestId('role-badge').textContent(), 'Membro');
    await login(member, MEMBER.email, MEMBER.password);
  });

  // ================================= RBAC =================================
  console.log('> RBAC (MEMBER)');
  const S8 = 'Segurança';
  await check(
    S8,
    'RBAC: MEMBER has no admin menu, /users and /usage are restricted, API answers 403',
    async () => {
      const nav = sidebar(member);
      await nav.getByRole('link', { name: 'Tokens MCP' }).waitFor();
      assert.equal(await nav.getByRole('link', { name: 'Usuários' }).count(), 0);
      assert.equal(await nav.getByRole('link', { name: 'Uso & Cotas' }).count(), 0);
      for (const p of ['/users', '/usage']) {
        await member.goto(`${WEB}${p}`);
        await member.getByText('Acesso restrito').waitFor();
      }
      const cookie = await cookieOf(memberCtx);
      for (const [m, p, body] of [
        ['GET', '/api/users'],
        ['GET', '/api/usage'],
        ['POST', '/api/users', { ...MEMBER, email: `x-${MEMBER.email}`, role: 'MEMBER' }],
        ['POST', '/api/tokens', { projectId: 'x', name: 'x' }],
      ]) {
        const r = await api(m, p, { cookie, body });
        assert.equal(r.status, 403, `${m} ${p} -> ${r.status}`);
      }
      assert.equal((await api('GET', '/api/users')).status, 401, 'no cookie -> 401');
    },
  );

  // ================================= 3. Projects =================================
  console.log('> Projetos');
  const S3 = 'Navegação e Projetos';
  await check(
    S3,
    'create project: redirects to its dashboard and the sidebar updates immediately',
    async () => {
      await admin.goto(`${WEB}/`);
      await admin.getByTitle('Criar projeto').click();
      await admin.getByLabel('Nome do projeto').fill(PROJECT);
      await admin.getByLabel(/Descrição/).fill('Projeto criado pelo e2e');
      await admin.getByRole('button', { name: 'Criar projeto' }).last().click();
      await admin.waitForURL(/\/projects\/loja-e2e-/);
      state.slug = new URL(admin.url()).pathname.split('/')[2];
      await admin.getByRole('heading', { name: PROJECT }).waitFor();
      const link = admin.getByTestId('sidebar-projects').getByRole('link', { name: PROJECT });
      await link.waitFor();
      assert.equal(await link.getAttribute('data-active'), 'true');
      await admin.getByText('Nenhuma URL monitorada ainda').waitFor();
    },
  );
  await check(S3, 'MEMBER sees the project in the sidebar too', async () => {
    await member.goto(`${WEB}/`);
    await member.getByTestId('sidebar-projects').getByRole('link', { name: PROJECT }).waitFor();
  });

  // ================================= 4. Items + cron + PSI =================================
  console.log('> Itens, cron e coleta (PSI mock)');
  const S4 = 'Dashboard & Aba Itens';
  await check(
    S4,
    'cron builder: Semanal Seg/Qua/Sex 08:30 -> 30 8 * * 1,3,5; item created',
    async () => {
      await admin.goto(`${WEB}/projects/${state.slug}`);
      await admin.getByRole('button', { name: 'Cadastrar primeira URL' }).click();
      const form = admin.getByTestId('item-form-sheet');
      await form.getByLabel('Nome').fill('Home E2E');
      await form.getByLabel('URL pública').fill(ITEM_URL);
      await form.getByRole('button', { name: 'Terça-feira' }).click();
      await form.getByRole('button', { name: 'Quinta-feira' }).click();
      await form.getByLabel('Horário 1').fill('08:30');
      const preview = form.getByTestId('cron-preview');
      await preview
        .getByTestId('cron-summary')
        .filter({ hasText: /Seg, Qua, Sex às 08:30/ })
        .waitFor();
      assert.equal(
        (await preview.getByTestId('cron-expression').textContent())?.trim(),
        '30 8 * * 1,3,5',
      );
      await form.getByRole('button', { name: 'Cadastrar URL' }).click();
      await form.waitFor({ state: 'hidden' });
      const row = admin.getByTestId('items-table').getByTestId('item-row');
      await row.waitFor();
      assert.equal((await row.getByTestId('item-cron').textContent())?.trim(), '30 8 * * 1,3,5');
    },
  );
  await check(S4, 'scheduler registered the cron job (nextRunAt set by the API)', async () => {
    const cookie = await cookieOf(adminCtx);
    const r = await api('GET', `/api/projects/${state.slug}/items`, { cookie });
    assert.equal(r.status, 200);
    const item = r.json.items[0];
    state.itemId = item.id;
    assert.equal(item.cronExpression, '30 8 * * 1,3,5');
    assert.ok(item.nextRunAt, 'nextRunAt is set');
    const next = new Date(item.nextRunAt);
    assert.ok(next > new Date(), 'nextRunAt is in the future');
    return `nextRunAt ${item.nextRunAt}`;
  });
  await check(
    S4,
    'Rodar Agora (PSI mock): QUEUED/RUNNING -> SUCCESS with Mobile/Desktop scores',
    async () => {
      const row = admin.getByTestId('items-table').getByTestId('item-row');
      await row.getByTestId('run-now').click();
      await row
        .getByTestId('item-status')
        .and(admin.locator('[data-status=QUEUED], [data-status=RUNNING]'))
        .waitFor();
      await admin
        .getByTestId('items-table')
        .locator('[data-testid=item-status][data-status=SUCCESS]')
        .waitFor({ timeout: 45000 });
      const mobile = await row
        .getByTestId('score-mobile')
        .getByRole('img')
        .getAttribute('aria-label');
      const desktop = await row
        .getByTestId('score-desktop')
        .getByRole('img')
        .getAttribute('aria-label');
      assert.match(mobile, /^Performance \d+$/);
      assert.match(desktop, /^Performance \d+$/);
      return `${mobile}, ${desktop}`;
    },
  );
  await check(S4, 'Visão Geral reflects the new run (gauges, CWV cards, charts)', async () => {
    await admin.getByRole('tab', { name: 'Visão Geral' }).click();
    const content = admin.getByTestId('overview-content');
    await content.waitFor();
    assert.notEqual(await content.getAttribute('data-runs'), '0');
    assert.equal(await admin.getByTestId('score-gauge').count(), 4);
    // lab (5) + field (5) cards
    assert.ok((await admin.getByTestId('cwv-card').count()) >= 10);
    // the displayed Performance gauge must equal the API average for the page's default filters
    // (Mobile by default: scores are never averaged across strategies)
    const metrics = await api(
      'GET',
      `/api/projects/${state.slug}/metrics?period=30d&strategy=mobile`,
      {
        cookie: await cookieOf(adminCtx),
      },
    );
    assert.equal(metrics.status, 200);
    const expected = Math.round(metrics.json.current.performance);
    assert.ok(Number.isFinite(expected), 'API has a performance average');
    const gauge = admin
      .getByTestId('score-gauge')
      .filter({ hasText: 'Performance' })
      .first()
      .getByRole('img');
    assert.equal(await gauge.getAttribute('aria-label'), `Performance ${expected} de 100`);
    return `gauge Performance ${expected}`;
  });

  await check(
    S4,
    'filters: 7d / 30d / 90d / custom range + strategy (UI, URL and API agree)',
    async () => {
      const cookie = await cookieOf(adminCtx);
      const count = async (q) =>
        (await api('GET', `/api/projects/${state.slug}/metrics?${q}`, { cookie })).json.runsCount;
      // Counts are per strategy (Mobile by default): the backdated DESKTOP run only shows on Desktop.
      const base7 = await count('period=7d');
      const baseDesktop = await count('period=90d&strategy=desktop');
      assert.ok(base7 >= 1, `fresh run produced ${base7} mobile runs`);
      // backdated SUCCESS runs: -3d MOBILE, -20d DESKTOP, -60d MOBILE
      await withDb((db) =>
        db.query(
          `INSERT INTO pagespeed_runs (id, "itemId", "projectId", strategy, "triggerType", status,
           "performanceScore","accessibilityScore","bestPracticesScore","seoScore","lcpMs","cls","fcpMs","executedAt")
         SELECT 'e2e-r-' || d, $1, (SELECT "projectId" FROM monitored_items WHERE id = $1),
           s::"RunStrategy", 'CRON', 'SUCCESS', 80, 90, 90, 90, 2000, 0.05, 1200, now() - (d || ' days')::interval
         FROM (VALUES (3,'MOBILE'),(20,'DESKTOP'),(60,'MOBILE')) v(d, s)`,
          [state.itemId],
        ),
      );
      const expected = { '7d': base7 + 1, '30d': base7 + 1, '90d': base7 + 2 };
      const P = `${WEB}/projects/${state.slug}`;
      await admin.goto(`${P}?period=30d`);
      const waitRuns = (n) =>
        admin.waitForFunction(
          (n) =>
            document.querySelector('[data-testid=overview-content]')?.getAttribute('data-runs') ===
            String(n),
          n,
          { timeout: 15000 },
        );
      await waitRuns(expected['30d']);
      assert.equal(await count('period=30d'), expected['30d']);
      await admin.getByRole('button', { name: '7 dias' }).click();
      await admin.waitForURL(/[?&]period=7d/);
      await waitRuns(expected['7d']);
      assert.equal(
        await admin.getByRole('button', { name: '7 dias' }).getAttribute('aria-pressed'),
        'true',
      );
      await admin.getByRole('button', { name: '3 meses' }).click();
      await admin.waitForURL(/[?&]period=90d/);
      await waitRuns(expected['90d']);
      // strategy
      await admin.getByRole('combobox', { name: 'Estratégia' }).click();
      await admin.getByRole('option', { name: 'Desktop' }).click();
      await admin.waitForURL(/strategy=desktop/);
      await waitRuns(baseDesktop + 1);
      assert.equal(await count('period=90d&strategy=desktop'), baseDesktop + 1);
      // custom range around the -20d (Desktop) run only
      const day = (n) => new Date(Date.now() - n * 864e5).toISOString().slice(0, 10);
      await admin.goto(`${P}?period=custom&start=${day(21)}&end=${day(19)}&strategy=desktop`);
      await waitRuns(1);
      await admin.getByTestId('custom-range-trigger').click();
      await admin.getByRole('button', { name: 'Aplicar' }).waitFor();
      await admin.keyboard.press('Escape');
      assert.equal(
        await count(`period=custom&startDate=${day(21)}&endDate=${day(19)}&strategy=desktop`),
        1,
      );
      // reload keeps filters from the URL
      await admin.goto(`${P}?period=90d&strategy=desktop`);
      await waitRuns(baseDesktop + 1);
      assert.equal(
        await admin.getByRole('combobox', { name: 'Estratégia' }).textContent(),
        'Desktop',
      );
      return `7d=${expected['7d']} 30d=${expected['30d']} 90d=${expected['90d']} desktop90d=${baseDesktop + 1} custom=1`;
    },
  );

  // ================================= 7. MCP =================================
  console.log('> MCP + Secret Token');
  const S7 = 'MCP Remoto + Secret Token';
  const otherRes = await api('POST', '/api/projects', {
    cookie: await cookieOf(adminCtx),
    body: { name: OTHER_PROJECT },
  });
  assert.equal(otherRes.status, 201, 'second project created');
  await check(
    S7,
    'ADMIN generates a Secret Token: shown once, never in DOM after closing, list shows prefix only',
    async () => {
      await admin.goto(`${WEB}/tokens`);
      await admin
        .getByTestId('tokens-empty')
        .or(admin.getByTestId('tokens-table'))
        .first()
        .waitFor();
      await admin.getByTestId('new-token').click();
      const dlg = admin.getByTestId('create-token-dialog');
      await dlg.getByLabel('Projeto', { exact: true }).click();
      await admin.getByRole('option', { name: PROJECT }).click();
      await dlg.getByLabel('Nome do token').fill('Cursor E2E');
      await dlg.getByTestId('submit-token').click();
      const secretDlg = admin.getByTestId('secret-dialog');
      await secretDlg.waitFor();
      state.secret = (await secretDlg.getByTestId('secret-token').textContent())?.trim() ?? '';
      assert.match(state.secret, /^vps_live_[A-Za-z0-9_-]{20,}$/);
      await secretDlg.getByText('Este token não será exibido novamente.').waitFor();
      await secretDlg.getByTestId('copy-token').click();
      assert.equal(await admin.evaluate(() => navigator.clipboard.readText()), state.secret);
      await secretDlg.getByTestId('close-secret').click();
      await secretDlg.waitFor({ state: 'hidden' });
      const row = admin.getByTestId('token-row').filter({ hasText: 'Cursor E2E' });
      await row.waitFor();
      assert.ok(!(await admin.content()).includes(state.secret), 'secret not in DOM');
      await admin.reload();
      await admin.getByTestId('token-row').first().waitFor();
      assert.ok(!(await admin.content()).includes(state.secret), 'secret not in DOM after reload');
      const list = await api('GET', '/api/tokens', { cookie: await cookieOf(adminCtx) });
      assert.ok(!list.text.includes(state.secret));
      state.tokenId = list.json.tokens[0].id;
    },
  );
  await check(
    S8,
    'token is stored only as a SHA-256 hash (no plaintext in the database)',
    async () => {
      await withDb(async (db) => {
        const { rows } = await db.query('SELECT "tokenHash", "tokenPrefix" FROM secret_tokens');
        assert.equal(rows.length, 1);
        assert.match(rows[0].tokenHash, /^[0-9a-f]{64}$/);
        assert.notEqual(rows[0].tokenHash, state.secret);
        assert.ok(
          state.secret.startsWith(rows[0].tokenPrefix) &&
            rows[0].tokenPrefix.length < state.secret.length - 10,
        );
        const dump = await db.query(
          `SELECT count(*)::int AS n FROM secret_tokens WHERE to_jsonb(secret_tokens)::text LIKE $1`,
          [`%${state.secret}%`],
        );
        assert.equal(dump.rows[0].n, 0);
      });
    },
  );
  await check(
    S7,
    'real MCP client over Streamable HTTP: initialize, 4 tools, get_project_summary by name, other project -> isError',
    async () => {
      const client = new Client({ name: 'vitalspulse-e2e', version: '0.0.0' });
      await client.connect(
        new StreamableHTTPClientTransport(new URL(`${API}/mcp`), {
          requestInit: { headers: { Authorization: `Bearer ${state.secret}` } },
        }),
      );
      try {
        const { tools } = await client.listTools();
        assert.equal(tools.length, 4, tools.map((t) => t.name).join(','));
        assert.ok(tools.some((t) => t.name === 'get_project_summary'));
        const ok = await client.callTool({
          name: 'get_project_summary',
          arguments: { projectName: PROJECT },
        });
        assert.ok(!ok.isError, JSON.stringify(ok.content));
        // real data: must match what the web API reports for the same project, period and strategy
        const summary = ok.structuredContent;
        assert.equal(summary.project.name, PROJECT);
        assert.equal(summary.period, '30d');
        assert.equal(summary.strategy, 'all');
        // "all" = Mobile and Desktop reported separately, each matching the web for that strategy
        for (const strategy of ['mobile', 'desktop']) {
          const web = await api(
            'GET',
            `/api/projects/${state.slug}/metrics?period=30d&strategy=${strategy}`,
            { cookie: await cookieOf(adminCtx) },
          );
          assert.equal(web.status, 200);
          const mine = summary.byStrategy[strategy];
          assert.equal(typeof mine.lab.current.performance, 'number');
          assert.ok(mine.runsCount >= 1, `${strategy} runsCount ${mine.runsCount}`);
          assert.equal(mine.runsCount, web.json.runsCount);
          assert.equal(mine.lab.current.performance, web.json.current.performance);
        }
        assert.deepEqual(summary.items, { total: 1, active: 1 });
        const denied = await client.callTool({
          name: 'get_project_summary',
          arguments: { projectName: OTHER_PROJECT },
        });
        assert.equal(denied.isError, true, 'another project name is refused');
        const listed = await client.callTool({ name: 'list_project_items', arguments: {} });
        assert.ok(!listed.isError, JSON.stringify(listed.content));
        const [item] = listed.structuredContent.items;
        assert.equal(listed.structuredContent.items.length, 1);
        assert.equal(item.label, 'Home E2E');
        assert.equal(item.url, ITEM_URL);
        assert.equal(item.cronExpression, '30 8 * * 1,3,5');
        assert.equal(item.lastStatus, 'SUCCESS');
      } finally {
        await client.close().catch(() => {});
      }
    },
  );
  await check(S8, 'MCP: Origin not allowed -> 403; missing/invalid Bearer -> 401', async () => {
    const init = {
      jsonrpc: '2.0',
      id: 1,
      method: 'tools/list',
      params: {},
    };
    const h = { 'Content-Type': 'application/json', Accept: 'application/json, text/event-stream' };
    const evil = await api('POST', '/mcp', {
      body: init,
      headers: {
        ...h,
        Authorization: `Bearer ${state.secret}`,
        Origin: 'https://evil.example.com',
      },
    });
    assert.equal(evil.status, 403);
    const none = await api('POST', '/mcp', { body: init, headers: { ...h, Origin: undefined } });
    assert.equal(none.status, 401);
    const bad = await api('POST', '/mcp', {
      body: init,
      headers: { ...h, Authorization: 'Bearer vps_live_nope', Origin: undefined },
    });
    assert.equal(bad.status, 401);
  });
  await check(S7, 'revoke the token (UI) -> /mcp returns 401', async () => {
    await admin.goto(`${WEB}/tokens`);
    const row = admin.getByTestId('token-row').filter({ hasText: 'Cursor E2E' });
    await row.getByTestId('revoke-token').click();
    await admin.getByTestId('confirm-revoke').click();
    await row.locator('[data-testid=token-status][data-status=revoked]').waitFor();
    const r = await api('POST', '/mcp', {
      body: { jsonrpc: '2.0', id: 4, method: 'tools/list', params: {} },
      headers: {
        'Content-Type': 'application/json',
        Accept: 'application/json, text/event-stream',
        Authorization: `Bearer ${state.secret}`,
        Origin: undefined,
      },
    });
    assert.equal(r.status, 401);
  });
  await check(S4, '/usage shows PSI and MCP counts (UI + API)', async () => {
    const r = await api('GET', '/api/usage', { cookie: await cookieOf(adminCtx) });
    assert.equal(r.status, 200);
    assert.ok(r.json.psi.total >= 2, `psi.total ${r.json.psi.total}`);
    assert.ok(r.json.mcp.total >= 3, `mcp.total ${r.json.mcp.total}`);
    assert.ok(r.json.mcp.byTool.some((t) => t.actionName === 'get_project_summary'));
    await admin.goto(`${WEB}/usage`);
    await admin.getByTestId('usage-kpis').waitFor();
    await admin.getByTestId('chart-mcp-tool').waitFor();
    await admin.getByTestId('by-project-table').getByText(state.slug).waitFor();
    return `psi=${r.json.psi.total} mcp=${r.json.mcp.total}`;
  });
  await check(S4, 'global dashboard shows the project and MCP/PSI usage', async () => {
    await admin.goto(`${WEB}/`);
    await admin.getByTestId('projects-grid').getByText(PROJECT).waitFor();
    await admin.getByTestId('kpi-card').filter({ hasText: 'Uso Google PSI hoje' }).waitFor();
  });

  // ================================= 8. Security =================================
  console.log('> Segurança');
  await check(
    S8,
    'SSRF guard: private/loopback/metadata/non-http URLs rejected with 400 on item create',
    async () => {
      const cookie = await cookieOf(adminCtx);
      for (const url of [
        'http://localhost:3333/',
        'http://127.0.0.1/',
        'http://169.254.169.254/latest/meta-data',
        'http://10.0.0.5/',
        'http://[::1]/',
        'ftp://93.184.216.34/x',
        'http://foo.internal/',
      ]) {
        const r = await api('POST', `/api/projects/${state.slug}/items`, {
          cookie,
          body: { label: 'ssrf', url, strategy: 'MOBILE', cronExpression: '0 3 * * *' },
        });
        assert.equal(r.status, 400, `${url} -> ${r.status}`);
      }
    },
  );
  await check(S8, 'secrets stay out of Git (.env ignored; no .env tracked)', async () => {
    for (const f of ['.env', 'apps/api/.env', 'apps/web/.env.local']) {
      assert.equal(
        spawnSync('git', ['check-ignore', '-q', f], { cwd: ROOT }).status,
        0,
        `${f} is not ignored`,
      );
    }
    const tracked = spawnSync('git', ['ls-files'], { cwd: ROOT, encoding: 'utf8' }).stdout.split(
      '\n',
    );
    const bad = tracked.filter((f) => /(^|\/)\.env(\.|$)/.test(f) && !f.endsWith('.env.example'));
    assert.deepEqual(bad, []);
  });

  // ================================= 5. Visual / responsive =================================
  console.log('> Visual e responsividade');
  const S5 = 'Visual shadcn/ui';
  await check(
    S5,
    'fonts: Plus Jakarta Sans (UI) and JetBrains Mono (cron) are applied',
    async () => {
      await admin.goto(`${WEB}/projects/${state.slug}?tab=items`);
      await admin.getByTestId('items-table').waitFor();
      // next/font/local (Turbopack) renames the families to fontSans/fontMono; the files are the
      // @fontsource-variable Plus Jakarta Sans / JetBrains Mono woff2 (apps/web/src/lib/fonts.ts).
      await admin.evaluate(() => document.fonts.ready);
      const fonts = await admin.evaluate(() => ({
        body: getComputedStyle(document.body).fontFamily,
        cron: getComputedStyle(document.querySelector('[data-testid=item-cron]')).fontFamily,
        loaded: [...document.fonts].filter((f) => f.status === 'loaded').map((f) => f.family),
      }));
      assert.match(fonts.body, /^fontSans/);
      assert.match(fonts.cron, /^fontMono/);
      assert.ok(
        fonts.loaded.includes('fontSans') && fonts.loaded.includes('fontMono'),
        `loaded: ${fonts.loaded}`,
      );
      const src = readFileSync(join(ROOT, 'apps/web/src/lib/fonts.ts'), 'utf8');
      assert.ok(/plus-jakarta-sans/.test(src) && /jetbrains-mono/.test(src));
    },
  );
  await check(
    S5,
    'no horizontal overflow at 390px and 1280px (light + dark) on every main page; screenshots saved',
    async () => {
      const cookies = await adminCtx.cookies();
      const pages = [
        ['dashboard', '/'],
        ['project-overview', `/projects/${state.slug}?period=90d`],
        ['project-items', `/projects/${state.slug}?tab=items`],
        ['tokens', '/tokens'],
        ['users', '/users'],
        ['usage', '/usage'],
      ];
      const problems = [];
      for (const scheme of ['light', 'dark']) {
        for (const width of [390, 1280]) {
          const ctx = await newCtx(`sweep-${scheme}-${width}`, {
            viewport: { width, height: width === 390 ? 844 : 900 },
            colorScheme: scheme,
          });
          await ctx.addCookies(cookies);
          const p = await ctx.newPage();
          // login page needs no session
          const anon = await newCtx(`anon-${scheme}-${width}`, {
            viewport: { width, height: 844 },
            colorScheme: scheme,
          });
          const ap = await anon.newPage();
          await ap.goto(`${WEB}/login`);
          await ap.getByRole('button', { name: 'Entrar' }).waitFor();
          await ap.screenshot({ path: `${SHOTS}/T16-login-${width}-${scheme}.png` });
          if ((await overflow(ap)) > 0) problems.push(`login ${width} ${scheme}`);
          await anon.close();
          for (const [name, path] of pages) {
            await p.goto(`${WEB}${path}`);
            await p.waitForLoadState('networkidle');
            await p.waitForTimeout(500);
            await p.mouse.move(2, 2);
            await p.screenshot({
              path: `${SHOTS}/T16-${name}-${width}-${scheme}.png`,
              fullPage: true,
            });
            const o = await overflow(p);
            if (o > 0) problems.push(`${name} ${width} ${scheme} (+${o}px)`);
          }
          await ctx.close();
        }
      }
      assert.deepEqual(problems, [], `overflow on: ${problems.join(', ')}`);
      return `${pages.length + 1} pages x 4 variants`;
    },
  );

  // ================================= 6. Next 16 =================================
  console.log('> Next.js 16 / código / docs (estático)');
  const S6 = 'Next.js 16 Performance';
  await check(
    S6,
    'Turbopack build, React Compiler enabled, cacheComponents + "use cache" used',
    async () => {
      if (buildLog.web)
        assert.match(buildLog.web, /Turbopack/i, 'next build output does not mention Turbopack');
      const nextCfg = readFileSync(join(ROOT, 'apps/web/next.config.ts'), 'utf8');
      assert.match(nextCfg, /reactCompiler:\s*true/);
      assert.match(nextCfg, /cacheComponents:\s*true/);
      const walk = (d) =>
        readdirSync(d).flatMap((f) =>
          statSync(join(d, f)).isDirectory() ? walk(join(d, f)) : [join(d, f)],
        );
      const uses = walk(join(ROOT, 'apps/web/src')).filter(
        (f) => /\.tsx?$/.test(f) && /['"]use cache['"]/.test(readFileSync(f, 'utf8')),
      );
      assert.ok(uses.length >= 1, 'no "use cache" in apps/web/src');
      return `"use cache" in ${uses.length} file(s)`;
    },
  );
  const S1 = 'Código simples e modular';
  await check(
    S1,
    'validation is centralized: no zod schemas outside packages/shared (except env parsing); api/web import @vitalspulse/shared',
    async () => {
      const walk = (d) =>
        readdirSync(d).flatMap((f) =>
          f === 'generated' || f === 'node_modules'
            ? []
            : statSync(join(d, f)).isDirectory()
              ? walk(join(d, f))
              : [join(d, f)],
        );
      const src = [...walk(join(ROOT, 'apps/api/src')), ...walk(join(ROOT, 'apps/web/src'))].filter(
        (f) => /\.tsx?$/.test(f),
      );
      const offenders = src.filter(
        (f) =>
          /\bz\.(object|string|enum)\(/.test(readFileSync(f, 'utf8')) &&
          !f.endsWith('config/env.ts'),
      );
      // route-local query helpers composed from shared fields are tolerated only if they spread shared parts
      const real = offenders.filter(
        (f) => !/\.\.\.(periodFields)|@vitalspulse\/shared/.test(readFileSync(f, 'utf8')),
      );
      assert.deepEqual(
        real.map((f) => f.replace(ROOT, '')),
        [],
      );
      const usesShared = (dir) =>
        src.filter(
          (f) => f.startsWith(dir) && readFileSync(f, 'utf8').includes('@vitalspulse/shared'),
        ).length;
      assert.ok(
        usesShared(join(ROOT, 'apps/api/src')) > 5 && usesShared(join(ROOT, 'apps/web/src')) > 5,
      );
    },
  );
  const S9 = 'Documentação & Docker';
  await check(
    S9,
    'docs exist and every relative link in README.md and docs/*.md resolves',
    async () => {
      for (const f of [
        'README.md',
        'docs/google-pagespeed-setup.md',
        'docs/mcp-integration.md',
        'docs/deploy-dokploy.md',
        'docs/qa-report.md',
      ]) {
        assert.ok(existsSync(join(ROOT, f)), `${f} missing`);
      }
      const broken = [];
      for (const f of [
        'README.md',
        ...readdirSync(join(ROOT, 'docs'))
          .filter((x) => x.endsWith('.md') && x !== 'action-plan.md')
          .map((x) => `docs/${x}`),
      ]) {
        const text = readFileSync(join(ROOT, f), 'utf8');
        for (const m of text.matchAll(/\]\(([^)#\s]+)(#[^)]*)?\)/g)) {
          if (/^(https?:|mailto:)/.test(m[1])) continue;
          if (!existsSync(resolve(dirname(join(ROOT, f)), m[1]))) broken.push(`${f} -> ${m[1]}`);
        }
      }
      assert.deepEqual(broken, []);
    },
  );
  const docker = spawnSync('docker', ['compose', 'version'], { encoding: 'utf8' });
  if (docker.status === 0) {
    await check(S9, 'docker compose files are valid (config only)', async () => {
      for (const f of ['docker-compose.yml']) {
        const r = spawnSync('docker', ['compose', '-f', f, '--profile', 'full', 'config', '-q'], {
          cwd: ROOT,
          encoding: 'utf8',
          env: { ...process.env, POSTGRES_PASSWORD: 'x', JWT_SECRET: 'x'.repeat(40) },
        });
        assert.equal(r.status, 0, r.stderr);
      }
    });
  } else {
    skip(
      S9,
      'clean start via Docker Compose',
      'docker is not available here; the real Docker build/run was verified manually (see docs/qa-report.md)',
    );
  }

  // ================================= rate limit (last: it locks login for a minute) =================================
  await check(
    S8,
    'login rate limit (R9): the 11th attempt within a minute answers 429',
    async () => {
      const codes = [];
      for (let i = 0; i < 12; i++) {
        codes.push(
          (
            await api('POST', '/api/auth/login', {
              body: { email: 'nobody@example.com', password: 'wrong-password' },
            })
          ).status,
        );
      }
      assert.ok(codes.includes(429), codes.join(','));
    },
  );

  // ================================= global: console + 5xx =================================
  console.log('> Erros de console e respostas 500');
  await check('Global', 'no console errors / page errors in any browser session', async () => {
    assert.deepEqual(consoleProblems, [], `\n${consoleProblems.join('\n')}`);
  });
  await check(
    'Global',
    'no HTTP 5xx responses (browser + API calls) and no error-level API log lines',
    async () => {
      const errorLogs = apiLog.filter(
        (l) => /"level":(50|60)/.test(l) || /exited unexpectedly/.test(l),
      );
      assert.deepEqual(http5xx, []);
      assert.deepEqual(errorLogs, [], `\n${errorLogs.slice(0, 5).join('\n')}`);
    },
  );
} catch (e) {
  console.error('E2E aborted:', e);
  results.push({
    section: 'Setup',
    name: 'stack setup / run',
    status: 'fail',
    detail: String(e.message).split('\n')[0],
  });
} finally {
  await browser?.close().catch(() => {});
  if (process.env.E2E_KEEP === '1') {
    console.log(`E2E_KEEP=1: stack left running (web ${WEB}, api ${API}); Ctrl+C to stop`);
    await new Promise(() => {});
  }
  await stopStack({ dropDb: true });
}

// ---------------------------------------------------------------------------------------------
console.log('\n===== Checklist Geral (spec §9) =====');
const order = [
  'Código simples e modular',
  'Auth & Seed',
  'Navegação e Projetos',
  'Dashboard & Aba Itens',
  'Visual shadcn/ui',
  'Next.js 16 Performance',
  'MCP Remoto + Secret Token',
  'Segurança',
  'Documentação & Docker',
  'Global',
  'Setup',
];
for (const section of order) {
  const rows = results.filter((r) => r.section === section);
  if (!rows.length) continue;
  const sym = rows.some((r) => r.status === 'fail')
    ? '✗'
    : rows.every((r) => r.status === 'skip')
      ? '○'
      : rows.some((r) => r.status === 'skip')
        ? '✓*'
        : '✓';
  console.log(`${sym} ${section}`);
  for (const r of rows) {
    const s = r.status === 'pass' ? '✓' : r.status === 'fail' ? '✗' : '○';
    console.log(`    ${s} ${r.name}${r.detail ? `  [${r.detail}]` : ''}`);
  }
}
const failed = results.filter((r) => r.status === 'fail').length;
const skipped = results.filter((r) => r.status === 'skip').length;
console.log(
  `\n${results.length - failed - skipped} passed, ${failed} failed, ${skipped} not verifiable here`,
);
if (failed) {
  exitCode = 1;
  console.log('\n--- last API log lines ---\n' + apiLog.slice(-25).join('\n'));
  console.log('\n--- last web log lines ---\n' + webLog.slice(-25).join('\n'));
}
process.exit(exitCode);
