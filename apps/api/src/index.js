// @ts-check
// All times are Indian local time: the engine reads event dates and slot times as wall-clock time.
process.env.TZ = 'Asia/Kolkata';

import { loadConfig } from './config.js';
import { createDb } from './db.js';
import { buildApp } from './server.js';
import { startSimulator } from './sim/scheduler.js';

const config = loadConfig();
const sql = createDb(config.DATABASE_URL);
const app = await buildApp({ config, sql });
const sim = config.simEnabled ? startSimulator(app.ctx, app.log) : null;

const shutdown = async signal => {
  app.log.info({ signal }, 'shutting down');
  sim?.stop();
  await app.close();
  await sql.end({ timeout: 5 });
  process.exit(0);
};
process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);

await app.listen({ port: config.PORT, host: '0.0.0.0' });
