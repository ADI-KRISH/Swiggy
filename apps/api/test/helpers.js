// Test helpers: a fresh schema per test file, a settable clock and small request shortcuts.
process.env.TZ = 'Asia/Kolkata';

import { RESTAURANTS, RESCUE_PARTNERS } from '@eventmode/engine';
import { loadConfig } from '../src/config.js';
import { createDb } from '../src/db.js';
import { buildApp } from '../src/server.js';
import { migrate } from '../scripts/migrate.js';
import { upsertCatalog } from '../src/modules/catalog/repo.js';

const TEST_URL = process.env.TEST_DATABASE_URL || 'postgres://eventmode:eventmode@localhost:5432/eventmode_test';
const SECRET = 'test-secret-test-secret-test-secret-123';

export async function createTestApp(env = {}) {
  const config = loadConfig({
    DATABASE_URL: TEST_URL,
    JWT_SECRET: SECRET,
    NODE_ENV: 'test',
    SIM_ENABLED: 'true',
    RATE_AUTH_MAX: '1000',
    RATE_RSVP_MAX: '1000',
    LOG_LEVEL: 'silent',
    ...env,
  });
  const sql = createDb(TEST_URL, { max: 5 });
  await sql`DROP SCHEMA public CASCADE`;
  await sql`CREATE SCHEMA public`;
  await migrate(sql, () => {});
  await upsertCatalog(sql, RESTAURANTS, RESCUE_PARTNERS);

  // The clock tests can move. Default: 19 Dec 2026, 10:00 IST.
  const clock = { at: new Date('2026-12-19T10:00:00+05:30') };
  const app = await buildApp({ config, sql, now: () => new Date(clock.at), logger: false });
  await app.ready();

  let n = 0;
  const api = {
    app,
    sql,
    clock,
    async close() {
      await app.close();
      await sql.end({ timeout: 2 });
    },
    /** Sends a request; returns { status, body, headers, cookie }. */
    async call(method, url, { body, cookie, headers = {} } = {}) {
      const res = await app.inject({
        method,
        url,
        payload: body,
        headers: { ...(cookie ? { cookie } : {}), ...headers },
      });
      const set = res.headers['set-cookie'];
      const raw = Array.isArray(set) ? set[0] : set;
      let parsed = null;
      try {
        parsed = res.body ? JSON.parse(res.body) : null;
      } catch {
        parsed = res.body;
      }
      return {
        status: res.statusCode,
        body: parsed,
        headers: res.headers,
        cookie: raw ? raw.split(';')[0] : undefined,
        text: res.body,
      };
    },
    /** A signed-in organiser: returns the cookie to pass to call(). */
    async organiser(name = 'Org') {
      const email = `org${++n}-${Math.random().toString(36).slice(2, 8)}@example.com`;
      const r = await api.call('POST', '/api/auth/signup', { body: { email, name, password: 'password123' } });
      if (r.status !== 201) throw new Error(`signup failed: ${r.text}`);
      return r.cookie;
    },
    async preset(cookie, preset = 'fest', extra = {}) {
      const r = await api.call('POST', '/api/events', { cookie, body: { preset, ...extra } });
      if (r.status !== 201) throw new Error(`create failed: ${r.text}`);
      return r.body;
    },
    async plan(cookie, id) {
      const r = await api.call('POST', `/api/events/${id}/plan`, { cookie });
      if (r.status !== 201) throw new Error(`plan failed: ${r.text}`);
      return r.body;
    },
    async confirm(cookie, id, version, key = `key-${Math.random().toString(36).slice(2)}-0000`) {
      return api.call('POST', `/api/events/${id}/orders/confirm`, {
        cookie,
        body: { planVersion: version },
        headers: { 'idempotency-key': key },
      });
    },
  };
  return api;
}
