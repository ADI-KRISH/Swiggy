// @ts-check
import { DEMO_DOMAIN } from '../../demo.js';
const toPlan = r => ({
  id: r.id,
  eventId: r.event_id,
  version: r.version,
  inputs: r.inputs,
  inputsHash: r.inputs_hash,
  result: r.result,
  createdAt: r.created_at.toISOString(),
});

export async function latestPlan(q, eventId) {
  const [r] = await q`SELECT * FROM plans WHERE event_id = ${eventId} ORDER BY version DESC LIMIT 1`;
  return r ? toPlan(r) : null;
}

export async function insertPlan(q, eventId, inputs, hash, result) {
  const [r] = await q`INSERT INTO plans (event_id, version, inputs, inputs_hash, result)
    VALUES (${eventId}, COALESCE((SELECT max(version) FROM plans WHERE event_id = ${eventId}), 0) + 1, ${q.json(inputs)}, ${hash}, ${q.json(result)})
    RETURNING *`;
  return toPlan(r);
}

/**
 * Meals already confirmed for each kitchen and slot by OTHER events on the same date.
 * Throwaway demo organisers only share capacity with themselves: otherwise one judge confirming the sample
 * event on the shared sample date would leave every later judge with meals no kitchen can take.
 */
export async function committedMeals(q, date, exceptEventId) {
  const demo = '%@' + DEMO_DOMAIN;
  return q`SELECT o.restaurant_id, o.slot, sum(o.qty)::int AS meals
    FROM orders o
    JOIN events e ON e.id = o.event_id
    JOIN organisers other ON other.id = e.organiser_id
    JOIN events mine ON mine.id = ${exceptEventId}
    JOIN organisers me ON me.id = mine.organiser_id
    WHERE e.event_date = ${date} AND e.id <> ${exceptEventId} AND o.status <> 'cancelled'
      AND (other.id = me.id OR (other.email NOT LIKE ${demo} AND me.email NOT LIKE ${demo}))
    GROUP BY o.restaurant_id, o.slot`;
}
