// Tiny local stand-in for Google PageSpeed Insights (used by e2e/run.mjs and smoke-t13). Answers
// every request with apps/api/test/fixtures/psi-mobile.json after PSI_MOCK_DELAY_MS (default 2000),
// stamped with a fresh lighthouseResult.fetchTime like a real analysis, so every sample is a distinct
// answer for the API's cached-answer check and the history shows Google's analysis time.
// Standalone: node scripts/psi-mock.mjs  (PORT default 4010); point the API at it with
//   PSI_API_BASE_URL=http://localhost:4010/psi
import { createServer } from 'node:http';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const fixture = JSON.parse(
  readFileSync(
    fileURLToPath(new URL('../../api/test/fixtures/psi-mobile.json', import.meta.url)),
    'utf8',
  ),
);
const freshBody = () =>
  JSON.stringify({
    ...fixture,
    lighthouseResult: { ...fixture.lighthouseResult, fetchTime: new Date().toISOString() },
  });

/** Starts the mock; resolves with `{ close(), requests }` once it listens. */
export function startPsiMock({ port = 4010, delay = 2000, quiet = false } = {}) {
  const requests = [];
  const server = createServer((req, res) => {
    requests.push(req.url ?? '');
    if (!quiet) console.log(`psi-mock ${req.method} ${req.url?.slice(0, 120)}`);
    setTimeout(() => {
      res.writeHead(200, { 'content-type': 'application/json' });
      res.end(freshBody());
    }, delay);
  });
  return new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(port, () =>
      resolve({
        requests,
        close: () => new Promise((r) => (server.closeAllConnections(), server.close(r))),
      }),
    );
  });
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const port = Number(process.env.PORT ?? 4010);
  await startPsiMock({ port, delay: Number(process.env.PSI_MOCK_DELAY_MS ?? 2000) });
  console.log(`psi-mock listening on :${port}`);
}
