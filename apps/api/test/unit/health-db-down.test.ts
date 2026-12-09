import { describe, expect, it } from 'vitest';

// The database is really unreachable here, no mock: spying on the Prisma 7 client (a Proxy) cannot
// be undone and broke every later `$queryRaw` of the file. Prisma is created on import with this URL.
process.env.DATABASE_URL = 'postgresql://u:p@127.0.0.1:1/vitalspulse';

describe('GET /health without a database', () => {
  it('answers 503 with the error shape', async () => {
    const { buildApp } = await import('../../src/app.js');
    const app = await buildApp({ logger: false });
    try {
      const res = await app.inject({ method: 'GET', url: '/health' });
      expect(res.statusCode).toBe(503);
      expect(res.json()).toEqual({ error: 'Banco de dados indisponível' });
    } finally {
      await app.close();
    }
  });
});
