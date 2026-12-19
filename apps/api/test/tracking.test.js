import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { createTestApp } from './helpers.js';
import { statusAt, orderStatus, delayFor } from '../src/sim/deliveries.js';
import { startSimulator } from '../src/sim/scheduler.js';

let t;
before(async () => (t = await createTestApp()));
after(() => t.close());

const MIN = 60000;
const at = (base, min) => new Date(base.getTime() + min * MIN).toISOString();
let dayNo = 0;
const nextDay = () => `2027-03-${String(++dayNo).padStart(2, '0')}`;

/** A confirmed fest event with its orders. */
async function confirmed(cookie) {
  const ev = await t.preset(cookie, 'fest', { date: nextDay() });
  const plan = await t.plan(cookie, ev.id);
  const r = await t.confirm(cookie, ev.id, plan.version);
  assert.equal(r.status, 201);
  return { ev, orders: r.body.orders };
}
const setClock = (c, id, iso) => t.call('POST', `/api/events/${id}/sim/clock`, { cookie: c, body: { at: iso } });

test('statusAt moves a delivery through the stages, and late means not here 5 minutes before serving', () => {
  const d = {
    dispatch_at: new Date('2027-01-01T06:00:00Z'),
    arrive_at: new Date('2027-01-01T06:30:00Z'),
    serve_at: new Date('2027-01-01T06:50:00Z'),
  };
  const s = min => statusAt(d, new Date(d.dispatch_at.getTime() + min * MIN), 0);
  assert.equal(s(-31), 'confirmed');
  assert.equal(s(-30), 'preparing');
  assert.equal(s(0), 'on_the_way');
  assert.equal(s(29), 'on_the_way');
  assert.equal(s(30), 'delivered');
  // an 18 minute delay: dispatch at +18, arrive at +48, and serving - 5 min is +45
  const late = min => statusAt(d, new Date(d.dispatch_at.getTime() + min * MIN), 18);
  assert.equal(late(10), 'preparing');
  assert.equal(late(18), 'on_the_way');
  assert.equal(late(44), 'on_the_way');
  assert.equal(late(45), 'late');
  assert.equal(late(48), 'delivered');
});

test('order status follows its deliveries; only often-late kitchens are delayed', () => {
  assert.equal(orderStatus(['delivered', 'delivered']), 'delivered');
  assert.equal(orderStatus(['delivered', 'on_the_way']), 'on_the_way');
  assert.equal(orderStatus(['late', 'on_the_way']), 'late');
  assert.equal(orderStatus(['delivered', 'confirmed']), 'preparing');
  assert.equal(orderStatus(['confirmed', 'confirmed']), 'confirmed');
  assert.equal(orderStatus(['cancelled']), 'cancelled');
  assert.equal(delayFor(0.85, true), 18);
  assert.equal(delayFor(0.9, true), 0);
  assert.equal(delayFor(0.85, false), 0);
});

test('driving the clock moves every delivery, deterministically, and the event goes live then done', async () => {
  const c = await t.organiser();
  const { ev, orders } = await confirmed(c);
  const dispatches = orders.flatMap(o => o.deliveries.map(d => Date.parse(d.dispatchAt)));
  const first = new Date(Math.min(...dispatches));
  const last = new Date(Math.max(...orders.flatMap(o => o.deliveries.map(d => Date.parse(d.serveAt)))));

  let r = await setClock(c, ev.id, at(first, -120));
  assert.equal(r.status, 200);
  assert.ok(r.body.orders.every(o => o.status === 'confirmed'));
  assert.equal(r.body.eventStatus, 'confirmed');
  assert.equal(r.body.clockPinned, true);

  r = await setClock(c, ev.id, at(first, -10));
  assert.ok(r.body.orders.some(o => o.status === 'preparing'));
  assert.equal(r.body.eventStatus, 'live');

  r = await setClock(c, ev.id, at(first, 1));
  assert.ok(r.body.orders.some(o => o.status === 'on_the_way'));

  const again = await setClock(c, ev.id, at(first, 1));
  assert.deepEqual(
    again.body.orders.map(o => o.status),
    r.body.orders.map(o => o.status),
    'same clock, same result',
  );

  r = await setClock(c, ev.id, at(last, 60));
  assert.ok(r.body.orders.every(o => o.status === 'delivered' && o.deliveries.every(d => d.status === 'delivered')));
  assert.equal(r.body.eventStatus, 'done');

  r = await setClock(c, ev.id, at(first, -120)); // wind back
  assert.equal(r.body.eventStatus, 'confirmed');
  r = await setClock(c, ev.id, null);
  assert.equal(r.body.clockPinned, false);
});

test('the late switch delays only kitchens with an on-time rate under 90%', async () => {
  const c = await t.organiser();
  const { ev, orders } = await confirmed(c);
  const risky = orders.find(o => ['r2', 'r5'].includes(o.restaurantId));
  assert.ok(risky, 'the fest plan uses a risky kitchen');
  const serve = new Date(risky.deliveries[0].serveAt);
  const clock = at(serve, -4); // normally here 20 minutes ago

  let r = await setClock(c, ev.id, clock);
  assert.equal(r.body.orders.find(o => o.id === risky.id).status, 'delivered');

  r = await t.call('POST', `/api/events/${ev.id}/sim/late`, { cookie: c, body: { on: true } });
  assert.equal(r.status, 200);
  assert.equal(r.body.lateSim, true);
  const slow = r.body.orders.find(o => o.id === risky.id);
  assert.equal(slow.status, 'late');
  assert.ok(slow.deliveries.every(d => d.delayMin === 18));
  const punctual = r.body.orders.filter(o => !['r2', 'r5'].includes(o.restaurantId) && o.slot === risky.slot);
  assert.ok(punctual.every(o => o.deliveries.every(d => d.delayMin === 0)));

  r = await t.call('POST', `/api/events/${ev.id}/sim/late`, { cookie: c, body: { on: false } });
  assert.equal(r.body.orders.find(o => o.id === risky.id).status, 'delivered');
});

test('sim endpoints validate input and respect ownership', async () => {
  const c = await t.organiser();
  const { ev } = await confirmed(c);
  assert.equal(
    (await t.call('POST', `/api/events/${ev.id}/sim/clock`, { cookie: c, body: { at: 'tomorrow' } })).status,
    400,
  );
  assert.equal(
    (await t.call('POST', `/api/events/${ev.id}/sim/clock`, { cookie: c, body: { at: '2027-03-01T10:00:00Z', x: 1 } }))
      .status,
    400,
  );
  assert.equal((await t.call('POST', `/api/events/${ev.id}/sim/late`, { cookie: c, body: { on: 'yes' } })).status, 400);
  const other = await t.organiser();
  assert.equal((await t.call('GET', `/api/events/${ev.id}/tracking`, { cookie: other })).status, 404);
  assert.equal(
    (await t.call('POST', `/api/events/${ev.id}/sim/late`, { cookie: other, body: { on: true } })).status,
    404,
  );
  assert.equal((await t.call('GET', `/api/events/${ev.id}/tracking`)).status, 401);
});

test('the sim can be switched off by config', async () => {
  const off = await createTestApp({ SIM_ENABLED: 'false' });
  try {
    const c = await off.organiser();
    const ev = await off.preset(c, 'seminar');
    const r = await off.call('POST', `/api/events/${ev.id}/sim/late`, { cookie: c, body: { on: true } });
    assert.equal(r.status, 403);
    assert.equal(r.body.error.code, 'FORBIDDEN');
  } finally {
    await off.close();
  }
});

test('the scheduler tick advances events with a pinned clock', async () => {
  const c = await t.organiser();
  const { ev, orders } = await confirmed(c);
  const end = new Date(Math.max(...orders.flatMap(o => o.deliveries.map(d => Date.parse(d.serveAt)))) + 3600000);
  await t.sql`UPDATE events SET sim_clock = ${end} WHERE id = ${ev.id}`;
  const sim = startSimulator(t.app.ctx, t.app.log);
  await sim.runOnce();
  sim.stop();
  const r = await t.call('GET', `/api/events/${ev.id}/tracking`, { cookie: c });
  assert.equal(r.body.eventStatus, 'done');
  assert.ok(r.body.orders.every(o => o.status === 'delivered'));
});

test('the SSE stream needs login, sends a snapshot, then live updates', async () => {
  const c = await t.organiser();
  const { ev, orders } = await confirmed(c);
  await t.app.listen({ port: 0, host: '127.0.0.1' });
  const base = `http://127.0.0.1:${t.app.server.address().port}`;
  const url = `${base}/api/events/${ev.id}/tracking/stream`;
  assert.equal((await fetch(url)).status, 401);

  const ctl = new AbortController();
  const res = await fetch(url, { headers: { cookie: c }, signal: ctl.signal });
  assert.equal(res.status, 200);
  assert.match(res.headers.get('content-type'), /text\/event-stream/);
  const reader = res.body.getReader();
  const dec = new TextDecoder();
  let buf = '';
  const until = async re => {
    const deadline = Date.now() + 5000;
    while (!re.test(buf)) {
      if (Date.now() > deadline) throw new Error(`timed out waiting for ${re}; got: ${buf.slice(0, 300)}`);
      const { value, done } = await reader.read();
      if (done) break;
      buf += dec.decode(value);
    }
  };
  await until(/event: snapshot/);
  assert.equal(t.app.hub.count(), 1);

  const first = Math.min(...orders.flatMap(o => o.deliveries.map(d => Date.parse(d.dispatchAt))));
  await setClock(c, ev.id, new Date(first + MIN).toISOString());
  await until(/event: delivery\.updated/);
  await until(/event: order\.updated/);

  // a late kitchen announces itself
  const risky = orders.find(o => ['r2', 'r5'].includes(o.restaurantId));
  await setClock(c, ev.id, at(new Date(risky.deliveries[0].serveAt), -4));
  await t.call('POST', `/api/events/${ev.id}/sim/late`, { cookie: c, body: { on: true } });
  await until(/event: delivery\.late/);

  ctl.abort();
  await new Promise(r => setTimeout(r, 100));
  assert.equal(t.app.hub.count(), 0, 'closing the stream unsubscribes');
});
