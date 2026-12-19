// Applies apps/api/migrations/*.sql in order, once each.
import { readdir, readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { createDb } from '../src/db.js';

const dir = fileURLToPath(new URL('../migrations/', import.meta.url));

export async function migrate(sql, log = console.log) {
  await sql`CREATE TABLE IF NOT EXISTS _migrations (name text PRIMARY KEY, applied_at timestamptz NOT NULL DEFAULT now())`;
  const done = new Set((await sql`SELECT name FROM _migrations`).map(r => r.name));
  for (const f of (await readdir(dir)).filter(f => f.endsWith('.sql')).sort()) {
    if (done.has(f)) continue;
    await sql.begin(async tx => {
      await tx.unsafe(await readFile(dir + f, 'utf8'));
      await tx`INSERT INTO _migrations (name) VALUES (${f})`;
    });
    log(`applied ${f}`);
  }
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const sql = createDb(process.env.DATABASE_URL);
  await migrate(sql);
  await sql.end();
}
