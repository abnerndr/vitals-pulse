import 'dotenv/config';
import { buildApp } from './app.js';
import { loadEnv } from './config/env.js';
import { runItem } from './services/pagespeed/runner.js';
import { createScheduler, sweepStaleRunning } from './services/scheduler.js';

const env = loadEnv();
// `app` is assigned right below; the logger is only called after that.
const scheduler = createScheduler({
  runItem,
  logger: { info: (m) => app.log.info(m), error: (m) => app.log.error(m) },
});
const app = await buildApp({ env, scheduler });

try {
  const swept = await sweepStaleRunning();
  if (swept > 0) app.log.warn(`boot sweep: ${swept} item(s) left RUNNING marked as ERROR`);
  await scheduler.start();
  await app.listen({ port: env.PORT, host: '0.0.0.0' });
} catch (err) {
  app.log.error(err);
  process.exit(1);
}

for (const signal of ['SIGINT', 'SIGTERM'] as const) {
  process.on(signal, () => {
    void app.close().then(() => process.exit(0));
  });
}
