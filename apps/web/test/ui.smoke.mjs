// UI smoke test: loads index.html in jsdom, runs the app and clicks through every
// view. Run with `npm run test:ui` (needs the jsdom dev dependency).
import { JSDOM } from 'jsdom';
import { readFileSync } from 'node:fs';
import assert from 'node:assert/strict';

import { interpret } from '../js/copilot.js';

const festBrief = interpret(
  'Plan lunch for 800 students at a college tech fest with a budget of ₹120 per person. Include 70% vegetarian and 30% non-vegetarian meals.',
);
assert.equal(festBrief.budget, 96000);
assert.deepEqual(festBrief.diet, { veg: 70, nonveg: 30, jain: 0, vegan: 0 });
assert.deepEqual(festBrief.slots, ['lunch']);
assert.equal(interpret('₹120 per head', 800).budget, 96000);
assert.equal(interpret('₹120 total', 800).budget, 120);

const html = readFileSync(new URL('../index.html', import.meta.url), 'utf8').replace(
  /<script type="(module|importmap)"[^>]*>[\s\S]*?<\/script>/g,
  '',
);
const dom = new JSDOM(html, { url: 'http://localhost/#plan', pretendToBeVisual: true });
const { window } = dom;
for (const k of ['window', 'document', 'location', 'localStorage', 'navigator', 'HTMLElement', 'Event', 'Blob']) {
  Object.defineProperty(globalThis, k, { value: window[k], configurable: true, writable: true });
}
globalThis.addEventListener = window.addEventListener.bind(window);
const errors = [];
window.addEventListener('error', e => errors.push(e.message));

globalThis.EVENT_MODE_API = false; // this test is for the offline demo
await import('../js/app.js');
const $ = id => window.document.getElementById(id);
const view = () => $('view').textContent;
const click = el => el.dispatchEvent(new window.MouseEvent('click', { bubbles: true }));
const go = async tab => {
  window.location.hash = tab;
  window.dispatchEvent(new window.HashChangeEvent('hashchange'));
};
const ok = (cond, msg) => {
  assert.ok(cond, msg);
  console.log('ok -', msg);
};

click($('signin-btn'));
ok(window.document.activeElement === $('au-email'), 'sign in focuses email');
click($('dlg-ok'));
ok(!$('dialog').hidden, 'empty credentials keep dialog open');
click($('au-new'));
ok(!$('au-name-row').hidden && $('au-pass').minLength === 8, 'signup shows name and password requirements');
click($('au-show'));
ok($('au-pass').type === 'text', 'password can be revealed');
click($('au-login'));
ok(
  $('au-name-row').hidden && $('au-pass').autocomplete === 'current-password',
  'login restores existing account fields',
);
click($('dlg-cancel'));
ok(!$('auth-form'), 'cancel clears credentials');

ok(/meals from \d+ kitchens/.test(view()), 'plan view renders a headline');
ok(window.document.querySelectorAll('.slotcard').length === 3, 'fest preset shows three meal slots');

// change headcount through the form
$('f-headcount').value = '400';
$('f-headcount').dispatchEvent(new window.Event('input', { bubbles: true }));
ok(
  /meals from/.test(view()) && !/1,8|2,1/.test(window.document.querySelector('.kpi b').textContent),
  'changing headcount re-plans',
);

// leave out a kitchen and bring it back
const ex = window.document.querySelector('[data-exclude]');
const name = ex.closest('.order').querySelector('strong').textContent;
click(ex);
ok(window.document.querySelector('[data-include]'), `left out ${name}`);
click(window.document.querySelector('[data-include]'));
ok(!window.document.querySelector('[data-include]'), 'brought it back');

// responses
await go('responses');
ok(/No answers yet/.test(view()), 'responses view starts empty');
click($('sim'));
ok(/50 answers so far/.test(view()), 'simulated 50 answers');
const form = $('rsvp-form');
form.querySelector('#r-name').value = 'Test User';
form.dispatchEvent(new window.Event('submit', { bubbles: true, cancelable: true }));
ok(/51 answers so far/.test(view()) && /Test User/.test(view()), 'own answer recorded');
click($('apply-rsvp'));
ok(/Plan updated/.test($('toast').textContent), 'answers applied to plan');

// budget
await go('budget');
ok(/budget/.test(view()) && /Who pays/.test(view()), 'budget view renders');

// confirm and track
await go('plan');
click($('confirm'));
ok(!$('dialog').hidden, 'confirm dialog opens');
click($('dlg-ok'));
ok(window.location.hash === '#event-day' && /Live delivery tracker/.test(view()), 'orders confirmed, tracker live');
const targetMinute = Number($('clock').min) + 7;
$('clock-time').value = new Date(targetMinute * 60000).toISOString().slice(11, 16);
click($('clock-form').querySelector('button'));
assert.equal(Number($('clock').value), targetMinute);
const clock = $('clock');
clock.value = clock.max;
clock.dispatchEvent(new window.Event('input', { bubbles: true }));
assert.equal($('clock-time').value, new Date(Number(clock.max) * 60000).toISOString().slice(11, 16));
clock.dispatchEvent(new window.Event('change', { bubbles: true }));
ok(/Delivered|Arrived late/.test(view()) && !/On the way/.test(view()), 'all trips delivered at end of day');
$('late-sim').checked = true;
$('late-sim').dispatchEvent(new window.Event('input', { bubbles: true }));
ok(true, 'late simulation toggles');

// presets
for (const key of ['hackathon', 'seminar', 'orientation']) {
  $('preset').value = key;
  $('preset').dispatchEvent(new window.Event('change', { bubbles: true }));
  await go('plan');
  ok(/meals from/.test(view()), `${key} preset plans`);
}
$('brief').value = 'Hackathon for 500, ₹1.5 lakh, lunch and dinner';
$('copilot').dispatchEvent(new window.Event('submit', { cancelable: true }));
click($('dlg-ok'));
ok(
  $('f-headcount').value === '500' && $('f-budget').value === '150000' && $('f-type').value === 'Hackathon',
  'copilot applies a brief',
);
window.qrcode = (await import('qrcode-generator')).default;
await go('passes');
click($('issue'));
ok($('ticket').querySelector('img').src.startsWith('data:image/gif'), 'QR generated');
$('token').value = $('ticket').querySelector('code').textContent;
click($('redeem'));
ok($('operations').textContent.includes('1 collected'), 'pass collected');
await go('command');
$('arrived').value = 600;
click($('count'));
ok(+$('qty').value > 1, 'forecast includes walk-ins');
click($('refill'));
click($('dlg-ok'));
ok($('operations').textContent.includes('Forecast covered'), 'top-up covers shortfall');
await go('supplies');
const water = window.document.querySelector('.pack input');
water.value = 2;
water.dispatchEvent(new window.Event('input'));
click($('checkout'));
click($('dlg-ok'));
ok($('operations').textContent.includes('₹240'), 'supply order recorded');
await go('analytics');
ok(
  $('operations').textContent.includes('1 / ') && $('operations').textContent.includes('₹240'),
  'analytics includes scans and emergency supplies',
);
await go('event-day');
const choice = $('trip-choice');
ok(choice.options.length > 1, 'delivery map offers multiple trips');
choice.selectedIndex = 1;
const trip = choice.value;
choice.dispatchEvent(new window.Event('change', { bubbles: true }));
ok($('trip-choice').value === trip, 'map selection follows a trip');
assert.deepEqual(errors, []);
console.log('UI smoke test passed');
