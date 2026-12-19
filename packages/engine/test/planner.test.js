import { test } from 'node:test';
import assert from 'node:assert/strict';
import { RESTAURANTS, RESCUE_PARTNERS } from '../data/restaurants.js';
import { PRESETS } from '../data/presets.js';
import {
  splitByPercent,
  computeDemand,
  planEvent,
  discountPct,
  slotMinutes,
  fmtTime,
  hoursUntil,
  toCSV,
  isEligible,
} from '../src/planner.js';
import { simulateResponses, aggregate } from '../src/rsvp.js';

const NOW = new Date(2026, 11, 19, 10, 0); // 19 Dec 2026, 10 AM
const ev = (p, extra = {}) => ({ ...PRESETS[p], date: '2026-12-24', excluded: [], ...extra });

test('splitByPercent always adds back to the total', () => {
  for (const total of [0, 1, 7, 99, 101, 853]) {
    const out = splitByPercent(total, { veg: 55, nonveg: 35, jain: 5, vegan: 5 });
    assert.equal(
      Object.values(out).reduce((a, b) => a + b, 0),
      total,
    );
  }
  assert.deepEqual(splitByPercent(10, { a: 0, b: 100 }), { a: 0, b: 10 });
});

test('demand adds the buffer and carves out allergy-safe meals', () => {
  const d = computeDemand(ev('fest'));
  const lunch = d.find(x => x.slot === 'lunch');
  assert.equal(lunch.expected, 680); // 800 * 85%
  assert.equal(lunch.planned, 714); // +5% buffer, rounded up
  assert.equal(
    lunch.lines.reduce((s, l) => s + l.qty, 0),
    lunch.planned,
  );
  const peanut = lunch.lines.find(l => l.allergyGroup === 'peanut');
  assert.equal(peanut.qty, 12);
  assert.deepEqual(peanut.avoid, ['peanut']);
});

test('every planned meal is assigned for the sample fest, within capacity', () => {
  const plan = planEvent(ev('fest'), RESTAURANTS, RESCUE_PARTNERS, NOW);
  assert.equal(plan.warnings.filter(w => w.type === 'unmet').length, 0);
  const planned = plan.demand.reduce((s, d) => s + d.planned, 0);
  assert.equal(plan.totals.meals, planned);
  const perRestSlot = {};
  for (const a of plan.assignments)
    perRestSlot[`${a.restaurantId}:${a.slot}`] = (perRestSlot[`${a.restaurantId}:${a.slot}`] || 0) + a.qty;
  for (const [k, q] of Object.entries(perRestSlot)) {
    const r = RESTAURANTS.find(x => x.id === k.split(':')[0]);
    assert.ok(q <= r.maxMealsPerSlot, `${k} over capacity`);
  }
});

test('allergy-safe meals never contain the allergen', () => {
  const plan = planEvent(ev('fest'), RESTAURANTS, RESCUE_PARTNERS, NOW);
  for (const a of plan.assignments.filter(x => x.avoid.length)) {
    const pkg = RESTAURANTS.flatMap(r => r.packages).find(p => p.id === a.packageId);
    for (const al of a.avoid) assert.ok(!pkg.allergens.includes(al), `${pkg.name} has ${al}`);
  }
});

test('eco-only events use only eco-packaging kitchens', () => {
  const plan = planEvent(ev('seminar'), RESTAURANTS, RESCUE_PARTNERS, NOW);
  for (const a of plan.assignments) assert.ok(RESTAURANTS.find(r => r.id === a.restaurantId).ecoPackaging);
});

test('kitchens that need more notice are left out for a last-minute event', () => {
  const soon = ev('hackathon', { date: '2026-12-19' }); // starts at 1 PM today, 3 hours away
  assert.ok(hoursUntil(soon, NOW) < 4);
  const plan = planEvent(soon, RESTAURANTS, RESCUE_PARTNERS, NOW);
  for (const a of plan.assignments) assert.ok(RESTAURANTS.find(r => r.id === a.restaurantId).prepLeadHours <= 3);
  assert.ok(plan.warnings.some(w => w.type === 'lead'));
});

test('excluding a restaurant removes it from the plan', () => {
  const plan = planEvent(ev('fest', { excluded: ['r1'] }), RESTAURANTS, RESCUE_PARTNERS, NOW);
  assert.ok(plan.assignments.every(a => a.restaurantId !== 'r1'));
});

test('order pricing: bulk discount, GST and delivery add up', () => {
  const plan = planEvent(ev('fest'), RESTAURANTS, RESCUE_PARTNERS, NOW);
  for (const o of plan.orders) {
    const r = RESTAURANTS.find(x => x.id === o.restaurantId);
    assert.equal(o.discountPct, discountPct(r, o.qty));
    assert.equal(o.total, o.food - o.discount - o.rewards + o.delivery + o.gst);
  }
  const t = plan.totals;
  assert.equal(t.total, t.food - t.discount - t.rewards + t.delivery + t.gst);
  assert.equal(discountPct(RESTAURANTS[0], 99), 0);
  assert.equal(discountPct(RESTAURANTS[0], 250), 10);
});

test('food arrives before serving time, batches stagger', () => {
  const plan = planEvent(ev('fest'), RESTAURANTS, RESCUE_PARTNERS, NOW);
  for (const s of plan.schedule) {
    assert.ok(s.arrive <= s.serve - 20);
    assert.ok(s.dispatch < s.arrive);
    assert.ok(s.meals > 0 && s.meals <= 150);
  }
});

test('budget split covers the bill', () => {
  const e = ev('fest');
  const plan = planEvent(e, RESTAURANTS, RESCUE_PARTNERS, NOW);
  const b = plan.budget;
  const attendees = Math.round((e.headcount * e.turnoutPct) / 100);
  if (b.perAttendee > 0) assert.ok(b.club + b.sponsor + b.perAttendee * attendees >= b.total);
  else assert.equal(b.fundsLeft, b.club + b.sponsor - b.total);
});

test('savings ideas are real swaps that cost less', () => {
  const plan = planEvent(ev('fest'), RESTAURANTS, RESCUE_PARTNERS, NOW);
  for (const s of plan.savings) assert.ok(s.save > 0);
});

test('midnight slot rolls into the next day', () => {
  assert.equal(slotMinutes('midnight'), 24 * 60 + 30);
  assert.equal(fmtTime(24 * 60 + 30), '12:30 AM (+1 day)');
  assert.equal(fmtTime(13 * 60), '1:00 PM');
});

test('RSVP answers are repeatable and aggregate to 100%', () => {
  const slots = ['lunch', 'dinner'];
  const a = simulateResponses(200, slots, 3),
    b = simulateResponses(200, slots, 3);
  assert.deepEqual(a, b);
  const agg = aggregate(a, slots);
  assert.equal(
    Object.values(agg.diet).reduce((x, y) => x + y, 0),
    100,
  );
  assert.ok(agg.slotTurnout.lunch > 70 && agg.slotTurnout.lunch <= 100);
  assert.equal(aggregate([], slots), null);
});

test('CSV export has one row per assignment', () => {
  const plan = planEvent(ev('seminar'), RESTAURANTS, RESCUE_PARTNERS, NOW);
  assert.equal(toCSV(plan).split('\n').length, plan.assignments.length + 1);
});

test('isEligible respects diet and slot', () => {
  const r = RESTAURANTS[0],
    p = r.packages[0];
  assert.equal(isEligible(p, r, { slot: 'breakfast', diet: 'veg', avoid: [] }, { hoursLeft: 100 }), true);
  assert.equal(isEligible(p, r, { slot: 'lunch', diet: 'veg', avoid: [] }, { hoursLeft: 100 }), false);
  assert.equal(isEligible(p, r, { slot: 'breakfast', diet: 'veg', avoid: ['coconut'] }, { hoursLeft: 100 }), false);
});

test('allergy groups fall back to a compatible diet when needed', () => {
  const plan = planEvent(ev('hackathon'), RESTAURANTS, RESCUE_PARTNERS, NOW);
  assert.equal(plan.warnings.filter(w => w.type === 'unmet').length, 0);
  const subs = plan.assignments.filter(a => a.servedAs);
  assert.ok(subs.length > 0);
  for (const a of subs) assert.ok(['vegan'].includes(a.servedAs) || a.diet === 'nonveg');
});
