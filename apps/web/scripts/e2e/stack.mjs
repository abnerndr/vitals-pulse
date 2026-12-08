// Infrastructure for `pnpm e2e`: fresh database, PSI mock, API and web (production builds), teardown.
import { spawn, spawnSync } from 'node:child_process';
import net from 'node:net';
import { randomBytes } from 'node:crypto';
import { readdirSync, readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import pg from 'pg';
import { startPsiMock } from '../psi-mock.mjs';

const HERE = dirname(fileURLToPath(import.meta.url));
export const ROOT = resolve(HERE, '../../../..');
const num = (v, d) => (v ? Number(v) : d);

export const cfg = {
  apiPort: num(process.env.E2E_API_PORT, 3433),
  webPort: num(process.env.E2E_WEB_PORT, 3400),
  psiPort: num(process.env.E2E_PSI_PORT, 4410),
  pgAdminUrl:
    process.env.E2E_PG_ADMIN_URL ?? 'postgresql://postgres:postgres@localhost:5432/postgres',
  dbName: 'vitalspulse_e2e',
  admin: { name: 'Admin E2E', email: 'admin-e2e@example.com', password: 'e2e-admin-pass-123' },
  jwtSecret: randomBytes(24).toString('hex'),
};
cfg.apiUrl = `http://localhost:${cfg.apiPort}`;
cfg.webUrl = `http://localhost:${cfg.webPort}`;
{
  const u = new URL(cfg.pgAdminUrl);
  u.pathname = `/${cfg.dbName}`;
  cfg.dbUrl = u.toString();
}

const children = [];
let psiMock;
export const apiLog = [];
export const webLog = [];
export const buildLog = { web: '' };

function run(cmd, args, opts = {}) {
  const r = spawnSync(cmd, args, { cwd: ROOT, encoding: 'utf8', ...opts });
  if (r.status !== 0) {
    throw new Error(`${cmd} ${args.join(' ')} failed (${r.status})\n${r.stdout}\n${r.stderr}`);
  }
  return `${r.stdout}${r.stderr}`;
}

/** Drops/creates vitalspulse_e2e and replays every migration.sql (the Prisma CLI is not required). */
export async function prepareDatabase() {
  const admin = new pg.Client({ connectionString: cfg.pgAdminUrl });
  await admin.connect();
  try {
    await admin.query(`DROP DATABASE IF EXISTS ${cfg.dbName} WITH (FORCE)`);
    await admin.query(`CREATE DATABASE ${cfg.dbName}`);
  } finally {
    await admin.end();
  }
  const dir = join(ROOT, 'apps/api/prisma/migrations');
  const folders = readdirSync(dir, { withFileTypes: true })
    .filter((d) => d.isDirectory())
    .map((d) => d.name)
    .sort();
  const db = new pg.Client({ connectionString: cfg.dbUrl });
  await db.connect();
  try {
    for (const f of folders) await db.query(readFileSync(join(dir, f, 'migration.sql'), 'utf8'));
  } finally {
    await db.end();
  }
}

export function build({ skip }) {
  if (skip) return;
  run('pnpm', ['--filter', '@vitalspulse/shared', 'build']);
  run('pnpm', ['--filter', '@vitalspulse/api', 'build']);
  // NEXT_PUBLIC_API_URL is inlined at build time, so the web build is specific to this stack.
  buildLog.web = run('pnpm', ['--filter', '@vitalspulse/web', 'exec', 'next', 'build'], {
    env: { ...process.env, NEXT_PUBLIC_API_URL: cfg.apiUrl, NODE_ENV: 'production' },
  });
}

function spawnService(name, cmd, args, cwd, env, sink) {
  const child = spawn(cmd, args, { cwd, env, stdio: ['ignore', 'pipe', 'pipe'], detached: true });
  const onData = (b) => sink?.push(...b.toString().split('\n').filter(Boolean));
  child.stdout.on('data', onData);
  child.stderr.on('data', onData);
  child.on('exit', (code, sig) => {
    if (!child.killedByUs) sink?.push(`[${name}] exited unexpectedly (code=${code} sig=${sig})`);
  });
  children.push({ name, child });
  return child;
}

export function apiEnv() {
  return {
    ...process.env,
    NODE_ENV: 'development',
    PORT: String(cfg.apiPort),
    DATABASE_URL: cfg.dbUrl,
    JWT_SECRET: cfg.jwtSecret,
    WEB_ORIGIN: cfg.webUrl,
    COOKIE_DOMAIN: '',
    TRUST_PROXY: 'false',
    GOOGLE_PSI_API_KEY: '',
    PSI_API_BASE_URL: `http://localhost:${cfg.psiPort}/psi`,
    PSI_MAX_CONCURRENCY: '2',
    // Collect queue. Same Redis as `docker compose up -d redis`; override with E2E_REDIS_URL.
    REDIS_URL: process.env.E2E_REDIS_URL ?? 'redis://localhost:6379',
    MCP_ALLOWED_ORIGINS: '',
    SEED_ADMIN_NAME: cfg.admin.name,
    SEED_ADMIN_EMAIL: cfg.admin.email,
    SEED_ADMIN_PASSWORD: cfg.admin.password,
  };
}

async function waitFor(url, label, timeoutMs = 60000) {
  const end = Date.now() + timeoutMs;
  let last;
  while (Date.now() < end) {
    try {
      const r = await fetch(url);
      if (r.ok) return;
      last = `HTTP ${r.status}`;
    } catch (e) {
      last = e.message;
    }
    await new Promise((r) => setTimeout(r, 300));
  }
  throw new Error(
    `${label} did not become ready at ${url} (${last})\n${apiLog.slice(-20).join('\n')}`,
  );
}

const portInUse = (port) =>
  new Promise((resolve) => {
    const sock = net.connect({ port, host: '127.0.0.1' });
    sock.once('connect', () => (sock.destroy(), resolve(true)));
    sock.once('error', () => resolve(false));
  });

/** Fails fast when something already listens on a port the suite needs. */
export async function preflightPorts() {
  const busy = [];
  for (const port of [cfg.webPort, cfg.apiPort, cfg.psiPort]) {
    if (await portInUse(port)) busy.push(port);
  }
  if (busy.length) {
    throw new Error(
      `port(s) ${busy.join(', ')} already in use; stop the process or set E2E_WEB_PORT/E2E_API_PORT/E2E_PSI_PORT`,
    );
  }
}

/** Ports are checked first by run.mjs (preflightPorts), before the database/build work. */
export async function startStack() {
  psiMock = await startPsiMock({ port: cfg.psiPort, delay: 1000, quiet: true });
  run('node', ['dist-seed/prisma/seed.js'], { cwd: join(ROOT, 'apps/api'), env: apiEnv() });
  spawnService('api', 'node', ['dist/server.js'], join(ROOT, 'apps/api'), apiEnv(), apiLog);
  await waitFor(`${cfg.apiUrl}/health`, 'API');
  spawnService(
    'web',
    join(ROOT, 'apps/web/node_modules/.bin/next'),
    ['start', '-p', String(cfg.webPort)],
    join(ROOT, 'apps/web'),
    { ...process.env, NODE_ENV: 'production', NEXT_PUBLIC_API_URL: cfg.apiUrl },
    webLog,
  );
  await waitFor(`${cfg.webUrl}/login`, 'web');
  return { psiRequests: psiMock.requests };
}

/** Always safe to call (finally): kills process groups, closes the mock, optionally drops the DB. */
let stopping;
/** Idempotent: concurrent callers (signal handler + the runner's finally) share one teardown. */
export function stopStack(opts) {
  return (stopping ??= doStop(opts));
}

async function doStop({ dropDb = false } = {}) {
  const running = children.splice(0);
  await Promise.all(
    running.map(
      ({ child }) =>
        new Promise((resolve) => {
          child.killedByUs = true;
          const gone = () => child.exitCode !== null || child.signalCode !== null;
          if (gone()) return resolve();
          child.once('exit', resolve);
          const signal = (sig) => {
            try {
              process.kill(-child.pid, sig); // whole process group (pnpm/next spawn children)
            } catch {
              /* already gone */
            }
          };
          signal('SIGTERM');
          setTimeout(() => {
            if (!gone()) signal('SIGKILL');
            setTimeout(resolve, 500); // do not hang if the exit event never arrives
          }, 5000);
        }),
    ),
  );
  await psiMock?.close().catch(() => {});
  psiMock = undefined;
  if (dropDb) {
    const admin = new pg.Client({ connectionString: cfg.pgAdminUrl });
    await admin.connect().catch(() => {});
    await admin.query(`DROP DATABASE IF EXISTS ${cfg.dbName} WITH (FORCE)`).catch(() => {});
    await admin.end().catch(() => {});
  }
}

export async function withDb(fn) {
  const db = new pg.Client({ connectionString: cfg.dbUrl });
  await db.connect();
  try {
    return await fn(db);
  } finally {
    await db.end();
  }
}
