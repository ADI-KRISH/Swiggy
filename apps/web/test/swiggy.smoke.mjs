// Renders the Swiggy Food tab in jsdom against a stubbed Swiggy response shaped like the live one,
// and checks the price shows in rupees, the unit price is filled in, and the comparison text appears.
import { JSDOM } from 'jsdom';
import assert from 'node:assert/strict';

const dom = new JSDOM('<section id="swiggy-food" hidden></section>', { url: 'http://localhost:8080/#swiggy' });
const { window } = dom;
for (const k of ['window', 'document', 'location']) {
  Object.defineProperty(globalThis, k, { value: window[k], configurable: true, writable: true });
}
const menu = {
  more: false,
  trimmed: true,
  rows: [
    { name: 'Chicken Biryani', price: 249, available: true, variants: false },
    { name: 'Thali', price: 180, available: true, variants: true },
    { name: 'Gone', price: 99, available: false, variants: false },
    { name: 'Mystery', price: null, available: true, variants: false },
  ],
};
const reply = body =>
  new Response(JSON.stringify(body), { status: 200, headers: { 'content-type': 'application/json' } });
globalThis.fetch = async (url, opts = {}) => {
  const u = String(url);
  if (u.endsWith('/swiggy/status')) return reply({ connected: true, origin: 'http://localhost:8080' });
  const a = JSON.parse(opts.body || '{}').action || {};
  if (a.tool === 'get_addresses') return reply({ sample: false, tool: a.tool, rows: [{ id: 'a1', name: 'Hostel' }] });
  if (a.tool === 'search_restaurants')
    return reply({
      sample: false,
      tool: a.tool,
      rows: [{ id: 'r1', name: 'Biryani Co', area: 'Campus', cuisines: 'Biryani' }],
    });
  return reply({ sample: false, tool: a.tool, ...menu });
};
const { swiggyFood } = await import('../js/swiggy.js');
const state = { event: { id: 'e1', slots: ['lunch'] } };
const plan = { demand: [{ slot: 'lunch', planned: 100 }], orders: [{ slot: 'lunch', food: 20000 }] };
const $ = id => window.document.getElementById(id);
const sleep = ms => new Promise(r => setTimeout(r, ms));
const until = async (fn, msg) => {
  for (let i = 0; i < 100; i++) {
    if (fn()) return;
    await sleep(20);
  }
  assert.fail(msg);
};
await swiggyFood()('swiggy', state, plan, () => {});
await until(() => $('food-live'), 'connected controls');
$('food-live').click();
await until(() => $('food-address'), 'address form');
$('food-address').value = 'a1';
$('food-query').value = 'biryani';
$('food-search').dispatchEvent(new window.Event('submit', { cancelable: true }));
await until(() => window.document.querySelector('[data-food]'), 'results');
window.document.querySelector('[data-food]').click();
await until(() => $('dishes')?.textContent.includes('Chicken Biryani'), 'menu');
const text = $('dishes').textContent;
const inputs = [...window.document.querySelectorAll('[data-cost]')];
console.log(text.replace(/\s+/g, ' '));
assert.match(text, /Listed price ₹249/);
assert.match(text, /From ₹180 · options change the price/);
assert.match(text, /Out of stock/);
assert.match(text, /Price unavailable/);
assert.match(text, /first 10 dishes/);
assert.equal(inputs[0].value, '249');
assert.equal(inputs[1].value, '');
assert.match($('cost-0').textContent, /₹24,900 for 100 · ₹49 above the plan's per-serving average/);
console.log('ok - live menu shows rupee prices and prefilled unit price');
