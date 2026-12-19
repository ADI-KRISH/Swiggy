// @ts-check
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

/** Meals already confirmed for each kitchen and slot by OTHER events on the same date. */
export async function committedMeals(q, date, exceptEventId) {
  return q`SELECT o.restaurant_id, o.slot, sum(o.qty)::int AS meals
    FROM orders o JOIN events e ON e.id = o.event_id
    WHERE e.event_date = ${date} AND e.id <> ${exceptEventId} AND o.status <> 'cancelled'
    GROUP BY o.restaurant_id, o.slot`;
}
