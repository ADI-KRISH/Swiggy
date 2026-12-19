// @ts-check
import { planEvent } from '@eventmode/engine';
import { AppError, conflict, outOfDate } from '../../errors.js';
import { getOwned, planInputs } from '../events/service.js';
import * as events from '../events/repo.js';
import { latestPlan, insertPlan } from '../plans/repo.js';
import { catalogFor, hashInputs, planView, stable } from '../plans/service.js';
import * as repo from './repo.js';
import { minutesToDate } from './time.js';

/**
 * Confirms every order of the latest plan. All or nothing, in one transaction, and safe to retry
 * with the same Idempotency-Key (the stored response comes back).
 */
export async function confirm(ctx, organiserId, eventId, { planVersion }, key) {
  const { sql, now } = ctx;
  const out = await sql.begin(async tx => {
    const event = await getOwned(tx, eventId, organiserId, { lock: true });
    const seen = await repo.getIdempotent(tx, key);
    if (seen) {
      if (seen.organiser_id !== organiserId || seen.response.eventId !== eventId)
        throw conflict('This Idempotency-Key was used for something else');
      return { replay: true, body: seen.response };
    }
    if (!['draft', 'planned'].includes(event.status)) throw conflict(`This event is already ${event.status}`);
    // Two events booking the same kitchen on the same day must not both see the same free capacity.
    await tx`SELECT pg_advisory_xact_lock(hashtext(${'capacity:' + event.date}))`;

    const stored = await latestPlan(tx, eventId);
    if (!stored) throw outOfDate('There is no plan yet. Create one first.');
    if (stored.version !== planVersion)
      throw outOfDate('The plan changed since you looked at it. Review the latest version.', {
        latestVersion: stored.version,
      });
    if (stored.inputsHash !== hashInputs(planInputs(event)))
      throw outOfDate('The event changed after this plan was made. Plan again.', { latestVersion: stored.version });

    // Lead times depend on the clock, so plan again now. Kitchens may have dropped out since the organiser looked.
    const { restaurants, partners } = await catalogFor(tx, event);
    const inputs = planInputs(event);
    const result = planEvent({ ...inputs }, restaurants, partners, now());
    let plan = stored;
    // The stored copy went through JSON, so compare like with like (JSON drops undefined fields).
    if (stable(JSON.parse(JSON.stringify(result))) !== stable(stored.result)) {
      plan = await insertPlan(tx, eventId, inputs, hashInputs(inputs), result);
      if (result.totals.meals !== stored.result.totals.meals) {
        return { outOfDate: planView(plan, event) }; // committed, so the new version is what the organiser sees next
      }
    }
    if (result.warnings.some(w => w.type === 'unmet'))
      throw conflict(
        'Some meals have no kitchen that fits. Change the plan before confirming.',
        result.warnings.filter(w => w.type === 'unmet'),
      );

    const code = event.id.slice(0, 4).toUpperCase();
    let n = 0;
    for (const o of result.orders) {
      const items = result.assignments.filter(a => a.slot === o.slot && a.restaurantId === o.restaurantId);
      const trips = result.schedule.filter(s => s.slot === o.slot && s.restaurantId === o.restaurantId);
      await repo.insertOrder(tx, {
        eventId,
        planId: plan.id,
        restaurantId: o.restaurantId,
        slot: o.slot,
        code: `EM-${code}-${++n}`,
        qty: o.qty,
        food: o.food,
        discount: o.discount,
        rewards: o.rewards,
        delivery: o.delivery,
        gst: o.gst,
        total: o.total,
        items,
        deliveries: trips.map(t => ({
          batch: t.batch,
          meals: t.meals,
          dispatchAt: minutesToDate(event.date, t.dispatch),
          arriveAt: minutesToDate(event.date, t.arrive),
          serveAt: minutesToDate(event.date, t.serve),
        })),
      });
    }
    await events.setStatus(tx, eventId, 'confirmed');
    const body = { eventId, planVersion: plan.version, simulated: true, orders: await repo.listOrders(tx, eventId) };
    await repo.saveIdempotent(tx, key, organiserId, body);
    return { replay: false, body };
  });
  if (out.outOfDate)
    throw new AppError(
      409,
      'PLAN_OUT_OF_DATE',
      'Kitchen availability changed, so the meal plan changed. Review it before confirming.',
      { plan: out.outOfDate },
    );
  return out;
}

export async function listOrders({ sql }, organiserId, eventId) {
  const event = await getOwned(sql, eventId, organiserId);
  return { eventStatus: event.status, simulated: true, orders: await repo.listOrders(sql, eventId) };
}

/** Cancel everything, but only before the first dispatch time (by the event's own clock). */
export async function cancel({ sql, now }, organiserId, eventId) {
  return sql.begin(async tx => {
    const event = await getOwned(tx, eventId, organiserId, { lock: true });
    const first = await repo.firstDispatch(tx, eventId);
    if (!first) throw conflict('There are no orders to cancel');
    const clock = event.simClock ? new Date(event.simClock) : now();
    if (clock >= first)
      throw conflict('The first kitchen has already started dispatching, so orders can no longer be cancelled');
    const cancelled = await repo.cancelAll(tx, eventId);
    await events.setStatus(tx, eventId, 'planned');
    return { cancelled };
  });
}
