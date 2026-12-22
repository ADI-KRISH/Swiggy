import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { createTestApp } from './helpers.js';

let t;
// Each test books its own day: kitchens have limited capacity per day, shared by every event on it.
let dayNo = 0;
const nextDay = () => `2027-02-${String(++dayNo).padStart(2, '0')}`;
before(async () => (t = await createTestApp()));
after(() => t.close());

const count = async (sql, table, where = sql``) =>
  (await sql`SELECT count(*)::int AS n FROM ${sql(table)} ${where}`)[0].n;

test('confirm writes orders, items and deliveries that match the plan', async () => {
  const c = await t.organiser();
  const ev = await t.preset(c, 'fest', { date: nextDay() });
  const plan = await t.plan(c, ev.id);
  const r = await t.confirm(c, ev.id, plan.version);
  assert.equal(r.status, 201);
  assert.equal(r.body.orders.length, plan.plan.orders.length);
  assert.equal(r.body.simulated, true);
  assert.match(r.body.orders[0].code, /^EM-[0-9A-F]{4}-1$/);
  assert.ok(r.body.orders.every(o => o.status === 'confirmed' && o.deliveries.length >= 1));
  const total = r.body.orders.reduce((s, o) => s + o.total, 0);
  assert.equal(total, plan.plan.totals.total);
  for (const o of r.body.orders) {
    assert.equal(
      o.items.reduce((s, i) => s + i.qty, 0),
      o.qty,
    );
    assert.equal(
      o.deliveries.reduce((s, d) => s + d.meals, 0),
      o.qty,
    );
  }
  assert.equal((await t.call('GET', `/api/events/${ev.id}`, { cookie: c })).body.status, 'confirmed');
  const list = await t.call('GET', `/api/events/${ev.id}/orders`, { cookie: c });
  assert.equal(list.body.orders.length, r.body.orders.length);
});

test('confirm needs an Idempotency-Key and a plan version', async () => {
  const c = await t.organiser();
  const ev = await t.preset(c, 'seminar', { date: nextDay() });
  const plan = await t.plan(c, ev.id);
  const noKey = await t.call('POST', `/api/events/${ev.id}/orders/confirm`, {
    cookie: c,
    body: { planVersion: plan.version },
  });
  assert.equal(noKey.status, 400);
  assert.match(noKey.body.error.message, /Idempotency-Key/);
  const noVersion = await t.call('POST', `/api/events/${ev.id}/orders/confirm`, {
    cookie: c,
    body: {},
    headers: { 'idempotency-key': 'abcdefgh-1' },
  });
  assert.equal(noVersion.status, 400);
  assert.equal(await count(t.sql, 'orders', t.sql`WHERE event_id = ${ev.id}`), 0);
});

test('retrying with the same key returns the stored response and creates nothing twice', async () => {
  const c = await t.organiser();
  const ev = await t.preset(c, 'seminar', { date: nextDay() });
  const plan = await t.plan(c, ev.id);
  const first = await t.confirm(c, ev.id, plan.version, 'retry-key-0001');
  const again = await t.confirm(c, ev.id, plan.version, 'retry-key-0001');
  assert.equal(first.status, 201);
  assert.equal(again.status, 200);
  assert.deepEqual(again.body, first.body);
  assert.equal(await count(t.sql, 'orders', t.sql`WHERE event_id = ${ev.id}`), first.body.orders.length);
  const fresh = await t.confirm(c, ev.id, plan.version, 'another-key-0002');
  assert.equal(fresh.status, 409, 'a new key cannot confirm an already confirmed event');
  assert.equal(fresh.body.error.code, 'CONFLICT');
  const other = await t.organiser();
  const mine = await t.preset(other, 'seminar', { date: nextDay() });
  const p2 = await t.plan(other, mine.id);
  assert.equal((await t.confirm(other, mine.id, p2.version, 'retry-key-0001')).status, 201, 'keys are per organiser');
});

test('an old plan version, or a plan that is stale, is PLAN_OUT_OF_DATE', async () => {
  const c = await t.organiser();
  const ev = await t.preset(c, 'seminar', { date: nextDay() });
  const v1 = await t.plan(c, ev.id);
  await t.plan(c, ev.id);
  const old = await t.confirm(c, ev.id, v1.version);
  assert.equal(old.status, 409);
  assert.equal(old.body.error.code, 'PLAN_OUT_OF_DATE');
  await t.call('PATCH', `/api/events/${ev.id}`, { cookie: c, body: { headcount: 90 } });
  const stale = await t.confirm(c, ev.id, 2);
  assert.equal(stale.body.error.code, 'PLAN_OUT_OF_DATE');
  const none = await t.preset(c, 'seminar', { date: nextDay() });
  assert.equal((await t.confirm(c, none.id, 1)).body.error.code, 'PLAN_OUT_OF_DATE');
});

test('kitchens that need notice drop out by confirm time: new plan comes back with PLAN_OUT_OF_DATE', async () => {
  const c = await t.organiser();
  const ev = await t.preset(c, 'fest', { date: '2026-12-24' });
  const plan = await t.plan(c, ev.id);
  t.clock.at = new Date('2026-12-23T23:00:00+05:30');
  try {
    const r = await t.confirm(c, ev.id, plan.version);
    assert.equal(r.status, 409);
    assert.equal(r.body.error.code, 'PLAN_OUT_OF_DATE');
    const fresh = r.body.error.details.plan;
    assert.equal(fresh.version, plan.version + 1);
    assert.ok(fresh.plan.totals.meals < plan.plan.totals.meals);
    assert.equal((await t.call('GET', `/api/events/${ev.id}/plan`, { cookie: c })).body.version, fresh.version);
    assert.equal(await count(t.sql, 'orders', t.sql`WHERE event_id = ${ev.id}`), 0);
    // The new plan has meals with no kitchen, so confirming it is refused until the organiser changes something.
    const second = await t.confirm(c, ev.id, fresh.version);
    assert.equal(second.status, 409);
    assert.equal(second.body.error.code, 'CONFLICT');
  } finally {
    t.clock.at = new Date('2026-12-19T10:00:00+05:30');
  }
});

test('confirming is all or nothing: a failure part-way leaves no orders behind', async () => {
  const c = await t.organiser();
  const ev = await t.preset(c, 'hackathon', { date: nextDay() });
  const plan = await t.plan(c, ev.id);
  await t.sql.unsafe(
    `CREATE FUNCTION boom() RETURNS trigger AS $$ BEGIN RAISE EXCEPTION 'boom'; END $$ LANGUAGE plpgsql`,
  );
  await t.sql.unsafe(`CREATE TRIGGER boom_trigger BEFORE INSERT ON deliveries FOR EACH ROW EXECUTE FUNCTION boom()`);
  try {
    const r = await t.confirm(c, ev.id, plan.version, 'atomic-key-0001');
    assert.equal(r.status, 500);
    assert.equal(r.body.error.code, 'INTERNAL');
    assert.ok(!JSON.stringify(r.body).includes('boom'), 'no internals leak');
    assert.equal(await count(t.sql, 'orders', t.sql`WHERE event_id = ${ev.id}`), 0);
    assert.equal(
      (
        await t.sql`SELECT count(*)::int AS n FROM order_items i JOIN orders o ON o.id = i.order_id WHERE o.event_id = ${ev.id}`
      )[0].n,
      0,
    );
    assert.equal(await count(t.sql, 'idempotency', t.sql`WHERE key LIKE '%atomic-key-0001'`), 0);
    assert.equal((await t.call('GET', `/api/events/${ev.id}`, { cookie: c })).body.status, 'planned');
  } finally {
    await t.sql.unsafe('DROP TRIGGER boom_trigger ON deliveries');
    await t.sql.unsafe('DROP FUNCTION boom()');
  }
  assert.equal(
    (await t.confirm(c, ev.id, plan.version, 'atomic-key-0001')).status,
    201,
    'the same key works once the fault is gone',
  );
});

test('orders can be cancelled only before the first dispatch', async () => {
  const c = await t.organiser();
  const ev = await t.preset(c, 'seminar', { date: nextDay() });
  assert.equal(
    (await t.call('POST', `/api/events/${ev.id}/orders/cancel`, { cookie: c })).status,
    409,
    'nothing to cancel yet',
  );
  const plan = await t.plan(c, ev.id);
  const done = await t.confirm(c, ev.id, plan.version);
  const first = Math.min(...done.body.orders.flatMap(o => o.deliveries.map(d => Date.parse(d.dispatchAt))));
  await t.call('POST', `/api/events/${ev.id}/sim/clock`, {
    cookie: c,
    body: { at: new Date(first + 60000).toISOString() },
  });
  const late = await t.call('POST', `/api/events/${ev.id}/orders/cancel`, { cookie: c });
  assert.equal(late.status, 409);
  await t.call('POST', `/api/events/${ev.id}/sim/clock`, { cookie: c, body: { at: null } });
  const ok = await t.call('POST', `/api/events/${ev.id}/orders/cancel`, { cookie: c });
  assert.equal(ok.status, 200);
  assert.equal(ok.body.cancelled, done.body.orders.length);
  const after = await t.call('GET', `/api/events/${ev.id}/orders`, { cookie: c });
  assert.ok(
    after.body.orders.every(o => o.status === 'cancelled' && o.deliveries.every(d => d.status === 'cancelled')),
  );
  assert.equal((await t.call('GET', `/api/events/${ev.id}`, { cookie: c })).body.status, 'planned');
  assert.equal((await t.confirm(c, ev.id, plan.version)).status, 201, 'the organiser can confirm again');
});

test('two events on the same day cannot book more meals than a kitchen can cook', async () => {
  const day = '2026-12-27';
  const a = await t.organiser();
  const b = await t.organiser();
  const evA = await t.preset(a, 'fest', { date: day });
  const planA = await t.plan(a, evA.id);
  assert.equal((await t.confirm(a, evA.id, planA.version)).status, 201);
  const evB = await t.preset(b, 'fest', { date: day });
  await t.call('PATCH', `/api/events/${evB.id}`, { cookie: b, body: { headcount: 1500 } });
  const planB = await t.plan(b, evB.id);
  const alone = await t.call('POST', '/api/auth/demo'); // a third, empty organiser on another day for comparison
  assert.equal(alone.status, 201);
  assert.ok(planB.plan.warnings.some(w => w.type === 'unmet') || planB.plan.totals.meals > 0);
  await t.confirm(b, evB.id, planB.version).then(r => assert.ok([201, 409].includes(r.status)));
  const rows = await t.sql`SELECT o.restaurant_id, o.slot, sum(o.qty)::int AS meals, max(r.max_meals_per_slot) AS cap
    FROM orders o JOIN events e ON e.id = o.event_id JOIN restaurants r ON r.id = o.restaurant_id
    WHERE e.event_date = ${day} AND o.status <> 'cancelled' GROUP BY o.restaurant_id, o.slot`;
  assert.ok(rows.length > 0);
  for (const r of rows) assert.ok(r.meals <= r.cap, `${r.restaurant_id} ${r.slot}: ${r.meals} > ${r.cap}`);
  // Event B planned alone would have used more of a kitchen that A already filled.
  const usedByA = (await t.call('GET', `/api/events/${evA.id}/plan`, { cookie: a })).body.plan.assignments;
  const full = usedByA.reduce(
    (m, x) => ({ ...m, [`${x.restaurantId}:${x.slot}`]: (m[`${x.restaurantId}:${x.slot}`] || 0) + x.qty }),
    {},
  );
  const bUse = planB.plan.assignments.reduce(
    (m, x) => ({ ...m, [`${x.restaurantId}:${x.slot}`]: (m[`${x.restaurantId}:${x.slot}`] || 0) + x.qty }),
    {},
  );
  for (const [k, v] of Object.entries(bUse)) {
    const cap = (await t.sql`SELECT max_meals_per_slot AS m FROM restaurants WHERE id = ${k.split(':')[0]}`)[0].m;
    assert.ok(v + (full[k] || 0) <= cap, `${k}: ${v} + ${full[k] || 0} > ${cap}`);
  }
});

test('demo organisers do not use up each other’s kitchen capacity, but real organisers still share it', async () => {
  const date = nextDay();
  const unmet = p => p.plan.warnings.filter(w => w.type === 'unmet').length;
  const demo = async () => {
    const cookie = (await t.call('POST', '/api/auth/demo')).cookie;
    const ev = await t.preset(cookie, 'fest', { date });
    return { cookie, ev };
  };
  const a = await demo();
  assert.equal((await t.confirm(a.cookie, a.ev.id, (await t.plan(a.cookie, a.ev.id)).version)).status, 201);
  const b = await demo();
  assert.equal(unmet(await t.plan(b.cookie, b.ev.id)), 0, 'a second demo user still gets a full plan');

  const r1 = await t.organiser();
  const e1 = await t.preset(r1, 'fest', { date });
  assert.equal(unmet(await t.plan(r1, e1.id)), 0, 'real organisers are not blocked by demo orders');
  assert.equal((await t.confirm(r1, e1.id, (await t.plan(r1, e1.id)).version)).status, 201);
  const r2 = await t.organiser();
  const e2 = await t.preset(r2, 'fest', { date });
  assert.ok(unmet(await t.plan(r2, e2.id)) > 0, 'real organisers still share capacity with each other');
});
