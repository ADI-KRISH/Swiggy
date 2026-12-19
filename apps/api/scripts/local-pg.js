// Starts a real PostgreSQL for local development when Docker is not available.
// `npm run db:local -w apps/api` keeps it running; stop it with Ctrl+C.
import EmbeddedPostgres from 'embedded-postgres';
import { existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const dir = fileURLToPath(new URL('../../../.pgdata', import.meta.url));
const pg = new EmbeddedPostgres({
  databaseDir: dir,
  user: 'eventmode',
  password: 'eventmode',
  port: Number(process.env.PGPORT) || 5432,
  persistent: true,
  initdbFlags: ['--encoding=UTF8'],
});
const fresh = !existsSync(dir);
if (fresh) await pg.initialise();
await pg.start();
if (fresh) {
  await pg.createDatabase('eventmode');
  await pg.createDatabase('eventmode_test');
}
console.log('Postgres ready on port', process.env.PGPORT || 5432);
const stop = async () => {
  await pg.stop();
  process.exit(0);
};
process.on('SIGINT', stop);
process.on('SIGTERM', stop);
