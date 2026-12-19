import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { RESTAURANTS } from '@eventmode/engine';
import { createTestApp } from './helpers.js';

let t, c, ev;
before(async () => {
  t = await createTestApp();
  c = await t.organiser();
  ev = await t.preset(c, 'fest');
});
after(() => t.close());

test('no plan yet is a 404', async () => {
  const r = await t.call('GET', `/api/events/${ev.id}/plan`, { cookie: c });
  assert.equal(r.status, 404);
});

test('POST /plan stores a version; GET returns the latest, not stale', async () => {
  const p1 = await t.plan(c, ev.id);
  assert.equal(p1.version, 1);
  assert.equal(p1.stale, false);
  assert.ok(p1.plan.totals.meals > 1000);
  assert.equal(p1.sample, true);
  const got = await t.call('GET', `/api/events/${ev.id}/plan`, { cookie: c });
  assert.equal(got.body.version, 1);
  assert.equal(got.body.stale, false);
  assert.equal((await t.call('GET', `/api/events/${ev.id}`, { cookie: c })).body.status, 'planned');
  const p2 = await t.plan(c, ev.id);
  assert.equal(p2.version, 2);
});

test('any event change makes the plan stale; planning again clears it', async () => {
  await t.call('PATCH', `/api/events/${ev.id}`, { cookie: c, body: { budget: 300000 } });
  assert.equal((await t.call('GET', `/api/events/${ev.id}/plan`, { cookie: c })).body.stale, true);
  await t.plan(c, ev.id);
  assert.equal((await t.call('GET', `/api/events/${ev.id}/plan`, { cookie: c })).body.stale, false);
  await t.call('POST', `/api/events/${ev.id}/exclusions/r2`, { cookie: c });
  assert.equal((await t.call('GET', `/api/events/${ev.id}/plan`, { cookie: c })).body.stale, true);
  await t.call('DELETE', `/api/events/${ev.id}/exclusions/r2`, { cookie: c });
  // putting the event back as it was makes the old plan current again: the hash is of the inputs
  assert.equal((await t.call('GET', `/api/events/${ev.id}/plan`, { cookie: c })).body.stale, false);
});

test('allergy-safe meals never contain the allergen (checked against the stored catalogue)', async () => {
  const { plan } = await t.plan(c, ev.id);
  const pkgs = new Map(RESTAURANTS.flatMap(r => r.packages).map(p => [p.id, p]));
  const safe = plan.assignments.filter(a => a.avoid.length);
  assert.ok(safe.length > 0, 'fest preset has allergy groups');
  for (const a of safe)
    for (const bad of a.avoid) assert.ok(!pkgs.get(a.packageId).allergens.includes(bad), `${a.package} has ${bad}`);
  const peanutSafe = safe.filter(a => a.allergyGroup === 'peanut').reduce((n, a) => n + a.qty, 0);
  assert.equal(peanutSafe, 12 * ev.slots.length); // 12 people, once per meal
});

test('CSV export is a download with one row per assignment', async () => {
  const r = await t.call('GET', `/api/events/${ev.id}/plan.csv`, { cookie: c });
  assert.equal(r.status, 200);
  assert.match(r.headers['content-type'], /text\/csv/);
  assert.match(r.headers['content-disposition'], /attachment/);
  const plan = (await t.call('GET', `/api/events/${ev.id}/plan`, { cookie: c })).body.plan;
  assert.equal(r.text.split('\n').length, plan.assignments.length + 1);
});

test('planning uses the server clock: a nearer event drops kitchens that need notice', async () => {
  const soon = await t.preset(c, 'seminar', { date: '2026-12-19' });
  const p = await t.plan(c, soon.id);
  assert.ok(p.plan.warnings.some(w => w.type === 'lead'));
});
