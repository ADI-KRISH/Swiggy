// @ts-check
import { conflict, notFound } from '../../errors.js';
import { getOwned } from '../events/service.js';
import { latestPlan } from '../plans/repo.js';

const toPickup = r => ({
  id: r.id,
  partnerId: r.partner_id,
  meals: r.meals,
  kg: Number(r.kg),
  status: r.status,
  createdAt: r.created_at.toISOString(),
});

export async function getSurplus({ sql }, organiserId, eventId) {
  await getOwned(sql, eventId, organiserId);
  const plan = await latestPlan(sql, eventId);
  if (!plan) throw notFound('No plan yet. Create one first.');
  const [pickup] =
    await sql`SELECT * FROM surplus_pickups WHERE event_id = ${eventId} ORDER BY created_at DESC LIMIT 1`;
  return { sample: true, surplus: plan.result.surplus, pickup: pickup ? toPickup(pickup) : null };
}

/** Simulated: books the nearest rescue partner that can take the spare meals. Nothing is really collected. */
export async function requestPickup({ sql }, organiserId, eventId) {
  return sql.begin(async tx => {
    await getOwned(tx, eventId, organiserId, { lock: true });
    const plan = await latestPlan(tx, eventId);
    if (!plan) throw notFound('No plan yet. Create one first.');
    const { surplus } = plan.result;
    if (!surplus.partner) throw conflict(`No food rescue partner can take ${surplus.meals} spare meals`);
    const [existing] = await tx`SELECT 1 FROM surplus_pickups WHERE event_id = ${eventId} AND status <> 'cancelled'`;
    if (existing) throw conflict('A pickup is already requested for this event');
    const [row] = await tx`INSERT INTO surplus_pickups (event_id, partner_id, meals, kg, status)
      VALUES (${eventId}, ${surplus.partner.id}, ${surplus.meals}, ${surplus.kg}, 'requested') RETURNING *`;
    return { ...toPickup(row), partner: surplus.partner.name, sample: true };
  });
}
