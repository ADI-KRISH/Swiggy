// Seeds the sample catalogue, rescue partners and a permanent demo organiser with a planned fest event.
process.env.TZ = 'Asia/Kolkata';
import { fileURLToPath } from 'node:url';
import { RESTAURANTS, RESCUE_PARTNERS } from '@eventmode/engine';
import { createDb } from '../src/db.js';
import { migrate } from './migrate.js';
import { upsertCatalog } from '../src/modules/catalog/repo.js';
import { ensureSeedDemo } from '../src/modules/auth/service.js';

export async function seed(sql, { demo = true } = {}) {
  await upsertCatalog(sql, RESTAURANTS, RESCUE_PARTNERS);
  if (demo) await ensureSeedDemo({ sql, now: () => new Date() });
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const sql = createDb(process.env.DATABASE_URL);
  await migrate(sql);
  await seed(sql);
  console.log(`Seeded ${RESTAURANTS.length} kitchens and the demo organiser.`);
  await sql.end();
}
