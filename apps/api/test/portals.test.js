import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createTestApp } from './helpers.js';
test('personal RSVP passes, kitchen capacity, preparation and revocation', async () => {
  const t = await createTestApp();
  try {
    const cookie = await t.organiser();
    const e = await t.preset(cookie, 'fest');
    const path = '/api/events/' + e.id;
    const post = body => t.call('POST', path + '/portals', { cookie, body });
    const link = (await t.call('POST', path + '/rsvp-links', { cookie })).body;
    const join = await t.call('POST', '/api/rsvp/' + link.token + '/join', {
      body: { name: 'Nila', diet: 'veg', allergies: [], attend: { lunch: true } },
    });
    assert.ok(join.body.ticket, JSON.stringify(join.body));
    const guest = async () =>
      (await t.call('GET', '/api/guest', { headers: { 'x-portal-key': join.body.ticket } })).body;
    await post({ pickup: 'Hall B' });
    const info = await guest();
    assert.equal(info.pickup, 'Hall B');
    assert.equal(info.slots.length, 1);
    const ops = (await t.call('GET', path + '/operations', { cookie })).body;
    assert.equal(ops.passes[info.number], info.code);
    assert.equal(
      (
        await t.call('POST', path + '/operations', {
          cookie,
          body: { type: 'collect', revision: ops.revision, slot: 'snacks', code: info.code },
        })
      ).status,
      400,
    );
    await t.call('POST', path + '/operations', {
      cookie,
      body: { type: 'collect', revision: ops.revision, slot: 'lunch', code: info.code },
    });
    assert.equal((await guest()).slots[0].collected, true);
    const plan = await t.plan(cookie, e.id);
    await t.confirm(cookie, e.id, plan.version);
    const status = async () => (await t.call('GET', path + '/portals', { cookie })).body;
    const order = (await status()).orders.find(o => o.qty > 1);
    const kitchen = order.kitchen;
    const { token } = (await post({ kitchen, revoke: false })).body;
    const headers = { 'x-portal-key': token };
    const partner = () => t.call('GET', '/api/partner', { headers });
    const update = body => t.call('POST', '/api/partner', { headers, body });
    assert.ok((await partner()).body.orders.every(o => o.kitchen === kitchen));
    assert.equal((await update({ capacity: 1 })).status, 200);
    assert.equal((await update({ order: order.id, stage: 'accepted' })).status, 409);
    await update({ capacity: order.maximum });
    for (const stage of ['accepted', 'preparing', 'ready'])
      assert.equal((await update({ order: order.id, stage })).status, 200);
    assert.equal((await status()).orders.find(o => o.id === order.id).stage, 'ready');
    await post({ kitchen, revoke: true });
    assert.equal((await partner()).status, 404);
  } finally {
    await t.close();
  }
});
