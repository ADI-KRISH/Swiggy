// API-mode smoke test: runs the real API (on the test database) and the real page in jsdom, then clicks
// through sign-in, editing, answers, confirming, the tracker, payments and sign-out.
// Run with `npm test -w apps/web` (needs the local Postgres from `docker compose up -d db` or `npm run db:local -w apps/api`).
import { JSDOM } from 'jsdom';
import { readFileSync } from 'node:fs';
import assert from 'node:assert/strict';
import { createTestApp } from '../../api/test/helpers.js';

const t = await createTestApp({ SIM_TICK_MS: '60000' });
await t.app.listen({ port: 0, host: '127.0.0.1' });
const base = `http://127.0.0.1:${t.app.server.address().port}`;

// Node's fetch has no cookie jar, so keep one like a browser would.
const jar = new Map();
const realFetch = globalThis.fetch;
globalThis.fetch = async (url, opts = {}) => {
  const headers = new Headers(opts.headers);
  if (jar.size) headers.set('cookie', [...jar].map(([k, v]) => `${k}=${v}`).join('; '));
  const res = await realFetch(url, { ...opts, headers });
  for (const c of res.headers.getSetCookie()) {
    const [k, v] = c.split(';')[0].split('=');
    if (v === '') jar.delete(k);
    else jar.set(k, v);
  }
  return res;
};
const server = async path => (await fetch(`${base}${path}`)).json();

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
globalThis.EVENT_MODE_API = base;
const errors = [];
window.addEventListener('error', e => errors.push(e.message));
process.on('unhandledRejection', e => errors.push(String(e)));

const $ = id => window.document.getElementById(id);
const view = () => $('view').textContent;
const click = el => el.dispatchEvent(new window.MouseEvent('click', { bubbles: true }));
const fire = (el, type) => el.dispatchEvent(new window.Event(type, { bubbles: true }));
const go = tab => {
  window.location.hash = tab;
  window.dispatchEvent(new window.HashChangeEvent('hashchange'));
};
const sleep = ms => new Promise(r => setTimeout(r, ms));
const eventually = async (fn, msg, ms = 10000) => {
  const end = Date.now() + ms;
  let last;
  while (Date.now() < end) {
    try {
      const v = await fn();
      if (v) return v;
    } catch (e) {
      last = e;
    }
    await sleep(40);
  }
  throw new Error(
    `timed out: ${msg}${last ? ` (${last.message})` : ''}\ntoast: ${$('toast').textContent}\ndialog: ${$('dlg-body').textContent.slice(0, 200)}\nview: ${view().slice(0, 300)}`,
  );
};
const ok = (cond, msg) => {
  assert.ok(cond, msg);
  console.log('ok -', msg);
};
let failed = null;

try {
  await import('../js/app.js');

  await eventually(() => !$('demo-btn').hidden, 'the demo button appears when the API is reachable');
  ok(/Offline demo/.test($('mode-badge').textContent), 'starts as the offline demo until you sign in');
  ok(/meals from \d+ kitchens/.test(view()), 'offline plan still renders');

  click($('demo-btn'));
  await eventually(() => /^Live/.test($('mode-badge').textContent), 'demo login switches to live mode');
  ok($('signout-btn').hidden === false && $('demo-btn').hidden === true, 'header shows sign out, not the demo button');
  await eventually(() => /plan version 1/.test(view()), 'plan comes from the server');
  ok(true, 'the demo organiser sees a saved plan (version 1)');

  // editing saves and re-plans on the server
  $('f-headcount').value = '400';
  fire($('f-headcount'), 'input');
  await eventually(
    async () => (await server('/api/events')).events[0].headcount === 400,
    'headcount saved on the server',
  );
  await eventually(() => /plan version 2/.test(view()) && !/saving/.test(view()), 'a new plan version arrives');
  ok(true, 'editing the form saves the event and re-plans on the server');

  // leave a kitchen out
  const exclude = window.document.querySelector('[data-exclude]');
  const kitchenId = exclude.dataset.exclude;
  click(exclude);
  await eventually(async () => (await server('/api/events')).events[0].excluded.includes(kitchenId), 'exclusion saved');
  await eventually(() => !/saving/.test(view()), 'plan re-synced after leaving a kitchen out');
  ok(true, 'leaving a kitchen out is saved');
  click(window.document.querySelector(`[data-include="${kitchenId}"]`));
  await eventually(
    async () => !(await server('/api/events')).events[0].excluded.includes(kitchenId),
    'kitchen brought back',
  );
  await eventually(() => !/saving/.test(view()), 'plan re-synced after bringing it back');

  // attendee answers
  go('responses');
  await eventually(() => /eventmode|rsvp\.html\?t=/.test(view()), 'RSVP link shown');
  ok(new RegExp(`${window.location.origin}/rsvp\\.html\\?t=[\\w-]{32}`).test(view()), 'the real RSVP link is shown');
  click($('sim'));
  await eventually(() => /50 answers so far/.test(view()), 'simulated answers appear');
  window.document.querySelector('#r-name').value = 'Test Student';
  fire($('rsvp-form'), 'submit');
  await eventually(() => /51 answers so far/.test(view()), 'own answer goes through the public RSVP endpoint');
  ok(true, 'simulated and typed answers are stored on the server');
  click($('apply-rsvp'));
  await eventually(async () => (await server('/api/events')).events[0].slotTurnout, 'answers applied to the event');
  await eventually(() => !/saving/.test(view()), 'plan re-synced after applying answers');
  ok(true, 'answers can be applied to the plan');

  // confirm
  go('plan');
  await eventually(() => $('confirm') && !$('confirm').disabled, 'confirm button ready');
  click($('confirm'));
  click($('dlg-ok'));
  await eventually(() => /Live delivery tracker/.test(view()), 'tracker shows after confirming');
  const eventId = (await server('/api/events')).events[0].id;
  ok((await server(`/api/events/${eventId}/orders`)).orders.length > 0, 'orders are saved on the server');

  // editing after confirming cancels the orders (before the first dispatch)
  $('f-budget').value = '250000';
  fire($('f-budget'), 'input');
  await eventually(
    async () => (await server(`/api/events/${eventId}/orders`)).orders.every(o => o.status === 'cancelled'),
    'orders cancelled by the edit',
  );
  await eventually(() => !/saving/.test(view()), 'plan re-synced after the edit');
  ok(true, 'changing a confirmed event cancels its orders');

  go('plan');
  await eventually(() => $('confirm') && !$('confirm').disabled, 'confirm button ready again');
  click($('confirm'));
  click($('dlg-ok'));
  await eventually(() => /Live delivery tracker/.test(view()) && $('clock'), 'confirmed again');

  // Enter a minute between slider presets and wait for the server-rendered clock.
  const typedMinute = Number($('clock').min) + 7;
  $('clock-time').value = new Date(typedMinute * 60000).toISOString().slice(11, 16);
  const originalClock = $('clock');
  click($('clock-form').querySelector('button'));
  await eventually(
    () => $('clock') !== originalClock && Number($('clock').value) === typedMinute,
    'typed clock time saved',
  );
  // tracker: move the clock and flip the late switch
  $('clock').value = $('clock').max;
  fire($('clock'), 'change');
  await eventually(
    () => /Delivered/.test(view()) && !/On the way|Not started/.test(view()),
    'all trips delivered at the end of the day',
  );
  ok(true, 'the clock slider drives delivery state on the server');
  $('clock').value = String(Number($('clock').min));
  fire($('clock'), 'change');
  await eventually(() => /Not started/.test(view()), 'wound back to the start');
  click($('late-sim'));
  await eventually(async () => (await server(`/api/events/${eventId}/tracking`)).lateSim === true, 'late switch saved');
  ok(true, 'the late kitchen switch is saved on the server');

  // budget: payments and accounts
  go('budget');
  await eventually(() => /Payments \(simulated\)/.test(view()), 'payments card appears in live mode');
  $('pay-name').value = 'Tech club';
  $('pay-amount').value = '5000';
  fire($('pay-form'), 'submit');
  await eventually(() => /Tech club/.test(view()), 'recorded payment listed');
  ok(
    (await server(`/api/events/${eventId}/budget`)).contributions.paid.club === 5000,
    'a simulated payment is recorded',
  );

  // surplus pickup
  go('event-day');
  await eventually(() => $('pickup'), 'pickup button');
  click($('pickup'));
  await eventually(async () => (await server(`/api/events/${eventId}/surplus`)).pickup, 'pickup requested');
  ok(true, 'a surplus pickup is booked');

  go('portals');
  await eventually(() => $('point'), 'organiser pickup form');
  ok($('hub').textContent.includes('Create kitchen link'), 'partner invitations available for confirmed orders');
  go('events');
  await eventually(() => $('new-event'), 'event dashboard');
  const original = window.document.querySelector('[data-event]').dataset.event;
  $('template').value = 'seminar';
  fire($('new-event'), 'submit');
  await eventually(() => $('f-type').value === 'Seminar' && /meals from/.test(view()), 'new event opens');
  go('events');
  await eventually(() => window.document.querySelectorAll('[data-event]').length === 2, 'both events saved');
  click(window.document.querySelector(`[data-event="${original}"]`));
  await eventually(() => $('f-headcount').value === '400' && /meals from/.test(view()), 'return to first event');
  ok(true, 'event switching preserves the original plan');
  // sign out returns to the offline demo
  click($('signout-btn'));
  await eventually(() => /Offline demo/.test($('mode-badge').textContent), 'signed out');
  go('plan');
  ok(/meals from \d+ kitchens/.test(view()), 'the offline demo works again after signing out');
  assert.deepEqual(errors, [], `no errors in the page: ${errors.join(' | ')}`);
  ok(errors.length === 0, 'no page errors');
} catch (e) {
  failed = e;
}
await t.close();
if (failed) {
  console.error(failed);
  process.exit(1);
}
process.exit(0);
