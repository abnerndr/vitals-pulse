/* global document, window */
// Browser smoke for T13 (aba Itens). Requires the running stack (web + API + Postgres) and a PSI
// stand-in: start the API with GOOGLE_PSI_API_KEY unset and PSI_API_BASE_URL=http://localhost:4010/psi,
// and run `node scripts/psi-mock.mjs` (PSI_MOCK_DELAY_MS=2500). Env: WEB_URL, API_URL,
// SMOKE_ADMIN_EMAIL / SMOKE_ADMIN_PASSWORD, CHROME_PATH. Creates its own project and deletes it in `finally`.
import { chromium } from 'playwright-core';
import assert from 'node:assert/strict';
import { mkdirSync } from 'node:fs';

const WEB = process.env.WEB_URL ?? 'http://localhost:3000';
const API = process.env.API_URL ?? 'http://localhost:3333';
const ADMIN_EMAIL = process.env.SMOKE_ADMIN_EMAIL ?? 'admin@example.com';
const ADMIN_PASSWORD = process.env.SMOKE_ADMIN_PASSWORD ?? 'change-me-please';
const SHOTS = process.env.SHOTS_DIR ?? '../../.superpowers/sdd/action-plan/shots';
mkdirSync(SHOTS, { recursive: true });

const step = (m) => console.log(`ok  ${m}`);
const shot = (page, name, opts = {}) =>
  page.screenshot({ path: `${SHOTS}/T13-${name}.png`, ...opts });
const PROJECT_NAME = 'Itens T13 Smoke';
const ITEM_URL = 'https://93.184.216.34/t13';

async function login(page) {
  await page.goto(`${WEB}/login`);
  await page.getByLabel('E-mail').fill(ADMIN_EMAIL);
  await page.getByLabel('Senha').fill(ADMIN_PASSWORD);
  await page.getByRole('button', { name: 'Entrar' }).click();
  await page.waitForURL(`${WEB}/`);
}

function watchConsole(page, sink) {
  page.on('console', (msg) => {
    // 4xx the negative tests provoke on purpose (invalid cron preview) show up as resource errors.
    if (/Failed to load resource/.test(msg.text())) return;
    if (msg.type() === 'error' || /hydrat/i.test(msg.text())) {
      sink.push(`${msg.type()}: ${msg.text()}`);
    }
  });
  page.on('pageerror', (e) => sink.push(`pageerror: ${e.message}`));
}

async function settle(page) {
  await page.waitForTimeout(400);
  await page.mouse.move(2, 2);
}

const browser = await chromium.launch({
  executablePath: process.env.CHROME_PATH ?? '/usr/bin/google-chrome',
  headless: true,
  args: ['--no-sandbox'],
});
const consoleProblems = [];
let ctx;
let slug;

try {
  ctx = await browser.newContext({
    viewport: { width: 1280, height: 900 },
    reducedMotion: 'reduce',
    colorScheme: 'light',
  });
  const page = await ctx.newPage();
  watchConsole(page, consoleProblems);
  await login(page);

  // --- project (via API, same session cookie)
  const created = await ctx.request.post(`${API}/api/projects`, { data: { name: PROJECT_NAME } });
  assert.equal(created.status(), 201, 'project created');
  slug = (await created.json()).project.slug;
  const P = `${WEB}/projects/${slug}`;

  // --- overview empty CTA opens the form on the items tab (?new=1 is consumed)
  await page.goto(P);
  await page.getByRole('button', { name: 'Cadastrar primeira URL' }).click();
  await page.getByTestId('item-form-sheet').waitFor();
  await page.waitForURL((u) => u.searchParams.get('tab') === 'items' && !u.searchParams.has('new'));
  step('overview empty CTA -> items tab with the form open, ?new removed');
  await page.getByRole('button', { name: 'Cancelar' }).click();
  await page.getByTestId('item-form-sheet').waitFor({ state: 'hidden' });
  await page
    .getByTestId('items-empty')
    .getByRole('button', { name: 'Cadastre a primeira URL' })
    .waitFor();
  step('items empty state with CTA');

  // --- create via the visual builder: Semanal Seg/Qua/Sex 08:30
  await page.getByRole('button', { name: 'Cadastre a primeira URL' }).click();
  const form = page.getByTestId('item-form-sheet');
  await form.getByLabel('Nome').fill('Home T13');
  await form.getByLabel('URL pública').fill(ITEM_URL);
  // default is Semanal Seg-Sex 08:00: turn Ter and Qui off, set 08:30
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
  assert.equal(await preview.locator('[data-testid=cron-next-runs] li').count(), 3);
  step('builder preview: summary, cron 30 8 * * 1,3,5 and 3 next runs');
  await preview.scrollIntoViewIfNeeded();
  await shot(page, 'form-builder');
  await form.getByRole('button', { name: 'Cadastrar URL' }).click();
  await form.waitFor({ state: 'hidden' });

  const row = page.getByTestId('items-table').getByTestId('item-row');
  await row.waitFor();
  assert.match(
    (await row.getByTestId('item-schedule').textContent()) ?? '',
    /Seg, Qua, Sex às 08:30/,
  );
  assert.equal((await row.getByTestId('item-cron').textContent())?.trim(), '30 8 * * 1,3,5');
  assert.equal(await row.getByTestId('item-status').getAttribute('data-status'), 'none');
  step('table shows the readable schedule and the mono cron');
  await settle(page);
  await shot(page, 'table-desktop');

  // --- edit: parsed back into the builder; advanced mode shows the backend error
  await row.getByTestId('edit-item').click();
  const edit = page.getByTestId('item-form-sheet');
  await edit.getByRole('heading', { name: 'Editar URL' }).waitFor();
  assert.equal(
    await edit.getByRole('radio', { name: 'Semanal' }).getAttribute('aria-checked'),
    'true',
  );
  const pressed = async (n) =>
    (await edit.getByRole('button', { name: n }).getAttribute('aria-pressed')) === 'true';
  assert.deepEqual(
    await Promise.all(
      ['Segunda-feira', 'Terça-feira', 'Quarta-feira', 'Quinta-feira', 'Sexta-feira'].map(pressed),
    ),
    [true, false, true, false, true],
  );
  assert.equal(await edit.getByLabel('Horário 1').inputValue(), '08:30');
  step('edit parses 30 8 * * 1,3,5 back into the weekly builder');
  await edit.getByRole('radio', { name: 'Avançado' }).click();
  const expr = edit.getByLabel('Expressão cron');
  assert.equal(await expr.inputValue(), '30 8 * * 1,3,5');
  await expr.fill('61 * * * *');
  const backendError = edit.getByTestId('cron-backend-error');
  await backendError.waitFor();
  assert.match((await backendError.textContent()) ?? '', /inválida/i);
  step('advanced: invalid expression shows the backend error');
  await expr.fill('0 9 * * 1-5');
  await edit.getByTestId('cron-summary').waitFor();
  await edit.getByRole('button', { name: 'Cancelar' }).click();
  await edit.waitFor({ state: 'hidden' });

  // --- Rodar Agora: RUNNING spinner -> SUCCESS with scores
  await row.getByTestId('run-now').click();
  await row.getByTestId('item-status').and(page.locator('[data-status=RUNNING]')).waitFor();
  await page.getByText('Coleta iniciada').waitFor();
  assert.equal(await row.getByTestId('run-now').isDisabled(), true);
  await settle(page);
  await shot(page, 'running');
  step('run now: RUNNING state, button disabled');
  await page
    .getByTestId('items-table')
    .locator('[data-testid=item-status][data-status=SUCCESS]')
    .waitFor({ timeout: 45000 });
  await page.getByText(/Coleta de "Home T13" concluída/).waitFor();
  const mobile = await row.getByTestId('score-mobile').getByRole('img').getAttribute('aria-label');
  const desktop = await row
    .getByTestId('score-desktop')
    .getByRole('img')
    .getAttribute('aria-label');
  assert.match(mobile, /^Performance \d+$/);
  assert.match(desktop, /^Performance \d+$/);
  step(`run finished: SUCCESS, ${mobile}, ${desktop}`);

  // --- overview reflects the new run
  await page.getByRole('tab', { name: 'Visão Geral' }).click();
  await page.getByTestId('overview-content').waitFor();
  assert.notEqual(await page.getByTestId('overview-content').getAttribute('data-runs'), '0');
  assert.equal(await page.getByTestId('score-gauge').count(), 4);
  step('overview tab shows the new run');
  await page.getByRole('tab', { name: 'Itens' }).click();
  await row.waitFor();

  // --- pause toggle (optimistic + persisted)
  const sw = row.getByTestId('item-active-switch');
  assert.equal(await sw.getAttribute('aria-checked'), 'true');
  await sw.click();
  await page.waitForFunction(
    () =>
      document
        .querySelector('[data-testid=items-table] [data-testid=item-active-switch]')
        ?.getAttribute('aria-checked') === 'false',
  );
  await row.getByText('Pausado').waitFor();
  await page.reload();
  await row.waitFor();
  assert.equal(await row.getByTestId('item-active-switch').getAttribute('aria-checked'), 'false');
  step('pause toggle persisted ("Pausado")');
  await row.getByTestId('item-active-switch').click();
  await row.getByTestId('item-next-run').waitFor();
  step('re-activated, next run shown');

  // --- history drawer with opportunities
  await row.getByTestId('open-history').click();
  const drawer = page.getByTestId('history-drawer');
  await drawer.getByTestId('runs-table').waitFor();
  assert.equal(await drawer.getByTestId('run-row').count(), 2);
  await drawer.getByTestId('opportunity').first().waitFor();
  assert.ok((await drawer.getByTestId('opportunity').count()) >= 1);
  await settle(page);
  await shot(page, 'history-drawer');
  step('history drawer: 2 runs + Lighthouse opportunities');
  await drawer.getByLabel('Estratégia').click();
  await page.getByRole('option', { name: 'Mobile', exact: true }).click();
  await page.waitForFunction(() => document.querySelectorAll('[data-testid=run-row]').length === 1);
  step('history strategy filter');
  await page.waitForTimeout(300);
  await page.keyboard.press('Escape');
  await drawer.waitFor({ state: 'hidden' });

  // --- mobile cards, no overflow
  const m = await browser.newContext({
    viewport: { width: 390, height: 844 },
    reducedMotion: 'reduce',
  });
  await m.addCookies(await ctx.cookies());
  const mp = await m.newPage();
  watchConsole(mp, consoleProblems);
  await mp.goto(`${P}?tab=items`);
  await mp.getByTestId('items-cards').getByTestId('item-card').waitFor();
  assert.equal(await mp.getByTestId('items-table').isVisible(), false);
  const overflow = await mp.evaluate(
    () => document.documentElement.scrollWidth - window.innerWidth,
  );
  assert.ok(overflow <= 0, `no horizontal overflow at 390px (${overflow})`);
  await settle(mp);
  await shot(mp, 'mobile-cards');
  await mp.getByTestId('items-cards').getByTestId('edit-item').click();
  await mp.getByTestId('item-form-sheet').waitFor();
  await mp.getByTestId('cron-summary').waitFor();
  const formOverflow = await mp.evaluate(
    () => document.documentElement.scrollWidth - window.innerWidth,
  );
  assert.ok(formOverflow <= 0, `form without overflow at 390px (${formOverflow})`);
  await settle(mp);
  await shot(mp, 'mobile-form');
  await m.close();
  step('mobile 390px: cards, no overflow');

  // --- dark
  const d = await browser.newContext({
    viewport: { width: 1280, height: 900 },
    reducedMotion: 'reduce',
    colorScheme: 'dark',
  });
  await d.addCookies(await ctx.cookies());
  const dp = await d.newPage();
  watchConsole(dp, consoleProblems);
  await dp.goto(`${P}?tab=items`);
  await dp.getByTestId('items-table').getByTestId('item-row').waitFor();
  await settle(dp);
  await shot(dp, 'dark');
  await dp.getByTestId('items-table').getByTestId('open-history').click();
  await dp.getByTestId('opportunity').first().waitFor();
  await settle(dp);
  await shot(dp, 'dark-history');
  await d.close();
  step('dark theme screenshots');

  // --- delete with confirmation
  await page.reload();
  await row.waitFor();
  await row.getByTestId('delete-item').click();
  const dlg = page.getByTestId('delete-dialog');
  await dlg.waitFor();
  await dlg.getByRole('button', { name: 'Cancelar' }).click();
  await dlg.waitFor({ state: 'hidden' });
  assert.equal(await row.count(), 1, 'cancel keeps the item');
  await row.getByTestId('delete-item').click();
  await page.getByTestId('confirm-delete').click();
  await page.getByTestId('items-empty').waitFor();
  step('delete: confirm dialog, item removed, empty state back');

  // --- run B while A is RUNNING: no false "concluída" toast, each item toasts once when really done
  for (const [label, path] of [
    ['Alfa T13', 'alfa'],
    ['Beta T13', 'beta'],
  ]) {
    const r = await ctx.request.post(`${API}/api/projects/${slug}/items`, {
      data: {
        label,
        url: `https://93.184.216.34/${path}`,
        strategy: 'MOBILE',
        cronExpression: '0 3 * * *',
      },
    });
    assert.equal(r.status(), 201, `${label} created`);
  }
  await page.reload();
  const rowOf = (label) =>
    page.getByTestId('items-table').getByTestId('item-row').filter({ hasText: label });
  await rowOf('Alfa T13').getByTestId('run-now').click();
  await rowOf('Alfa T13').locator('[data-status=RUNNING]').first().waitFor();
  await rowOf('Beta T13').getByTestId('run-now').click();
  await rowOf('Beta T13').locator('[data-testid=item-status][data-status=RUNNING]').waitFor();
  assert.equal(
    await page.getByText('Coleta de "Beta T13" concluída').count(),
    0,
    'no early finish toast',
  );
  await page.getByText('Coleta de "Alfa T13" concluída').waitFor({ timeout: 45000 });
  await page.getByText('Coleta de "Beta T13" concluída').waitFor({ timeout: 45000 });
  for (const l of ['Alfa T13', 'Beta T13']) {
    await rowOf(l).locator('[data-testid=item-status][data-status=SUCCESS]').waitFor();
  }
  step('concurrent runs: no false finish toast, both finish with SUCCESS');

  assert.deepEqual(consoleProblems, [], `console problems:\n${consoleProblems.join('\n')}`);
  step('no console errors');
} finally {
  if (ctx && slug) {
    await ctx.request.delete(`${API}/api/projects/${slug}`).catch(() => {});
  }
  await browser.close();
}
console.log('smoke-t13: all good');
