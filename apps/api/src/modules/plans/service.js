// @ts-check
import { createHash } from 'node:crypto';
import { planEvent, toCSV, capacityOf } from '@eventmode/engine';
import { loadCatalog, loadPartners } from '../catalog/repo.js';
import { planInputs, getOwned } from '../events/service.js';
import * as events from '../events/repo.js';
import * as repo from './repo.js';
import { notFound } from '../../errors.js';

/** JSON with sorted keys, so the same inputs always hash the same. */
export function stable(v) {
  if (Array.isArray(v)) return `[${v.map(stable).join(',')}]`;
  if (v && typeof v === 'object')
    return `{${Object.keys(v)
      .sort()
      .map(k => `${JSON.stringify(k)}:${stable(v[k])}`)
      .join(',')}}`;
  return JSON.stringify(v) ?? 'null';
}
export const hashInputs = inputs => createHash('sha256').update(stable(inputs)).digest('hex');

/** Catalogue copy with meals promised to other events taken off each kitchen's capacity. Never mutates shared data. */
export async function catalogFor(q, event) {
  const [catalog, partners, committed] = await Promise.all([
    loadCatalog(q),
    loadPartners(q),
    repo.committedMeals(q, event.date, event.id),
  ]);
  const restaurants = catalog.map(r => {
    const slotCapacity = {};
    for (const c of committed.filter(c => c.restaurant_id === r.id))
      slotCapacity[c.slot] = Math.max(0, capacityOf(r, c.slot) - c.meals);
    return Object.keys(slotCapacity).length ? { ...r, slotCapacity } : r;
  });
  return { restaurants, partners };
}

/** Runs the engine with the server clock and stores a new plan version. */
export async function createPlan({ sql, now }, organiserId, eventId, q = sql) {
  const event = await getOwned(q, eventId, organiserId);
  return planAndStore(q, event, now());
}

export async function planAndStore(q, event, at) {
  const { restaurants, partners } = await catalogFor(q, event);
  const inputs = planInputs(event);
  const result = planEvent({ ...inputs }, restaurants, partners, at);
  const plan = await repo.insertPlan(q, event.id, inputs, hashInputs(inputs), result);
  if (event.status === 'draft') await events.setStatus(q, event.id, 'planned');
  return { ...view(plan, event), stale: false };
}

const view = (plan, event) => ({
  version: plan.version,
  createdAt: plan.createdAt,
  stale: plan.inputsHash !== hashInputs(planInputs(event)),
  sample: true,
  plan: plan.result,
});

export async function getPlan({ sql }, organiserId, eventId) {
  const event = await getOwned(sql, eventId, organiserId);
  const plan = await repo.latestPlan(sql, eventId);
  if (!plan) throw notFound('No plan yet. Create one first.');
  return view(plan, event);
}

export async function planCsv(ctx, organiserId, eventId) {
  const { plan } = await getPlan(ctx, organiserId, eventId);
  return toCSV(plan);
}

export { view as planView };
