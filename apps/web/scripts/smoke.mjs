/* global document */
// Browser smoke for T10 (not part of the test suite). Requires a running stack:
//   web on WEB_URL (default http://localhost:3000), API on API_URL (default http://localhost:3333)
//   SMOKE_ADMIN_EMAIL / SMOKE_ADMIN_PASSWORD of a seeded ADMIN.
import { chromium } from 'playwright-core';
import assert from 'node:assert/strict';
import { mkdirSync } from 'node:fs';

const WEB = process.env.WEB_URL ?? 'http://localhost:3000';
const API = process.env.API_URL ?? 'http://localhost:3333';
const ADMIN_EMAIL = process.env.SMOKE_ADMIN_EMAIL ?? 'admin@example.com';
const ADMIN_PASSWORD = process.env.SMOKE_ADMIN_PASSWORD ?? 'change-me-please';
const SHOTS = process.env.SHOTS_DIR ?? '../../.superpowers/sdd/action-plan/shots';
mkdirSync(SHOTS, { recursive: true });

const stamp = Date.now();
const projectName = `Smoke Loja ${stamp}`;
const member = {
  name: 'Membro Smoke',
  email: `member-${stamp}@example.com`,
  password: 'member-pass-123',
};

let memberId;
let projectSlug;
const browser = await chromium.launch({
  executablePath: process.env.CHROME_PATH ?? '/usr/bin/google-chrome',
  headless: true,
  args: ['--no-sandbox'],
});
const step = (m) => console.log(`ok  ${m}`);
const shot = (page, name) => page.screenshot({ path: `${SHOTS}/T10-${name}.png` });

async function login(page, email, password) {
  await page.getByLabel('E-mail').fill(email);
  await page.getByLabel('Senha').fill(password);
  await page.getByRole('button', { name: 'Entrar' }).click();
}

try {
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 800 } });
  const page = await ctx.newPage();

  await page.goto(`${WEB}/`);
  await page.waitForURL('**/login');
  step('/ redirects to /login when unauthenticated');

  // wrong credentials
  await login(page, ADMIN_EMAIL, 'wrong-password');
  await page.getByText('Credenciais inválidas').waitFor();
  step('invalid credentials show inline error');
  await shot(page, 'login');

  await login(page, ADMIN_EMAIL, ADMIN_PASSWORD);
  await page.waitForURL(`${WEB}/`);
  // Scope to the sidebar: the dashboard quick actions also link to Tokens MCP / Uso & Cotas.
  const nav = page.locator('[data-slot=sidebar]').first();
  await nav.getByRole('link', { name: 'Tokens MCP' }).waitFor();
  assert.ok(await nav.getByRole('link', { name: 'Usuários' }).isVisible());
  assert.ok(await nav.getByRole('link', { name: 'Uso & Cotas' }).isVisible());
  assert.ok(await page.locator('[data-slot=badge]', { hasText: 'Admin' }).isVisible());
  step('admin login lands on / with admin menu items');
  await shot(page, 'dashboard-shell');

  await page.getByTitle('Criar projeto').click(); // sidebar `+` (the dashboard has other create buttons)
  await page.getByLabel('Nome do projeto').waitFor();
  await page.getByLabel('Nome do projeto').fill('x');
  await page.getByRole('button', { name: 'Criar projeto' }).last().click();
  await page.getByText('Informe um nome').waitFor();
  await page.getByLabel('Nome do projeto').fill(projectName);
  await page.getByLabel(/Descrição/).fill('Projeto criado pelo smoke test');
  await shot(page, 'create-dialog');
  await page.getByRole('button', { name: 'Criar projeto' }).last().click();
  await page.waitForURL(/\/projects\/smoke-loja-/);
  const slug = new URL(page.url()).pathname.split('/')[2];
  projectSlug = slug;
  step(`create project redirects to /projects/${slug}`);
  await page.getByRole('heading', { name: projectName }).waitFor();
  const sidebarProject = page
    .getByTestId('sidebar-projects')
    .getByRole('link', { name: projectName });
  await sidebarProject.waitFor();
  assert.equal(await sidebarProject.getAttribute('data-active'), 'true');
  step('project appears in sidebar and is highlighted');
  await page.getByText('Nenhuma URL monitorada ainda').waitFor();
  await shot(page, 'project-page');

  await page.getByRole('button', { name: 'Alternar tema' }).click();
  await page
    .waitForFunction(() => {
      const c = document.documentElement.classList;
      return c.contains('dark');
    })
    .catch(() => {});
  const themeAfterFirst = await page.evaluate(() =>
    document.documentElement.classList.contains('dark'),
  );
  if (!themeAfterFirst) {
    await page.getByRole('button', { name: 'Alternar tema' }).click();
  }
  assert.ok(await page.evaluate(() => document.documentElement.classList.contains('dark')));
  step('theme toggled to dark');
  await shot(page, 'dark');
  await page.getByRole('button', { name: 'Alternar tema' }).click();

  // create a MEMBER through the API as admin
  const res = await ctx.request.post(`${API}/api/users`, {
    data: { ...member, role: 'MEMBER' },
    headers: { Origin: WEB },
  });
  assert.equal(res.status(), 201, `create member: ${res.status()} ${await res.text()}`);
  memberId = (await res.json()).user.id;
  step('MEMBER user created via POST /api/users');

  // mobile with sidebar sheet
  await page.setViewportSize({ width: 390, height: 844 });
  await page.getByRole('button', { name: 'Alternar menu' }).first().click();
  await page.getByRole('dialog').getByText('Projetos').waitFor();
  await page.waitForTimeout(700);
  await shot(page, 'mobile-sheet');
  step('mobile sidebar sheet opens');
  await page.keyboard.press('Escape');
  await page.setViewportSize({ width: 1280, height: 800 });

  await page.getByRole('button', { name: 'Sair' }).click();
  await page.waitForURL('**/login');
  step('logout returns to /login');
  await page.goto(`${WEB}/`);
  await page.waitForURL('**/login');
  step('after logout / redirects to /login again');

  // MEMBER
  await login(page, member.email, member.password);
  await page.waitForURL(`${WEB}/`);
  const memberNav = page.locator('[data-slot=sidebar]').first();
  await memberNav.getByRole('link', { name: 'Tokens MCP' }).waitFor();
  assert.ok(await page.locator('[data-slot=badge]', { hasText: 'Membro' }).isVisible());
  assert.equal(await memberNav.getByRole('link', { name: 'Usuários' }).count(), 0);
  assert.equal(await memberNav.getByRole('link', { name: 'Uso & Cotas' }).count(), 0);
  step('MEMBER does not see admin menu items');
  await shot(page, 'member-shell');
  await page.goto(`${WEB}/users`);
  await page.getByText('Acesso restrito').waitFor();
  step('MEMBER sees "Acesso restrito" on /users');
  await page.goto(`${WEB}/usage`);
  await page.getByText('Acesso restrito').waitFor();
  step('MEMBER sees "Acesso restrito" on /usage');
  await shot(page, 'member-restricted');

  // next param
  await page.getByRole('button', { name: 'Sair' }).click();
  await page.waitForURL('**/login');
  await page.goto(`${WEB}/login?next=//evil.com&expired=1`);
  await page.getByText('Sua sessão expirou').waitFor();
  await login(page, ADMIN_EMAIL, ADMIN_PASSWORD);
  await page.waitForURL(`${WEB}/`);
  step('expired notice shown; malicious next falls back to /');

  // cleanup (page is logged in as admin again): remove the smoke project, deactivate the member
  const origin = { Origin: WEB };
  const del = await page
    .context()
    .request.delete(`${API}/api/projects/${projectSlug}`, { headers: origin });
  assert.ok(del.status() < 300, `delete project: ${del.status()}`);
  const off = await page
    .context()
    .request.patch(`${API}/api/users/${memberId}`, { data: { isActive: false }, headers: origin });
  assert.equal(off.status(), 200, `deactivate member: ${off.status()}`);
  step('cleanup: smoke project deleted, member deactivated');
  console.log('SMOKE PASSED');
} catch (e) {
  console.error('SMOKE FAILED', e);
  process.exitCode = 1;
} finally {
  await browser.close();
}
