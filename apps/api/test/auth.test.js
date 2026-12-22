import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { createTestApp } from './helpers.js';

let t;
before(async () => (t = await createTestApp()));
after(() => t.close());

test('health reports the database', async () => {
  for (const path of ['/health', '/api/health']) {
    const r = await t.call('GET', path);
    assert.equal(r.status, 200);
    assert.deepEqual({ ok: r.body.ok, db: r.body.db }, { ok: true, db: true });
  }
});

test('unknown routes use the error shape', async () => {
  const r = await t.call('GET', '/api/nope');
  assert.equal(r.status, 404);
  assert.equal(r.body.error.code, 'NOT_FOUND');
});

test('signup sets an httpOnly cookie, and /me works with it', async () => {
  const r = await t.call('POST', '/api/auth/signup', {
    body: { email: 'A@Example.com', name: 'Asha', password: 'longenough1' },
  });
  assert.equal(r.status, 201);
  assert.equal(r.body.organiser.email, 'a@example.com');
  const flags = String(r.headers['set-cookie']);
  assert.match(flags, /HttpOnly/i);
  assert.match(flags, /SameSite=Lax/i);
  assert.equal(JSON.stringify(r.body).includes('password'), false);
  const me = await t.call('GET', '/api/auth/me', { cookie: r.cookie });
  assert.equal(me.body.organiser.name, 'Asha');
});

test('signup validation failures: short password, bad email, unknown field', async () => {
  const bad = await t.call('POST', '/api/auth/signup', {
    body: { email: 'b@example.com', name: 'B', password: 'short' },
  });
  assert.equal(bad.status, 400);
  assert.equal(bad.body.error.code, 'VALIDATION_FAILED');
  assert.match(bad.body.error.message, /password/);
  assert.equal(
    (await t.call('POST', '/api/auth/signup', { body: { email: 'nope', name: 'B', password: 'longenough1' } })).status,
    400,
  );
  assert.equal(
    (
      await t.call('POST', '/api/auth/signup', {
        body: { email: 'c@example.com', name: 'C', password: 'longenough1', admin: true },
      })
    ).status,
    400,
  );
});

test('duplicate signup is a conflict', async () => {
  await t.call('POST', '/api/auth/signup', { body: { email: 'dup@example.com', name: 'D', password: 'longenough1' } });
  const r = await t.call('POST', '/api/auth/signup', {
    body: { email: 'DUP@example.com', name: 'D', password: 'longenough1' },
  });
  assert.equal(r.status, 409);
  assert.equal(r.body.error.code, 'CONFLICT');
});

test('login: right password works, wrong password and unknown email are both 401', async () => {
  await t.call('POST', '/api/auth/signup', { body: { email: 'l@example.com', name: 'L', password: 'longenough1' } });
  const ok = await t.call('POST', '/api/auth/login', { body: { email: 'l@example.com', password: 'longenough1' } });
  assert.equal(ok.status, 200);
  assert.ok(ok.cookie);
  const bad = await t.call('POST', '/api/auth/login', { body: { email: 'l@example.com', password: 'wrongwrong' } });
  const none = await t.call('POST', '/api/auth/login', {
    body: { email: 'nobody@example.com', password: 'wrongwrong' },
  });
  assert.equal(bad.status, 401);
  assert.equal(none.status, 401);
  assert.equal(bad.body.error.message, none.body.error.message);
});

test('protected routes need a session; logout clears it', async () => {
  assert.equal((await t.call('GET', '/api/auth/me')).status, 401);
  assert.equal((await t.call('GET', '/api/events')).body.error.code, 'UNAUTHENTICATED');
  assert.equal((await t.call('GET', '/api/auth/me', { cookie: 'em_token=garbage' })).status, 401);
  const c = await t.organiser();
  const out = await t.call('POST', '/api/auth/logout', { cookie: c });
  assert.equal(out.status, 204);
  assert.match(String(out.headers['set-cookie']), /em_token=;/);
});

test('demo login gives a ready event with a plan, and each call is a separate organiser', async () => {
  const a = await t.call('POST', '/api/auth/demo');
  const b = await t.call('POST', '/api/auth/demo');
  assert.equal(a.status, 201);
  assert.equal(a.body.sample, true);
  assert.notEqual(a.body.organiser.id, b.body.organiser.id);
  const plan = await t.call('GET', `/api/events/${a.body.event.id}/plan`, { cookie: a.cookie });
  assert.equal(plan.status, 200);
  assert.ok(plan.body.plan.totals.meals > 1000);
  // the second demo user cannot see the first one's event
  assert.equal((await t.call('GET', `/api/events/${a.body.event.id}`, { cookie: b.cookie })).status, 404);
});

test('live demo RSVPs survive cleanup and conversion to a permanent login', async () => {
  const demo = await t.call('POST', '/api/auth/demo');
  const cookie = demo.cookie;
  const base = '/api/events/' + demo.body.event.id;
  const link = await t.call('POST', base + '/rsvp-links', { cookie });
  const url = '/api/rsvp/' + link.body.token;
  const answer = { name: 'Test', diet: 'veg', noAllergies: true, attend: { lunch: true } };
  assert.equal((await t.call('POST', url, { body: answer })).status, 201);
  const empty = await t.call('POST', '/api/auth/demo');
  await t.sql`UPDATE organisers SET created_at = '2026-12-15' WHERE id IN (${demo.body.organiser.id},${empty.body.organiser.id})`;
  assert.equal((await t.call('POST', '/api/auth/demo')).status, 201);
  assert.equal((await t.call('GET', '/api/auth/me', { cookie: empty.cookie })).status, 401);
  assert.equal((await t.call('GET', base + '/responses', { cookie })).body.responses.length, 1);
  const body = { name: 'Organiser', email: 'keep@example.org', password: 'test-password' };
  assert.equal((await t.call('POST', '/api/auth/keep-demo', { body })).status, 401);
  const saved = await t.call('POST', '/api/auth/keep-demo', { cookie, body });
  assert.equal(saved.body.organiser.id, demo.body.organiser.id);
  assert.equal((await t.call('POST', '/api/auth/keep-demo', { cookie, body })).status, 409);
  assert.equal((await t.call('POST', url, { body: answer })).status, 201);
  const login = await t.call('POST', '/api/auth/login', { body: { email: body.email, password: body.password } });
  const rows = await t.call('GET', base + '/responses', { cookie: login.cookie });
  assert.equal(rows.body.responses.length, 2);
});

test('auth endpoints are rate limited', async () => {
  const limited = await createTestApp({ RATE_AUTH_MAX: '3' });
  try {
    const codes = [];
    for (let i = 0; i < 5; i++)
      codes.push(
        (await limited.call('POST', '/api/auth/login', { body: { email: 'x@example.com', password: 'whatever12' } }))
          .status,
      );
    assert.deepEqual(codes.slice(0, 3), [401, 401, 401]);
    assert.equal(codes[4], 429);
    const r = await limited.call('POST', '/api/auth/login', {
      body: { email: 'x@example.com', password: 'whatever12' },
    });
    assert.equal(r.body.error.code, 'RATE_LIMITED');
  } finally {
    await limited.close();
  }
});
