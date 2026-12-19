import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { createTestApp } from './helpers.js';

let t, c, ev, plan;
before(async () => {
  t = await createTestApp();
  c = await t.organiser();
  ev = await t.preset(c, 'fest');
  plan = await t.plan(c, ev.id);
});
after(() => t.close());

test('budget shows the summary, breakdown and savings ideas', async () => {
  const r = await t.call('GET', `/api/events/${ev.id}/budget`, { cookie: c });
  assert.equal(r.status, 200);
  assert.equal(r.body.sample, true);
  assert.equal(r.body.summary.total, plan.plan.totals.total);
  assert.equal(r.body.breakdown.total, plan.plan.totals.total);
  const slots = Object.values(r.body.breakdown.perSlot).reduce((a, b) => a + b, 0);
  assert.equal(slots, plan.plan.totals.total);
  assert.ok(Array.isArray(r.body.savings));
  assert.equal(r.body.contributions.outstanding, plan.plan.totals.total);
});

test('budget needs a plan, and belongs to its organiser', async () => {
  const fresh = await t.preset(c, 'seminar');
  assert.equal((await t.call('GET', `/api/events/${fresh.id}/budget`, { cookie: c })).status, 404);
  const other = await t.organiser();
  assert.equal((await t.call('GET', `/api/events/${ev.id}/budget`, { cookie: other })).status, 404);
});

test('contributions are paid at once (simulated) and reduce what is outstanding', async () => {
  const r = await t.call('POST', `/api/events/${ev.id}/contributions`, {
    cookie: c,
    body: { payer: 'club', payerName: 'Tech club', amount: 100000 },
  });
  assert.equal(r.status, 201);
  assert.equal(r.body.status, 'paid_simulated');
  await t.call('POST', `/api/events/${ev.id}/contributions`, {
    cookie: c,
    body: { payer: 'attendee', payerName: 'Riya S.', amount: 250 },
  });
  const b = (await t.call('GET', `/api/events/${ev.id}/budget`, { cookie: c })).body;
  assert.deepEqual(
    { club: b.contributions.paid.club, attendee: b.contributions.paid.attendee, total: b.contributions.paid.total },
    { club: 100000, attendee: 250, total: 100250 },
  );
  assert.equal(b.contributions.outstanding, plan.plan.totals.total - 100250);
  assert.equal(b.contributions.items.length, 2);
});

test('contribution validation', async () => {
  for (const body of [
    { payer: 'club', payerName: 'x', amount: 0 },
    { payer: 'club', payerName: 'x', amount: 1.5 },
    { payer: 'bank', payerName: 'x', amount: 5 },
    { payer: 'club', payerName: '', amount: 5 },
    { payer: 'club', payerName: 'x', amount: 5, extra: 1 },
    { payer: 'club', payerName: 'x', amount: '5' },
  ])
    assert.equal(
      (await t.call('POST', `/api/events/${ev.id}/contributions`, { cookie: c, body })).status,
      400,
      JSON.stringify(body),
    );
});

test('the accounts summary is available as JSON and CSV', async () => {
  const j = await t.call('GET', `/api/events/${ev.id}/accounts-summary`, { cookie: c });
  assert.equal(j.status, 200);
  assert.equal(j.body.sample, true);
  assert.equal(j.body.kitchens.length, plan.plan.orders.length);
  assert.equal(j.body.totals.total, plan.plan.totals.total);
  assert.equal(j.body.paid.total, 100250);
  const csv = await t.call('GET', `/api/events/${ev.id}/accounts-summary?format=csv`, { cookie: c });
  assert.match(csv.headers['content-type'], /text\/csv/);
  assert.match(csv.headers['content-disposition'], /attachment/);
  assert.ok(csv.text.includes(String(plan.plan.totals.total)));
  assert.equal((await t.call('GET', `/api/events/${ev.id}/accounts-summary?format=xml`, { cookie: c })).status, 400);
});

test('after confirming, the accounts summary carries the order codes', async () => {
  const e = await t.preset(c, 'seminar', { date: '2027-04-01' });
  const p = await t.plan(c, e.id);
  await t.confirm(c, e.id, p.version);
  const j = await t.call('GET', `/api/events/${e.id}/accounts-summary`, { cookie: c });
  assert.ok(j.body.kitchens.every(k => /^EM-[0-9A-F]{4}-\d+$/.test(k.orderCode)));
});

test('surplus: shows the estimate, books the nearest suitable partner once', async () => {
  const s = await t.call('GET', `/api/events/${ev.id}/surplus`, { cookie: c });
  assert.equal(s.status, 200);
  assert.ok(s.body.surplus.meals > 0 && s.body.pickup === null);
  const r = await t.call('POST', `/api/events/${ev.id}/surplus/pickup`, { cookie: c });
  assert.equal(r.status, 201);
  assert.equal(r.body.sample, true);
  assert.equal(r.body.partner, s.body.surplus.partner.name);
  assert.equal(r.body.meals, s.body.surplus.meals);
  const again = await t.call('POST', `/api/events/${ev.id}/surplus/pickup`, { cookie: c });
  assert.equal(again.status, 409);
  assert.equal((await t.call('GET', `/api/events/${ev.id}/surplus`, { cookie: c })).body.pickup.status, 'requested');
});

test('surplus: too few spare meals for any partner is a conflict; no plan is a 404', async () => {
  const small = await t.preset(c, 'seminar', { date: '2027-04-02' });
  assert.equal((await t.call('POST', `/api/events/${small.id}/surplus/pickup`, { cookie: c })).status, 404);
  await t.plan(c, small.id);
  const r = await t.call('POST', `/api/events/${small.id}/surplus/pickup`, { cookie: c });
  assert.equal(r.status, 409);
  assert.match(r.body.error.message, /spare meals/);
  const other = await t.organiser();
  assert.equal((await t.call('POST', `/api/events/${ev.id}/surplus/pickup`, { cookie: other })).status, 404);
});
