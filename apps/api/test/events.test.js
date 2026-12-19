import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { createTestApp } from './helpers.js';

let t;
before(async () => (t = await createTestApp()));
after(() => t.close());

const form = (over = {}) => ({
  name: 'Robotics meet',
  type: 'Seminar',
  date: '2026-12-30',
  headcount: 80,
  turnoutPct: 90,
  budget: 20000,
  slots: ['lunch'],
  diet: { veg: 60, nonveg: 40 },
  allergies: [{ allergen: 'peanut', count: 3 }],
  club: 5000,
  sponsor: 5000,
  ...over,
});

test('catalog and presets are public and labelled as sample data', async () => {
  const c = await t.call('GET', '/api/catalog/restaurants');
  assert.equal(c.status, 200);
  assert.equal(c.body.sample, true);
  assert.equal(c.body.restaurants.length, 6);
  const lunchVegan = await t.call('GET', '/api/catalog/restaurants?slot=lunch&diet=vegan');
  assert.ok(lunchVegan.body.restaurants.every(r => r.packages.every(p => p.slot === 'lunch' && p.diet === 'vegan')));
  const eco = await t.call('GET', '/api/catalog/restaurants?eco=true');
  assert.ok(eco.body.restaurants.every(r => r.ecoPackaging));
  assert.equal((await t.call('GET', '/api/catalog/restaurants?slot=brunch')).status, 400);
  const p = await t.call('GET', '/api/presets');
  assert.ok(p.body.presets.fest && p.body.slots.length === 5 && p.body.sample);
});

test('create from a preset and from form fields', async () => {
  const c = await t.organiser();
  const fest = await t.preset(c, 'fest');
  assert.equal(fest.headcount, 800);
  assert.equal(fest.status, 'draft');
  assert.match(fest.date, /^2026-12-24$/); // clock is 19 Dec; presets are 5 days out
  const made = await t.call('POST', '/api/events', { cookie: c, body: form() });
  assert.equal(made.status, 201);
  assert.equal(made.body.diet.jain, 0);
  assert.deepEqual(made.body.allergies, [{ allergen: 'peanut', count: 3, diet: 'veg' }]);
  const list = await t.call('GET', '/api/events', { cookie: c });
  assert.equal(list.body.events.length, 2);
});

test('validation failures use the error shape', async () => {
  const c = await t.organiser();
  const zero = await t.call('POST', '/api/events', { cookie: c, body: form({ headcount: 0 }) });
  assert.equal(zero.status, 400);
  assert.equal(zero.body.error.code, 'VALIDATION_FAILED');
  assert.match(zero.body.error.message, /headcount must be at least 1/);
  for (const bad of [
    form({ headcount: 20001 }),
    form({ slots: [] }),
    form({ slots: ['brunch'] }),
    form({ diet: { veg: 0 } }),
    form({ date: '25/12/2026' }),
    form({ date: '2026-13-45' }),
    form({ allergies: Array(21).fill({ allergen: 'peanut', count: 1 }) }),
    form({ allergies: [{ allergen: 'kryptonite', count: 1 }] }),
    form({ surprise: 1 }),
    form({ slotTurnout: { dinner: 50 } }),
  ]) {
    const r = await t.call('POST', '/api/events', { cookie: c, body: bad });
    assert.equal(r.status, 400, JSON.stringify(bad).slice(0, 80));
  }
  assert.equal((await t.call('POST', '/api/events', { cookie: c, body: { preset: 'nope' } })).status, 400);
  assert.equal((await t.call('GET', '/api/events/not-a-uuid', { cookie: c })).status, 400);
});

test('organisers only see their own events (404, not 403)', async () => {
  const a = await t.organiser();
  const b = await t.organiser();
  const ev = await t.preset(a, 'seminar');
  for (const [m, u] of [
    ['GET', ''],
    ['PATCH', ''],
    ['DELETE', ''],
    ['POST', '/plan'],
    ['GET', '/orders'],
    ['GET', '/budget'],
    ['POST', '/rsvp-links'],
  ]) {
    const r = await t.call(m, `/api/events/${ev.id}${u}`, {
      cookie: b,
      body: m === 'PATCH' ? { budget: 1 } : undefined,
    });
    assert.equal(r.status, 404, `${m} ${u}`);
  }
  assert.equal((await t.call('GET', '/api/events', { cookie: b })).body.events.length, 0);
});

test('PATCH changes only the fields sent; DELETE removes the event', async () => {
  const c = await t.organiser();
  const ev = await t.preset(c, 'hackathon');
  const r = await t.call('PATCH', `/api/events/${ev.id}`, { cookie: c, body: { headcount: 200 } });
  assert.equal(r.status, 200);
  assert.equal(r.body.headcount, 200);
  assert.equal(r.body.budget, ev.budget);
  assert.deepEqual(r.body.slots, ev.slots);
  assert.equal(r.body.allergies.length, 1);
  assert.equal((await t.call('PATCH', `/api/events/${ev.id}`, { cookie: c, body: {} })).status, 400);
  assert.equal((await t.call('PATCH', `/api/events/${ev.id}`, { cookie: c, body: { status: 'done' } })).status, 400);
  assert.equal((await t.call('DELETE', `/api/events/${ev.id}`, { cookie: c })).status, 204);
  assert.equal((await t.call('GET', `/api/events/${ev.id}`, { cookie: c })).status, 404);
});

test('leaving a kitchen out and bringing it back', async () => {
  const c = await t.organiser();
  const ev = await t.preset(c, 'fest');
  const out = await t.call('POST', `/api/events/${ev.id}/exclusions/r1`, { cookie: c });
  assert.deepEqual(out.body.excluded, ['r1']);
  const plan = await t.plan(c, ev.id);
  assert.ok(plan.plan.orders.every(o => o.restaurantId !== 'r1'));
  const back = await t.call('DELETE', `/api/events/${ev.id}/exclusions/r1`, { cookie: c });
  assert.deepEqual(back.body.excluded, []);
  assert.equal((await t.call('POST', `/api/events/${ev.id}/exclusions/zzz`, { cookie: c })).status, 404);
});
test('meal passes, live counts and emergency orders are private and revision checked', async () => {
  const cookie = await t.organiser();
  const event = await t.call('POST', '/api/events', { cookie, body: form() });
  const path = '/api/events/' + event.body.id + '/operations';
  const send = body => t.call('POST', path, { cookie, body });
  assert.equal((await t.call('GET', path, { cookie: await t.organiser() })).status, 404);
  const issued = await send({ type: 'issue', number: 1, revision: 0 });
  assert.equal(issued.status, 200, JSON.stringify(issued.body));
  const collect = { type: 'collect', slot: 'lunch', code: issued.body.passes[1], revision: 1 };
  assert.equal((await send(collect)).status, 200);
  assert.equal((await send(collect)).status, 409);
  assert.equal((await send({ ...collect, revision: 2 })).status, 400);
  await send({ type: 'arrivals', slot: 'lunch', qty: 90, revision: 2 });
  await send({ type: 'refill', slot: 'lunch', qty: 10, revision: 3 });
  await send({ type: 'supply', cart: [2, 0, 0, 0, 0, 0], revision: 4 });
  const { body } = await t.call('GET', path, { cookie });
  assert.deepEqual(body.meals.lunch, { arrivals: 90, served: ['1'], extra: 10 });
  assert.equal(body.purchases[0].total, 240);
});
