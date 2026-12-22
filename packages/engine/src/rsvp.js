// RSVP / preference collection. Attendees answer three questions (diet, allergies,
// which meals they will attend); the organiser's plan updates from the answers.

import { ALLERGENS, SLOT_DEFS } from '../data/presets.js';

export function mergeAllergies(selected, other = '') {
  const names = other.split(',').map(name => name.trim().toLowerCase().replace(/\s+/g, ' '));
  return [...new Set([...selected, ...names.filter(Boolean)])];
}

// Small seeded random generator so simulated responses are repeatable.
export function rng(seed = 1) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const FIRST = [
  'Aarav',
  'Diya',
  'Rohan',
  'Ananya',
  'Arjun',
  'Meera',
  'Nikhil',
  'Sneha',
  'Rahul',
  'Fathima',
  'Kiran',
  'Lakshmi',
  'Vivek',
  'Nandana',
  'Joel',
  'Aditi',
];

function pick(r, weights) {
  const total = Object.values(weights).reduce((a, b) => a + b, 0);
  let x = r() * total;
  for (const [k, w] of Object.entries(weights)) {
    if ((x -= w) < 0) return k;
  }
  return Object.keys(weights)[0];
}

// Make n believable answers for a demo.
export function simulateResponses(n, slots, seed = 7, mix = { veg: 52, nonveg: 38, jain: 5, vegan: 5 }) {
  const r = rng(seed);
  return Array.from({ length: n }, (_, i) => {
    const allergies = [];
    if (r() < 0.03) allergies.push('peanut');
    if (r() < 0.02) allergies.push('gluten');
    if (r() < 0.015) allergies.push('dairy');
    const attend = Object.fromEntries(
      slots.map(s => [s, r() < (s === 'breakfast' ? 0.7 : s === 'midnight' ? 0.75 : 0.9)]),
    );
    return {
      id: `sim-${seed}-${i}`,
      name: `${FIRST[Math.floor(r() * FIRST.length)]} ${String.fromCharCode(65 + Math.floor(r() * 26))}.`,
      diet: pick(r, mix),
      allergies,
      attend,
      simulated: true,
    };
  });
}

// Turn answers into the numbers the planner needs.
export function aggregate(responses, slots) {
  const n = responses.length;
  if (!n) return null;
  const counts = { veg: 0, nonveg: 0, jain: 0, vegan: 0 };
  const allergy = Object.create(null);
  const dietOf = Object.create(null);
  for (const x of responses) {
    counts[x.diet] = (counts[x.diet] || 0) + 1;
    for (const a of x.allergies) {
      allergy[a] = (allergy[a] || 0) + 1;
      dietOf[a] = dietOf[a] || {};
      dietOf[a][x.diet] = (dietOf[a][x.diet] || 0) + 1;
    }
  }
  // Percentages that add to exactly 100.
  const keys = Object.keys(counts);
  const raw = keys.map(k => ({ k, v: (counts[k] * 100) / n }));
  const diet = Object.fromEntries(raw.map(x => [x.k, Math.floor(x.v)]));
  let rest = 100 - Object.values(diet).reduce((a, b) => a + b, 0);
  raw
    .sort((a, b) => (b.v % 1) - (a.v % 1))
    .forEach(x => {
      if (rest-- > 0) diet[x.k]++;
    });
  const slotTurnout = Object.fromEntries(
    slots.map(s => [s, Math.round((responses.filter(x => x.attend?.[s]).length * 100) / n)]),
  );
  // Allergy groups are scaled from responders to the full invite list later by the UI if needed.
  const allergies = Object.entries(allergy).map(([allergen, count]) => {
    const d = Object.entries(dietOf[allergen]).sort((a, b) => b[1] - a[1])[0][0];
    return { allergen, count, diet: d === 'nonveg' ? 'veg' : d };
  });
  return { responses: n, diet, slotTurnout, allergies };
}

export const slotLabel = id => SLOT_DEFS.find(s => s.id === id)?.label || id;

// Copy attendee answers into an event: diet mix, per-slot turnout and allergy counts
// (scaled from responders up to the full invite list). Returns a new event; null if no answers.
export function applyResponses(event, responses) {
  const agg = aggregate(responses, event.slots);
  if (!agg) return null;
  const scale = Math.max(1, event.headcount / agg.responses);
  const turnoutPct = Math.round(
    Object.values(agg.slotTurnout).reduce((a, b) => a + b, 0) / Math.max(1, event.slots.length),
  );
  return {
    ...event,
    diet: agg.diet,
    slotTurnout: agg.slotTurnout,
    turnoutPct: Math.max(1, turnoutPct),
    allergies: agg.allergies
      .filter(a => ALLERGENS.includes(a.allergen))
      .map(a => ({ ...a, count: Math.round(a.count * scale) })),
  };
}
