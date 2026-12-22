import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createTestApp } from './helpers.js';
import { normalize } from '../src/modules/swiggy.js';

test('Swiggy catalogue uses MCP, requires an organiser, and excludes ordering tools', async () => {
  const t = await createTestApp();
  try {
    const url = '/api/swiggy/read';
    const cookie = await t.organiser();
    const read = (action, sample = true) => t.call('POST', url, { cookie, body: { sample, action } });
    const addresses = { tool: 'get_addresses' };
    assert.equal((await t.call('POST', url, { body: { action: addresses, sample: true } })).status, 401);
    assert.equal((await read(addresses, false)).status, 409);
    assert.equal((await read({ tool: 'place_order' })).status, 400);
    assert.equal((await read({ tool: 'search_restaurants', addressId: 'sample', query: ' ' })).status, 400);
    assert.equal((await t.call('GET', '/api/swiggy/callback?state=invalid&code=bad', { cookie })).status, 400);
    const a = await read(addresses);
    assert.equal(a.status, 200, JSON.stringify(a.body));
    const addressId = a.body.rows[0].id;
    const r = await read({ tool: 'search_restaurants', addressId, query: 'biryani' });
    assert.equal(r.body.sample, true);
    const menu = await read({ tool: 'get_restaurant_menu', addressId, restaurantId: r.body.rows[0].id });
    assert.ok(menu.body.rows.some(x => x.price > 0));
    assert.equal((await t.call('POST', '/api/swiggy/disconnect', { cookie })).body.connected, false);
  } finally {
    await t.close();
  }
});
test('MCP responses omit phone numbers and support nested menu categories', () => {
  const a = normalize('get_addresses', {
    structuredContent: { data: { addresses: [{ id: '1', addressLine: 'Campus', phoneNumber: 'private' }] } },
  });
  assert.deepEqual(a.rows, [{ id: '1', name: 'Campus' }]);
  const m = normalize('get_restaurant_menu', {
    structuredContent: { categories: [{ subcategories: [{ items: [{ name: 'Rice', price: 90 }] }] }] },
  });
  assert.equal(m.rows[0].name, 'Rice');
  assert.throws(() => normalize('get_addresses', { isError: true }));
});
test('menu flags categories that Swiggy cut at 10 dishes', () => {
  const m = normalize('get_restaurant_menu', {
    structuredContent: {
      data: {
        categories: [
          { title: 'Rice', hasMoreItems: true, items: [{ name: 'Biryani', price: 249, hasVariants: true }] },
        ],
      },
    },
  });
  assert.equal(m.trimmed, true);
  assert.deepEqual(m.rows[0], { name: 'Biryani', price: 249, available: true, variants: true });
});
