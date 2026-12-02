/* global document, window */
// Browser smoke for T14 (/users, /tokens, /usage). Requires the running stack (web + API + local
// Postgres) and psql. Env: WEB_URL, API_URL, SMOKE_ADMIN_EMAIL / SMOKE_ADMIN_PASSWORD, CHROME_PATH,
// PGPASSWORD (default postgres), DATABASE_URL_PSQL (default postgresql://postgres@localhost:5432/vitalspulse).
// Creates its own project/users/token and removes them in `finally`.
import { chromium } from 'playwright-core';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = dirname(fileURLToPath(import.meta.url));
const WEB = process.env.WEB_URL ?? 'http://localhost:3000';
const API = process.env.API_URL ?? 'http://localhost:3333';
const ADMIN_EMAIL = process.env.SMOKE_ADMIN_EMAIL ?? 'admin@example.com';
const ADMIN_PASSWORD = process.env.SMOKE_ADMIN_PASSWORD ?? 'change-me-please';
const PSQL_URL =
  process.env.DATABASE_URL_PSQL ?? 'postgresql://postgres@localhost:5432/vitalspulse';
const SHOTS = process.env.SHOTS_DIR ?? '../../.superpowers/sdd/action-plan/shots';
mkdirSync(SHOTS, { recursive: true });

const step = (m) => console.log(`ok  ${m}`);
const shot = (page, name, opts = {}) =>
  page.screenshot({ path: `${SHOTS}/T14-${name}.png`, ...opts });
const STAMP = Date.now();
const MEMBER_EMAIL = `member-t14-${STAMP}@example.com`;
const MEMBER_NAME = 'Maria Teste T14';
const PROJECT_NAME = 'Loja Virtual T14';
const PROMPT = (name) =>
  `Analise a performance do projeto ${name} nos últimos 30 dias usando as ferramentas do VitalsPulse. Liste primeiro a média global de Mobile e Desktop, destaque as URLs com pior Performance ou Core Web Vitals fora do padrão recomendado (LCP > 2.5s, INP > 200ms, CLS > 0.1) e sugira um plano de ação priorizado com base nos diagnósticos do Lighthouse.`;

function psql(file, vars = {}) {
  const args = [PSQL_URL, '-v', 'ON_ERROR_STOP=1', '-q', '-f', join(HERE, file)];
  for (const [k, v] of Object.entries(vars)) args.push('-v', `${k}=${v}`);
  execFileSync('psql', args, { env: { PGPASSWORD: 'postgres', ...process.env }, stdio: 'pipe' });
}
function psqlCmd(sql) {
  execFileSync('psql', [PSQL_URL, '-v', 'ON_ERROR_STOP=1', '-q', '-c', sql], {
    env: { PGPASSWORD: 'postgres', ...process.env },
    stdio: 'pipe',
  });
}

async function login(page, email, password) {
  await page.goto(`${WEB}/login`);
  await page.getByLabel('E-mail').fill(email);
  await page.getByLabel('Senha').fill(password);
  await page.getByRole('button', { name: 'Entrar' }).click();
  await page.waitForURL(`${WEB}/`);
}

function watchConsole(page, sink) {
  page.on('console', (msg) => {
    // 4xx the negative tests provoke on purpose show up as resource errors.
    if (/Failed to load resource/.test(msg.text())) return;
    if (msg.type() === 'error' || /hydrat/i.test(msg.text()))
      sink.push(`${msg.type()}: ${msg.text()}`);
  });
  page.on('pageerror', (e) => sink.push(`pageerror: ${e.message}`));
}

async function noHorizontalOverflow(page, label) {
  const { sw, iw } = await page.evaluate(() => ({
    sw: document.documentElement.scrollWidth,
    iw: window.innerWidth,
  }));
  assert.ok(sw <= iw, `${label}: page overflows horizontally (${sw} > ${iw})`);
}

async function mcpCall(token, body) {
  const res = await fetch(`${API}/mcp`, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${token}`,
      'Content-Type': 'application/json',
      Accept: 'application/json, text/event-stream',
    },
    body: JSON.stringify(body),
  });
  const text = await res.text();
  const dataLine = text.split('\n').find((l) => l.startsWith('data:'));
  let json = null;
  try {
    json = JSON.parse(dataLine ? dataLine.slice(5) : text);
  } catch {
    /* non-JSON (e.g. 401 body) */
  }
  return { status: res.status, json, text };
}

const browser = await chromium.launch({
  executablePath: process.env.CHROME_PATH ?? '/usr/bin/google-chrome',
  headless: true,
  args: ['--no-sandbox'],
});
const consoleProblems = [];
let adminCtx;
let memberCtx;
let slug;
let projectId;

try {
  adminCtx = await browser.newContext({
    viewport: { width: 1280, height: 900 },
    reducedMotion: 'reduce',
    colorScheme: 'light',
    permissions: ['clipboard-read', 'clipboard-write'],
  });
  const page = await adminCtx.newPage();
  watchConsole(page, consoleProblems);
  await login(page, ADMIN_EMAIL, ADMIN_PASSWORD);

  // =============================== /users ===============================
  await page.goto(`${WEB}/users`);
  const usersTable = page.getByTestId('users-table');
  await usersTable.waitFor();
  const adminRow = usersTable.getByTestId('user-row').filter({ hasText: ADMIN_EMAIL });
  assert.equal(await adminRow.getByTestId('role-badge').textContent(), 'Administrador');
  assert.match((await adminRow.getByTestId('status-badge').textContent()) ?? '', /Ativo/);
  step('users table lists the admin with role + status badges');

  // client-side search (accent/case insensitive), then restore
  await page.getByLabel('Buscar usuário por nome ou e-mail').fill('zzz-nobody');
  await page.getByTestId('users-empty').waitFor();
  await page.getByLabel('Buscar usuário por nome ou e-mail').fill(ADMIN_EMAIL.toUpperCase());
  await usersTable.waitFor();
  assert.equal(await usersTable.getByTestId('user-row').count(), 1);
  await page.getByLabel('Buscar usuário por nome ou e-mail').fill('');
  step('search filter works (empty state + case-insensitive match)');

  // self protections in the UI
  const selfToggle = adminRow.getByTestId('toggle-active');
  assert.equal(await selfToggle.getAttribute('aria-disabled'), 'true');
  await selfToggle.click({ force: true });
  assert.equal(
    await page.getByTestId('toggle-active-dialog').count(),
    0,
    'self deactivate does nothing',
  );
  await page.mouse.move(2, 2);
  await selfToggle.hover();
  await page.getByText('Você não pode desativar a si mesmo').first().waitFor({ state: 'attached' });
  await adminRow.getByTestId('edit-user').click();
  const editSelf = page.getByTestId('edit-user-dialog');
  await editSelf.waitFor();
  assert.ok(
    await editSelf.getByRole('combobox', { name: 'Papel' }).isDisabled(),
    'self role is locked',
  );
  await editSelf.getByRole('button', { name: 'Cancelar' }).click();
  step('self deactivate/demote disabled in the UI (tooltip + locked role)');

  // new user dialog: validation, generate password, show/hide, duplicate e-mail
  await page.getByTestId('new-user').click();
  const dlg = page.getByTestId('new-user-dialog');
  await dlg.waitFor();
  await dlg.getByRole('button', { name: 'Criar usuário' }).click();
  await dlg.getByText('Informe um nome com 2 a 120 caracteres.').waitFor();
  await dlg.getByText('Informe um e-mail válido.').waitFor();
  await dlg.getByText('A senha deve ter de 8 a 200 caracteres.').waitFor();
  step('new user: pt-BR field validation');
  await dlg.getByLabel('Nome').fill(MEMBER_NAME);
  await dlg.getByLabel('E-mail').fill(ADMIN_EMAIL); // duplicate on purpose
  const pwInput = dlg.getByLabel('Senha inicial');
  assert.equal(await pwInput.getAttribute('type'), 'password');
  await dlg.getByRole('button', { name: 'Gerar senha forte' }).click();
  assert.equal(await pwInput.getAttribute('type'), 'text', 'generated password is shown');
  const generated = await pwInput.inputValue();
  assert.ok(
    generated.length >= 16 &&
      /[a-z]/.test(generated) &&
      /[A-Z]/.test(generated) &&
      /\d/.test(generated) &&
      /[^A-Za-z0-9]/.test(generated),
  );
  await dlg.getByRole('button', { name: 'Ocultar senha' }).click();
  assert.equal(await pwInput.getAttribute('type'), 'password');
  await dlg.getByRole('button', { name: 'Mostrar senha' }).click();
  await dlg.getByRole('button', { name: 'Copiar senha' }).click();
  assert.equal(await page.evaluate(() => navigator.clipboard.readText()), generated);
  await dlg.getByRole('button', { name: 'Criar usuário' }).click();
  await dlg.getByText('E-mail já cadastrado').waitFor();
  step('new user: generated strong password, show/hide, copy; 409 routed to the e-mail field');
  await dlg.getByLabel('E-mail').fill(MEMBER_EMAIL);
  await page.mouse.move(2, 2);
  await shot(page, 'new-user-dialog');
  await dlg.getByRole('button', { name: 'Criar usuário' }).click();
  await dlg.waitFor({ state: 'hidden' });
  const memberRow = usersTable.getByTestId('user-row').filter({ hasText: MEMBER_EMAIL });
  await memberRow.waitFor();
  assert.equal(await memberRow.getByTestId('role-badge').textContent(), 'Membro');
  assert.match((await memberRow.textContent()) ?? '', /Nunca/);
  step('new MEMBER created: row shows Membro / Ativo / último login "Nunca"');
  await page.mouse.move(2, 2);
  await shot(page, 'users');

  // acceptance: the new user logs in
  memberCtx = await browser.newContext({
    viewport: { width: 1280, height: 900 },
    reducedMotion: 'reduce',
    colorScheme: 'light',
    permissions: ['clipboard-read', 'clipboard-write'],
  });
  const memberPage = await memberCtx.newPage();
  watchConsole(memberPage, consoleProblems);
  await login(memberPage, MEMBER_EMAIL, generated);
  step('ACCEPTANCE: the created user logs in with the initial password');

  // edit name, reset password (old fails, new works), deactivate (login fails), reactivate
  await memberRow.getByTestId('edit-user').click();
  const edit = page.getByTestId('edit-user-dialog');
  await edit.getByLabel('Nome').fill(`${MEMBER_NAME} Editada`);
  await page.route('**/api/users/*', async (route) => {
    if (route.request().method() === 'PATCH') await new Promise((r) => setTimeout(r, 900));
    await route.continue();
  });
  await edit.getByRole('button', { name: 'Salvar' }).click();
  await page.keyboard.press('Escape');
  await page.waitForTimeout(200);
  assert.equal(await edit.isVisible(), true, 'Esc is ignored while the request is pending');
  await edit.waitFor({ state: 'hidden' });
  await page.unroute('**/api/users/*');
  await usersTable
    .getByTestId('user-row')
    .filter({ hasText: `${MEMBER_NAME} Editada` })
    .waitFor();
  step('edit name persisted in the table');

  await memberRow.getByTestId('reset-password').click();
  const reset = page.getByTestId('reset-password-dialog');
  await reset.getByLabel('Nova senha').fill('curta');
  await reset.getByRole('button', { name: 'Redefinir senha' }).click();
  await reset.getByText('A senha deve ter de 8 a 200 caracteres.').waitFor();
  const newPassword = 'Nova-Senha-T14-ok!';
  await reset.getByLabel('Nova senha').fill(newPassword);
  await reset.getByRole('button', { name: 'Redefinir senha' }).click();
  await reset.waitFor({ state: 'hidden' });
  const probe = (password) =>
    fetch(`${API}/api/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: MEMBER_EMAIL, password }),
    });
  assert.equal((await probe(generated)).status, 401, 'old password rejected');
  assert.equal((await probe(newPassword)).status, 200, 'new password accepted');
  step('reset password: validation + old rejected / new accepted');

  await memberRow.getByTestId('toggle-active').click();
  await page.getByTestId('confirm-toggle-active').click();
  await memberRow.getByTestId('status-badge').filter({ hasText: 'Inativo' }).waitFor();
  const inactiveLogin = await probe(newPassword);
  assert.ok(
    [401, 403].includes(inactiveLogin.status),
    `inactive login blocked (${inactiveLogin.status})`,
  );
  step('deactivate (confirm): badge Inativo and login blocked');
  await memberRow.getByTestId('toggle-active').click();
  await page.getByTestId('confirm-toggle-active').click();
  await memberRow.getByTestId('status-badge').filter({ hasText: 'Ativo' }).waitFor();
  assert.equal((await probe(newPassword)).status, 200);
  step('reactivate: login works again');

  // API still enforces self-protection
  const selfPatch = await adminCtx.request.patch(
    `${API}/api/users/${await (async () => (await (await adminCtx.request.get(`${API}/api/auth/me`)).json()).user.id)()}`,
    { data: { isActive: false } },
  );
  assert.equal(selfPatch.status(), 400);
  step('API rejects self-deactivation (400)');

  // =============================== /tokens ===============================
  const created = await adminCtx.request.post(`${API}/api/projects`, {
    data: { name: PROJECT_NAME },
  });
  assert.equal(created.status(), 201);
  ({ slug, id: projectId } = (await created.json()).project);

  await page.goto(`${WEB}/tokens`);
  await page.getByTestId('tokens-empty').or(page.getByTestId('tokens-table')).first().waitFor();
  // project filter -> new project has no tokens
  await page.getByLabel('Projeto', { exact: true }).first().click();
  await page.getByRole('option', { name: PROJECT_NAME }).click();
  await page.getByTestId('tokens-empty').waitFor();
  step('tokens: project filter + empty state');

  await page.getByTestId('new-token').click();
  const create = page.getByTestId('create-token-dialog');
  await create.waitFor();
  // preselected by the filter; clear the name to test validation
  await create.getByTestId('submit-token').click();
  await create.getByText('Informe um nome de até 120 caracteres.').waitFor();
  await create.getByLabel('Nome do token').fill('Cursor - Time Produto');
  // expiry: past days are disabled, tomorrow is selectable
  await create.getByLabel(/Expira em/).click();
  const tomorrow = new Date();
  tomorrow.setDate(tomorrow.getDate() + 1);
  const pad = (n) => String(n).padStart(2, '0');
  const isoDay = `${tomorrow.getFullYear()}-${pad(tomorrow.getMonth() + 1)}-${pad(tomorrow.getDate())}`;
  const yesterday = new Date();
  yesterday.setDate(yesterday.getDate() - 1);
  const yDay = `${yesterday.getFullYear()}-${pad(yesterday.getMonth() + 1)}-${pad(yesterday.getDate())}`;
  const yBtn = page.locator(`[data-day="${yDay}"] button, button[data-day="${yDay}"]`).first();
  if (await yBtn.count()) assert.ok(await yBtn.isDisabled(), 'past day is disabled');
  await page.locator(`[data-day="${isoDay}"] button, button[data-day="${isoDay}"]`).first().click();
  const [d, m, y] = [pad(tomorrow.getDate()), pad(tomorrow.getMonth() + 1), tomorrow.getFullYear()];
  await create.getByRole('button', { name: `Expira em: ${d}/${m}/${y}` }).waitFor();
  step('create token: validation + future expiry via calendar');
  await create.getByTestId('submit-token').click();

  const secretDlg = page.getByTestId('secret-dialog');
  await secretDlg.waitFor();
  const secret = (await secretDlg.getByTestId('secret-token').textContent())?.trim() ?? '';
  assert.match(secret, /^vps_live_[A-Za-z0-9_-]{20,}$/, 'secret shape');
  await secretDlg.getByText('Este token não será exibido novamente.').waitFor();
  // one-time modal: outside click does not discard it
  await page.mouse.click(5, 5);
  assert.equal(await secretDlg.isVisible(), true, 'outside click keeps the secret modal');

  await secretDlg.getByTestId('copy-token').click();
  assert.equal(await page.evaluate(() => navigator.clipboard.readText()), secret);
  step('secret modal: shown once with warning; copy puts the token on the clipboard');

  // config block: URL / header / project + one snippet per client, valid JSON with token + URL
  const url = `${API}/mcp`;
  assert.equal((await secretDlg.getByTestId('mcp-url').textContent())?.trim(), url);
  for (const [tab, key] of [
    ['Cursor', 'url'],
    ['Claude Desktop', 'command'],
    ['Windsurf', 'serverUrl'],
    ['Antigravity', 'serverUrl'],
  ]) {
    await secretDlg.getByRole('tab', { name: tab }).click();
    const text = await secretDlg.locator('[data-testid^="snippet-"]:visible').first().textContent();
    const cfg = JSON.parse(text ?? '');
    const server = cfg.mcpServers[`vitalspulse-${slug}`];
    assert.ok(server && key in server, `${tab} snippet shape`);
    assert.ok(
      (text ?? '').includes(secret) && (text ?? '').includes(url),
      `${tab} snippet has token + URL`,
    );
    await secretDlg
      .getByRole('button', { name: new RegExp(`Copiar configuração do ${tab}`) })
      .click();
    assert.equal(await page.evaluate(() => navigator.clipboard.readText()), text);
  }
  step(
    'MCP config block: Cursor / Claude Desktop / Windsurf / Antigravity snippets are valid JSON with token + URL; copy works',
  );
  await secretDlg.getByRole('tab', { name: 'Cursor' }).click();
  await secretDlg.getByTestId('copy-prompt').click();
  assert.equal(await page.evaluate(() => navigator.clipboard.readText()), PROMPT(PROJECT_NAME));
  step('Copiar Prompt copies the suggested prompt with the project name');
  assert.ok(await secretDlg.getByTestId('token-file-warning').isVisible(), 'do-not-commit warning');
  assert.ok(
    !(await secretDlg.textContent()).includes('ou .cursor/mcp.json'),
    'only global paths with a real token',
  );
  await page.keyboard.press('Escape');
  await secretDlg.getByTestId('secret-confirm').waitFor();
  const cBox = await secretDlg.getByTestId('secret-confirm').boundingBox();
  const vp = page.viewportSize();
  assert.ok(
    cBox && cBox.y >= 0 && cBox.y + cBox.height <= vp.height,
    'confirm is inside the viewport',
  );
  assert.equal(
    await page.evaluate(() => document.activeElement?.textContent?.trim()),
    'Voltar',
    'Voltar is focused',
  );
  assert.match(
    (await secretDlg.getByTestId('secret-confirm').textContent()) ?? '',
    /Você copiou o token\?/,
  );
  await secretDlg.getByRole('button', { name: 'Voltar' }).click();
  await secretDlg.getByTestId('secret-confirm').waitFor({ state: 'hidden' });
  assert.equal(await secretDlg.isVisible(), true);
  step(
    'secret modal: Esc asks "Você copiou o token?", Voltar keeps it; file warning + global-only path',
  );
  await page.mouse.move(2, 2);
  await shot(page, 'secret-modal');

  // the MCP endpoint works with this token (initialize + tools/list)
  const init = await mcpCall(secret, {
    jsonrpc: '2.0',
    id: 1,
    method: 'initialize',
    params: {
      protocolVersion: '2025-06-18',
      capabilities: {},
      clientInfo: { name: 'smoke-t14', version: '0' },
    },
  });
  assert.equal(init.status, 200, `initialize: ${init.text}`);
  assert.equal(init.json.result.serverInfo.name, 'VitalsPulse');
  const tools = await mcpCall(secret, { jsonrpc: '2.0', id: 2, method: 'tools/list', params: {} });
  assert.equal(tools.status, 200);
  assert.ok(tools.json.result.tools.length >= 4, 'tools/list returns the tools');
  const call = await mcpCall(secret, {
    jsonrpc: '2.0',
    id: 3,
    method: 'tools/call',
    params: { name: 'list_project_items', arguments: {} },
  });
  assert.equal(call.status, 200);
  step(
    `ACCEPTANCE: POST /mcp with the generated token works (initialize + tools/list: ${tools.json.result.tools.length} tools + a tool call)`,
  );

  // close: the secret leaves the DOM / storage / URL
  await secretDlg.getByTestId('close-secret').click();
  await secretDlg.waitFor({ state: 'hidden' });
  const row = page.getByTestId('token-row').filter({ hasText: 'Cursor - Time Produto' });
  await row.waitFor();
  const prefix = (await row.getByTestId('token-prefix').textContent())?.trim() ?? '';
  assert.ok(
    prefix.endsWith('…') &&
      secret.startsWith(prefix.slice(0, -1)) &&
      prefix.length < secret.length - 10,
    `masked prefix ${prefix}`,
  );
  const html = await page.content();
  assert.ok(!html.includes(secret), 'secret is nowhere in the DOM after closing');
  assert.ok(!page.url().includes(secret), 'secret is not in the URL');
  const stored = await page.evaluate(() =>
    JSON.stringify([{ ...localStorage }, { ...sessionStorage }]),
  );
  assert.ok(!stored.includes(secret), 'secret is not in web storage');
  assert.equal(await row.getByTestId('token-status').getAttribute('data-status'), 'active');
  const list = await (await adminCtx.request.get(`${API}/api/tokens`)).text();
  assert.ok(!list.includes(secret), 'list endpoint never returns the secret');
  await page.reload();
  await page.getByTestId('tokens-table').or(page.getByTestId('tokens-empty')).first().waitFor();
  assert.ok(!(await page.content()).includes(secret), 'secret not in DOM after reload');
  step(
    'after closing: only the masked prefix is listed; secret absent from DOM, URL, storage and list API',
  );
  await page.mouse.move(2, 2);
  await shot(page, 'tokens');

  // usage seed (needs the token id)
  const tokenId = (
    await (await adminCtx.request.get(`${API}/api/tokens?projectId=${projectId}`)).json()
  ).tokens[0].id;
  psql('t14-seed.sql', { project_id: projectId, token_id: tokenId });

  // revoke with confirmation -> /mcp returns 401
  await page.getByLabel('Projeto', { exact: true }).first().click();
  await page.getByRole('option', { name: PROJECT_NAME }).click();
  const row2 = page.getByTestId('token-row').filter({ hasText: 'Cursor - Time Produto' });
  await row2.getByTestId('revoke-token').click();
  const rev = page.getByTestId('revoke-dialog');
  await rev.getByRole('button', { name: 'Cancelar' }).click();
  await rev.waitFor({ state: 'hidden' });
  assert.equal(
    await row2.getByTestId('token-status').getAttribute('data-status'),
    'active',
    'cancel keeps it active',
  );
  await row2.getByTestId('revoke-token').click();
  await page.getByTestId('confirm-revoke').click();
  await row2.locator('[data-testid=token-status][data-status=revoked]').waitFor();
  assert.equal(await row2.getByTestId('revoke-token').count(), 0);
  const after = await mcpCall(secret, { jsonrpc: '2.0', id: 4, method: 'tools/list', params: {} });
  assert.equal(after.status, 401, 'revoked token is rejected by /mcp');
  step('revoke (confirm): status Revogado, POST /mcp now returns 401');

  // =============================== /usage ===============================
  await page.goto(`${WEB}/usage`);
  await page.getByTestId('usage-kpis').waitFor();
  await page.getByTestId('chart-psi-day').waitFor();
  await page.getByTestId('chart-trigger').waitFor();
  await page.getByTestId('chart-mcp-tool').waitFor();
  const kpiText = (await page.getByTestId('usage-kpis').textContent()) ?? '';
  assert.match(kpiText, /Chamadas PageSpeed/);
  assert.match(kpiText, /Taxa de sucesso/);
  assert.match(kpiText, /25\.000/);
  assert.match(kpiText, /Limite excedido \(429\)/);
  await page.getByTestId('by-project-table').getByText(slug).waitFor();
  const tokRow = page
    .getByTestId('by-token-table')
    .getByRole('row')
    .filter({ hasText: 'Cursor - Time Produto' });
  await tokRow.waitFor();
  assert.ok(!(await tokRow.textContent())?.includes(secret), 'usage never shows the secret');
  assert.match(
    (await tokRow.textContent()) ?? '',
    /vps_live_\w+…/,
    'masked prefix in the by-token table',
  );
  assert.equal(await page.getByTestId('trigger-CRON').count(), 1);
  assert.equal(await page.getByTestId('trigger-MANUAL').count(), 1);
  step(
    '/usage: KPIs, PSI per day, CRON/MANUAL split, MCP by tool, by project and by token render with data',
  );
  await page.mouse.move(2, 2);
  await page.waitForTimeout(400);
  await shot(page, 'usage', { fullPage: true });
  await page.getByRole('group', { name: 'Período', exact: true }).waitFor();
  await page.getByRole('button', { name: '7 dias' }).click();
  await page.waitForURL((u) => u.searchParams.get('days') === '7');
  await page.getByTestId('chart-psi-day').waitFor();
  await page.goto(`${WEB}/usage?days=abc`);
  await page.waitForURL((u) => u.searchParams.get('days') === '30');
  step('/usage: period selector writes ?days=, garbage normalized');

  // =============================== MEMBER ===============================
  await memberPage.goto(`${WEB}/tokens`);
  await memberPage.getByTestId('member-banner').waitFor();
  assert.equal(await memberPage.getByTestId('new-token').count(), 0, 'no Gerar token for MEMBER');
  await memberPage.getByTestId('tokens-table').waitFor();
  assert.equal(await memberPage.getByTestId('revoke-token').count(), 0, 'no revoke for MEMBER');
  await memberPage.getByTestId('connection-guide').waitFor();
  assert.ok(await memberPage.getByTestId('copy-prompt').isVisible());
  const memberHtml = await memberPage.content();
  assert.ok(!memberHtml.includes(secret));
  assert.ok(memberHtml.includes('vps_live_seu_token_aqui'), 'generic placeholder only');
  await memberPage.getByTestId('copy-prompt').click();
  const memberPrompt = await memberPage.evaluate(() => navigator.clipboard.readText());
  assert.match(memberPrompt, /^Analise a performance do projeto .+ nos últimos 30 dias usando/);
  await memberPage.mouse.move(2, 2);
  await shot(memberPage, 'member-tokens', { fullPage: true });
  for (const path of ['/users', '/usage']) {
    await memberPage.goto(`${WEB}${path}`);
    await memberPage.getByRole('heading', { name: 'Acesso restrito' }).waitFor();
  }
  const memberPost = await memberCtx.request.post(`${API}/api/tokens`, {
    data: { projectId, name: 'x' },
  });
  assert.equal(memberPost.status(), 403);
  assert.equal((await memberCtx.request.get(`${API}/api/usage`)).status(), 403);
  assert.equal((await memberCtx.request.get(`${API}/api/users`)).status(), 403);
  step(
    'MEMBER: tokens read-only (banner, no create/revoke, generic guide + Copiar Prompt); /users and /usage blocked; API 403s',
  );

  // ===================== copy fallback (no navigator.clipboard) =====================
  const fbCtx = await browser.newContext({
    viewport: { width: 1280, height: 900 },
    reducedMotion: 'reduce',
  });
  await fbCtx.addInitScript(() => {
    Object.defineProperty(navigator, 'clipboard', { value: undefined, configurable: true });
    document.addEventListener('copy', () => {
      window.__copied = document.getSelection()?.toString() ?? '';
    });
  });
  const fb = await fbCtx.newPage();
  watchConsole(fb, consoleProblems);
  await login(fb, ADMIN_EMAIL, ADMIN_PASSWORD);
  await fb.goto(`${WEB}/users`);
  await fb.getByTestId('new-user').click();
  const fbDlg = fb.getByTestId('new-user-dialog');
  await fbDlg.getByRole('button', { name: 'Gerar senha forte' }).click();
  const fbPw = await fbDlg.getByLabel('Senha inicial').inputValue();
  await fbDlg.getByRole('button', { name: 'Copiar senha' }).click();
  await fbDlg.getByRole('button', { name: 'Copiado' }).waitFor();
  assert.equal(
    await fb.evaluate(() => window.__copied),
    fbPw,
    'legacy copy selected and copied inside the dialog',
  );
  assert.equal(
    await fb.evaluate(() => document.querySelectorAll('textarea[readonly]').length),
    0,
    'temp textarea removed',
  );
  await fbCtx.close();
  step(
    'copy fallback without navigator.clipboard: copies inside the dialog (selection confirmed), temp node removed',
  );

  // =============================== mobile ===============================
  const mCtx = await browser.newContext({
    viewport: { width: 390, height: 844 },
    reducedMotion: 'reduce',
    isMobile: true,
    hasTouch: true,
    permissions: ['clipboard-read', 'clipboard-write'],
  });
  const mp = await mCtx.newPage();
  watchConsole(mp, consoleProblems);
  await login(mp, ADMIN_EMAIL, ADMIN_PASSWORD);
  for (const [path, ready, name] of [
    ['/users', 'users-table', 'mobile-users'],
    ['/tokens', 'tokens-table', 'mobile-tokens'],
    ['/usage', 'usage-kpis', 'mobile-usage'],
  ]) {
    await mp.goto(`${WEB}${path}`);
    await mp.getByTestId(ready).waitFor();
    await mp.waitForTimeout(400);
    await noHorizontalOverflow(mp, path);
    await shot(mp, name, { fullPage: true });
  }
  // new user dialog + secret modal fit at 390px
  await mp.goto(`${WEB}/users`);
  await mp.getByTestId('new-user').click();
  await mp.getByTestId('new-user-dialog').waitFor();
  await noHorizontalOverflow(mp, 'new user dialog');
  await shot(mp, 'mobile-new-user');
  await mp.keyboard.press('Escape');
  await mp.goto(`${WEB}/tokens`);
  await mp.getByTestId('new-token').click();
  const mCreate = mp.getByTestId('create-token-dialog');
  await mCreate.getByLabel('Projeto').click();
  await mp.getByRole('option', { name: PROJECT_NAME }).click();
  await mCreate.getByLabel('Nome do token').fill('Mobile token');
  await mCreate.getByTestId('submit-token').click();
  const mSecret = mp.getByTestId('secret-dialog');
  await mSecret.waitFor();
  await mp.waitForTimeout(300);
  await noHorizontalOverflow(mp, 'secret modal');
  const box = await mSecret.boundingBox();
  assert.ok(box && box.x >= 0 && box.x + box.width <= 390, 'secret modal fits the viewport');
  const clipped = await mSecret.evaluate((el) => el.scrollWidth > el.clientWidth + 1);
  assert.equal(clipped, false, 'secret modal content is not wider than the modal');
  await shot(mp, 'mobile-secret');
  await mSecret.getByTestId('close-secret').click();
  await mCtx.close();
  step('mobile 390px: users/tokens/usage + dialogs without horizontal overflow');

  assert.deepEqual(consoleProblems, [], `console problems:\n${consoleProblems.join('\n')}`);
  step('no console errors');
} finally {
  try {
    psql('t14-cleanup.sql');
  } catch (e) {
    console.error('cleanup (usage_logs) failed', e.message);
  }
  if (adminCtx && slug)
    await adminCtx.request.delete(`${API}/api/projects/${slug}`).catch(() => {});
  try {
    psqlCmd(`DELETE FROM users WHERE email = '${MEMBER_EMAIL}'`);
  } catch (e) {
    console.error('cleanup (user) failed', e.message);
  }
  await browser.close();
}
console.log('smoke-t14: all good');
