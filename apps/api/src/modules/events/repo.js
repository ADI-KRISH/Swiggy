// @ts-check
function toEvent(r, allergies) {
  return {
    id: r.id,
    name: r.name,
    type: r.type,
    date: r.date_str,
    headcount: r.headcount,
    turnoutPct: r.turnout_pct,
    budget: r.budget,
    slots: r.slots,
    slotTimes: r.slot_times,
    diet: r.diet,
    allergies: allergies.map(a => ({ allergen: a.allergen, count: a.count, diet: a.diet })),
    slotTurnout: r.slot_turnout,
    ecoOnly: r.eco_only,
    club: r.club_fund,
    sponsor: r.sponsor_fund,
    rewardsPct: r.rewards_pct,
    excluded: r.excluded_restaurants,
    status: r.status,
    simClock: r.sim_clock ? r.sim_clock.toISOString() : null,
    simLate: r.sim_late,
    createdAt: r.created_at.toISOString(),
    updatedAt: r.updated_at.toISOString(),
  };
}

async function withAllergies(q, rows) {
  if (!rows.length) return [];
  const ids = rows.map(r => r.id);
  const al = await q`SELECT * FROM allergy_groups WHERE event_id IN ${q(ids)} ORDER BY allergen`;
  return rows.map(r =>
    toEvent(
      r,
      al.filter(a => a.event_id === r.id),
    ),
  );
}

export async function insertEvent(q, organiserId, e) {
  const [row] =
    await q`INSERT INTO events (organiser_id, name, type, event_date, headcount, turnout_pct, budget, slots, slot_times, diet,
      slot_turnout, eco_only, club_fund, sponsor_fund, rewards_pct, excluded_restaurants)
    VALUES (${organiserId}, ${e.name}, ${e.type}, ${e.date}, ${e.headcount}, ${e.turnoutPct}, ${e.budget}, ${e.slots}, ${q.json(e.slotTimes)},
      ${q.json(e.diet)}, ${e.slotTurnout ? q.json(e.slotTurnout) : null}, ${e.ecoOnly}, ${e.club}, ${e.sponsor}, ${e.rewardsPct}, ${e.excluded})
    RETURNING id`;
  await replaceAllergies(q, row.id, e.allergies);
  return row.id;
}

export async function replaceAllergies(q, eventId, allergies) {
  await q`DELETE FROM allergy_groups WHERE event_id = ${eventId}`;
  for (const a of allergies) {
    await q`INSERT INTO allergy_groups (event_id, allergen, count, diet) VALUES (${eventId}, ${a.allergen}, ${a.count}, ${a.diet})`;
  }
}

/** Returns the event only if it belongs to the organiser. Pass lock=true inside a transaction to hold the row. */
export async function findEvent(q, id, organiserId, { lock = false } = {}) {
  const rows = lock
    ? await q`SELECT e.*, to_char(e.event_date, 'YYYY-MM-DD') AS date_str FROM events e WHERE e.id = ${id} AND e.organiser_id = ${organiserId} FOR UPDATE`
    : await q`SELECT e.*, to_char(e.event_date, 'YYYY-MM-DD') AS date_str FROM events e WHERE e.id = ${id} AND e.organiser_id = ${organiserId}`;
  return (await withAllergies(q, rows))[0] || null;
}

export async function listEvents(q, organiserId) {
  const rows =
    await q`SELECT e.*, to_char(e.event_date, 'YYYY-MM-DD') AS date_str FROM events e WHERE e.organiser_id = ${organiserId} ORDER BY e.event_date DESC, e.created_at DESC`;
  return withAllergies(q, rows);
}

export async function updateEvent(q, id, e) {
  await q`UPDATE events SET name = ${e.name}, type = ${e.type}, event_date = ${e.date}, headcount = ${e.headcount}, turnout_pct = ${e.turnoutPct},
      budget = ${e.budget}, slots = ${e.slots}, slot_times = ${q.json(e.slotTimes)}, diet = ${q.json(e.diet)},
      slot_turnout = ${e.slotTurnout ? q.json(e.slotTurnout) : null}, eco_only = ${e.ecoOnly}, club_fund = ${e.club}, sponsor_fund = ${e.sponsor},
      rewards_pct = ${e.rewardsPct}, excluded_restaurants = ${e.excluded}, updated_at = now() WHERE id = ${id}`;
  await replaceAllergies(q, id, e.allergies);
}

export const deleteEvent = (q, id) => q`DELETE FROM events WHERE id = ${id}`;
export const setStatus = (q, id, status) =>
  q`UPDATE events SET status = ${status}, updated_at = now() WHERE id = ${id}`;
export const restaurantExists = async (q, id) => (await q`SELECT 1 FROM restaurants WHERE id = ${id}`).length > 0;
