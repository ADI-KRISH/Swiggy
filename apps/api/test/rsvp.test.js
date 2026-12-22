import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { createTestApp } from './helpers.js';

let t, c, ev, link;
before(async () => {
  t = await createTestApp();
  c = await t.organiser();
  ev = await t.preset(c, 'fest');
  link = (await t.call('POST', `/api/events/${ev.id}/rsvp-links`, { cookie: c })).body;
});
after(() => t.close());

const answer = (over = {}) => ({
  name: 'Riya S.',
  diet: 'veg',
  allergies: ['peanut'],
  attend: { lunch: true, snacks: false, dinner: true },
  ...over,
});

test('links are unguessable tokens', () => {
  assert.ok(link.token.length >= 32);
  assert.match(link.token, /^[A-Za-z0-9_-]+$/);
});

test('the public form shows the event but never budget, headcount or other answers', async () => {
  await t.call('POST', `/api/rsvp/${link.token}`, { body: answer({ name: 'Secret Person' }) });
  const r = await t.call('GET', `/api/rsvp/${link.token}`);
  assert.equal(r.status, 200);
  assert.equal(r.body.name, ev.name);
  assert.deepEqual(
    r.body.slots.map(s => s.id),
    ['lunch', 'snacks', 'dinner'],
  );
  const text = JSON.stringify(r.body);
  assert.ok(!/budget|headcount|Secret Person|club|sponsor/i.test(text), text);
});

test('submitting an answer works without login and validates input', async () => {
  const ok = await t.call('POST', `/api/rsvp/${link.token}`, { body: answer() });
  assert.equal(ok.status, 201);
  assert.deepEqual(ok.body, { ok: true });
  const tooLong = await t.call('POST', `/api/rsvp/${link.token}`, { body: answer({ name: 'x'.repeat(61) }) });
  assert.equal(tooLong.status, 400);
  assert.match(tooLong.body.error.message, /60 characters/);
  assert.equal((await t.call('POST', `/api/rsvp/${link.token}`, { body: answer({ diet: 'carnivore' }) })).status, 400);
  assert.equal(
    (await t.call('POST', `/api/rsvp/${link.token}`, { body: answer({ allergies: ['lead'] }) })).status,
    400,
  );
  assert.equal(
    (await t.call('POST', `/api/rsvp/${link.token}`, { body: answer({ attend: { midnight: true } }) })).status,
    400,
  );
  assert.equal((await t.call('POST', `/api/rsvp/${link.token}`, { body: { ...answer(), extra: 1 } })).status, 400);
});

test('unknown, revoked and expired links are all 404', async () => {
  assert.equal((await t.call('GET', '/api/rsvp/this-token-does-not-exist-at-all')).status, 404);
  const l2 = (await t.call('POST', `/api/events/${ev.id}/rsvp-links`, { cookie: c })).body;
  assert.equal((await t.call('DELETE', `/api/events/${ev.id}/rsvp-links/${l2.id}`, { cookie: c })).status, 204);
  assert.equal((await t.call('GET', `/api/rsvp/${l2.token}`)).status, 404);
  assert.equal((await t.call('POST', `/api/rsvp/${l2.token}`, { body: answer() })).status, 404);
  const l3 = (await t.call('POST', `/api/events/${ev.id}/rsvp-links`, { cookie: c })).body;
  t.clock.at = new Date('2027-02-01T10:00:00+05:30');
  assert.equal((await t.call('GET', `/api/rsvp/${l3.token}`)).status, 404);
  t.clock.at = new Date('2026-12-19T10:00:00+05:30');
});

test('only the owner can read answers, and pagination walks every one exactly once', async () => {
  await t.call('POST', `/api/events/${ev.id}/responses/simulate`, { cookie: c, body: { count: 25, seed: 5 } });
  const other = await t.organiser();
  assert.equal((await t.call('GET', `/api/events/${ev.id}/responses`, { cookie: other })).status, 404);
  assert.equal((await t.call('GET', `/api/events/${ev.id}/responses`)).status, 401);
  const seen = [];
  let cursor;
  for (let i = 0; i < 10; i++) {
    const r = await t.call('GET', `/api/events/${ev.id}/responses?limit=10${cursor ? `&cursor=${cursor}` : ''}`, {
      cookie: c,
    });
    assert.equal(r.status, 200);
    seen.push(...r.body.responses.map(x => x.id));
    cursor = r.body.nextCursor;
    if (!cursor) break;
  }
  assert.equal(new Set(seen).size, seen.length);
  assert.ok(seen.length >= 27); // 25 simulated + the real ones from earlier tests
  assert.equal((await t.call('GET', `/api/events/${ev.id}/responses?cursor=garbage`, { cookie: c })).status, 400);
  assert.equal((await t.call('GET', `/api/events/${ev.id}/responses?limit=9999`, { cookie: c })).status, 400);
});

test('simulate is capped at 500 and summary matches the engine aggregation', async () => {
  assert.equal(
    (await t.call('POST', `/api/events/${ev.id}/responses/simulate`, { cookie: c, body: { count: 501 } })).status,
    400,
  );
  const s = await t.call('GET', `/api/events/${ev.id}/responses/summary`, { cookie: c });
  assert.equal(
    Object.values(s.body.summary.diet).reduce((a, b) => a + b, 0),
    100,
  );
  assert.equal(s.body.responses, s.body.summary.responses);
});

test('apply copies diet mix, turnout and scaled allergies into the event, and makes the plan stale', async () => {
  await t.plan(c, ev.id);
  const r = await t.call('POST', `/api/events/${ev.id}/responses/apply`, { cookie: c });
  assert.equal(r.status, 200);
  assert.ok(r.body.slotTurnout && Object.keys(r.body.slotTurnout).length === 3);
  assert.equal(
    Object.values(r.body.diet).reduce((a, b) => a + b, 0),
    100,
  );
  assert.ok(r.body.allergies.every(a => a.count >= 1));
  assert.equal((await t.call('GET', `/api/events/${ev.id}/plan`, { cookie: c })).body.stale, true);
  const empty = await t.preset(c, 'seminar');
  assert.equal((await t.call('POST', `/api/events/${empty.id}/responses/apply`, { cookie: c })).status, 409);
});

test('clearing answers', async () => {
  assert.equal((await t.call('DELETE', `/api/events/${ev.id}/responses`, { cookie: c })).status, 204);
  assert.equal((await t.call('GET', `/api/events/${ev.id}/responses/summary`, { cookie: c })).body.responses, 0);
});

test('custom allergies are recorded once and flagged for manual review outside the catalogue', async () => {
  const event = await t.preset(c, 'fest');
  const base = `/api/events/${event.id}`;
  const invite = await t.call('POST', base + '/rsvp-links', { cookie: c });
  const result = await t.call('POST', `/api/rsvp/${invite.body.token}/join`, {
    body: answer({ otherAllergies: ' Corn, peanut, CORN, mustard ' }),
  });
  assert.ok(result.body.ticket, JSON.stringify(result.body));
  const list = await t.call('GET', base + '/responses', { cookie: c });
  assert.deepEqual(list.body.responses[0].allergies, ['peanut', 'corn', 'mustard']);
  const applied = await t.call('POST', base + '/responses/apply', { cookie: c });
  assert.deepEqual(
    applied.body.allergies.map(a => a.allergen),
    ['peanut'],
  );
});

test('explicit no allergies is distinct from skipping and rejects conflicting answers', async () => {
  const event = await t.preset(c, 'fest');
  const base = `/api/events/${event.id}`;
  const invite = await t.call('POST', base + '/rsvp-links', { cookie: c });
  const send = over => t.call('POST', `/api/rsvp/${invite.body.token}`, { body: answer({ allergies: [], ...over }) });
  assert.equal((await send({ noAllergies: true, allergies: ['egg'] })).status, 400);
  assert.equal((await send({ noAllergies: true, otherAllergies: 'corn' })).status, 400);
  assert.equal((await send({ noAllergies: true, name: 'Confirmed' })).status, 201);
  assert.equal((await send({ name: 'Skipped' })).status, 201);
  const list = await t.call('GET', base + '/responses', { cookie: c });
  assert.deepEqual(Object.fromEntries(list.body.responses.map(r => [r.name, r.noAllergies])), {
    Confirmed: true,
    Skipped: false,
  });
});

test('the public answer endpoint is rate limited per link', async () => {
  const limited = await createTestApp({ RATE_RSVP_MAX: '3' });
  try {
    const oc = await limited.organiser();
    const e = await limited.preset(oc, 'seminar');
    const l = (await limited.call('POST', `/api/events/${e.id}/rsvp-links`, { cookie: oc })).body;
    const l2 = (await limited.call('POST', `/api/events/${e.id}/rsvp-links`, { cookie: oc })).body;
    const body = { name: 'A', diet: 'veg', attend: { lunch: true } };
    const codes = [];
    for (let i = 0; i < 5; i++) codes.push((await limited.call('POST', `/api/rsvp/${l.token}`, { body })).status);
    assert.deepEqual(codes, [201, 201, 201, 429, 429]);
    assert.equal(
      (await limited.call('POST', `/api/rsvp/${l2.token}`, { body })).status,
      201,
      'another link has its own allowance',
    );
  } finally {
    await limited.close();
  }
});

test('answers close once orders are confirmed', async () => {
  const oc = await t.organiser();
  const e = await t.preset(oc, 'seminar', { date: '2026-12-28' });
  const l = (await t.call('POST', `/api/events/${e.id}/rsvp-links`, { cookie: oc })).body;
  const p = await t.plan(oc, e.id);
  assert.equal((await t.confirm(oc, e.id, p.version)).status, 201);
  const r = await t.call('POST', `/api/rsvp/${l.token}`, {
    body: { name: 'Late', diet: 'veg', attend: { lunch: true } },
  });
  assert.equal(r.status, 409);
});
