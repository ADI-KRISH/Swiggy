// @ts-check
import { eventFromPreset } from '@eventmode/engine';
import { conflict, notFound, invalid } from '../../errors.js';
import * as repo from './repo.js';

/** Fields that change the plan. Anything else (status, clock) does not make a plan stale. */
export const PLAN_FIELDS = [
  'name',
  'type',
  'date',
  'headcount',
  'turnoutPct',
  'budget',
  'slots',
  'slotTimes',
  'diet',
  'allergies',
  'slotTurnout',
  'ecoOnly',
  'club',
  'sponsor',
  'rewardsPct',
  'excluded',
];
export const planInputs = event => Object.fromEntries(PLAN_FIELDS.map(k => [k, event[k]]));

const EDITABLE = new Set(['draft', 'planned']);
const today = now => {
  const d = now();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
};
const plusDays = (now, n) => {
  const d = now();
  d.setDate(d.getDate() + n);
  return today(() => d);
};

export async function getOwned(q, id, organiserId, opts) {
  const e = await repo.findEvent(q, id, organiserId, opts);
  if (!e) throw notFound('Event not found'); // 404, not 403: never confirm that someone else's event exists
  return e;
}

export function assertEditable(event) {
  if (!EDITABLE.has(event.status))
    throw conflict(`This event is ${event.status}. Cancel its orders before changing it.`);
}

/** Rules a single field schema cannot express. */
export function checkEvent(e) {
  const sum = Object.values(e.diet).reduce((a, b) => a + b, 0);
  if (sum <= 0) throw invalid('diet mix needs at least one percentage above 0');
  for (const k of Object.keys(e.slotTurnout || {}))
    if (!e.slots.includes(k)) throw invalid(`slotTurnout has a meal (${k}) that the event does not serve`);
  for (const k of Object.keys(e.slotTimes || {})) if (!e.slots.includes(k)) delete e.slotTimes[k];
}

export async function createEvent({ sql, now }, organiserId, body, q = sql) {
  let fields;
  if ('preset' in body) {
    fields = { ...eventFromPreset(body.preset, body.date || plusDays(now, 5)) };
    delete fields.preset;
  } else {
    fields = body;
  }
  checkEvent(fields);
  const id = await repo.insertEvent(q, organiserId, fields);
  return repo.findEvent(q, id, organiserId);
}

export const listEvents = ({ sql }, organiserId) => repo.listEvents(sql, organiserId);

export async function updateEvent({ sql }, organiserId, id, patch) {
  return sql.begin(async tx => {
    const event = await getOwned(tx, id, organiserId, { lock: true });
    assertEditable(event);
    const next = { ...event, ...patch };
    checkEvent(next);
    await repo.updateEvent(tx, id, next);
    return repo.findEvent(tx, id, organiserId);
  });
}

export async function deleteEvent({ sql }, organiserId, id) {
  await getOwned(sql, id, organiserId);
  await repo.deleteEvent(sql, id);
}

export async function setExclusion({ sql }, organiserId, id, restaurantId, excluded) {
  return sql.begin(async tx => {
    const event = await getOwned(tx, id, organiserId, { lock: true });
    assertEditable(event);
    if (!(await repo.restaurantExists(tx, restaurantId))) throw notFound('Restaurant not found');
    const set = new Set(event.excluded);
    if (excluded) set.add(restaurantId);
    else set.delete(restaurantId);
    await repo.updateEvent(tx, id, { ...event, excluded: [...set] });
    return repo.findEvent(tx, id, organiserId);
  });
}
