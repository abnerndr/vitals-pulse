// Tiny local stand-in for Google PageSpeed Insights (used by smoke-t13). Answers every request
// with apps/api/test/fixtures/psi-mobile.json after PSI_MOCK_DELAY_MS (default 2000).
// Usage: node scripts/psi-mock.mjs  (PORT default 4010); point the API at it with
//   PSI_API_BASE_URL=http://localhost:4010/psi
import { createServer } from 'node:http';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const body = readFileSync(
  fileURLToPath(new URL('../../api/test/fixtures/psi-mobile.json', import.meta.url)),
);
const delay = Number(process.env.PSI_MOCK_DELAY_MS ?? 2000);
const port = Number(process.env.PORT ?? 4010);

createServer((req, res) => {
  console.log(`psi-mock ${req.method} ${req.url?.slice(0, 120)}`);
  setTimeout(() => {
    res.writeHead(200, { 'content-type': 'application/json' });
    res.end(body);
  }, delay);
}).listen(port, () => console.log(`psi-mock listening on :${port}`));
