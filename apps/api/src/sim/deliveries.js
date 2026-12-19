// @ts-check
// Delivery simulator. Deterministic: the outcome depends only on the stored delivery times,
// the event's clock and the "late kitchen" flag, so tests drive it by calling tick() directly.

const MIN = 60000;
export const LATE_DELAY_MIN = 18;
export const LATE_BEFORE_SERVE_MIN = 5;
const PREP_MIN = 30;

/** Kitchens that are often late (on-time rate under 90%) are the ones the late switch delays. */
export const delayFor = (onTimeRate, simLate) => (simLate && onTimeRate < 0.9 ? LATE_DELAY_MIN : 0);

/** Where one delivery is at time `at`, given its delay. */
export function statusAt(d, at, delayMin) {
  const t = at.getTime();
  const arrive = d.arrive_at.getTime() + delayMin * MIN;
  const dispatch = d.dispatch_at.getTime() + delayMin * MIN;
  if (t >= arrive) return 'delivered';
  if (t >= d.serve_at.getTime() - LATE_BEFORE_SERVE_MIN * MIN) return 'late'; // should be here by now and is not
  if (t >= dispatch) return 'on_the_way';
  if (t >= d.dispatch_at.getTime() - PREP_MIN * MIN) return 'preparing';
  return 'confirmed';
}

/** One order's status from its deliveries. */
export function orderStatus(statuses) {
  const live = statuses.filter(s => s !== 'cancelled');
  if (!live.length) return 'cancelled';
  if (live.every(s => s === 'delivered')) return 'delivered';
  if (live.includes('late')) return 'late';
  if (live.includes('on_the_way')) return 'on_the_way';
  if (live.some(s => s !== 'confirmed')) return 'preparing';
  return 'confirmed';
}

/**
 * Moves every delivery of an event to where it should be at `at`, saves what changed and publishes it.
 * @returns {Promise<{ changed: number }>}
 */
export async function tick({ sql, hub }, eventId, at) {
  return sql.begin(async tx => {
    const [event] = await tx`SELECT id, status, sim_late FROM events WHERE id = ${eventId} FOR UPDATE`;
    if (!event) return { changed: 0 };
    const rows = await tx`SELECT d.*, o.id AS oid, o.status AS ostatus, r.on_time_rate
      FROM deliveries d JOIN orders o ON o.id = d.order_id JOIN restaurants r ON r.id = o.restaurant_id
      WHERE o.event_id = ${eventId} AND d.status <> 'cancelled'`;
    const messages = [];
    const byOrder = new Map();
    let changed = 0;
    for (const d of rows) {
      const delay = delayFor(Number(d.on_time_rate), event.sim_late);
      const status = statusAt(d, at, delay);
      if (status !== d.status || delay !== d.delay_min) {
        await tx`UPDATE deliveries SET status = ${status}, delay_min = ${delay}, updated_at = now() WHERE id = ${d.id}`;
        changed++;
        messages.push([
          status === 'late' && d.status !== 'late' ? 'delivery.late' : 'delivery.updated',
          { orderId: d.oid, deliveryId: d.id, batch: d.batch, status, delayMin: delay },
        ]);
      }
      byOrder.set(d.oid, { before: d.ostatus, statuses: [...(byOrder.get(d.oid)?.statuses || []), status] });
    }
    const all = [];
    for (const [oid, { before, statuses }] of byOrder) {
      const next = orderStatus(statuses);
      all.push(next);
      if (next !== before) {
        await tx`UPDATE orders SET status = ${next} WHERE id = ${oid}`;
        messages.push(['order.updated', { orderId: oid, status: next }]);
      }
    }
    if (['confirmed', 'live', 'done'].includes(event.status) && all.length) {
      const next = all.every(s => s === 'delivered')
        ? 'done'
        : all.every(s => s === 'confirmed')
          ? 'confirmed'
          : 'live';
      if (next !== event.status) await tx`UPDATE events SET status = ${next}, updated_at = now() WHERE id = ${eventId}`;
    }
    // Publish after the writes are in; the transaction is still open but these are only in-memory sends,
    // and a rollback here would be a bug we want to see in tests rather than hide.
    for (const [type, data] of messages) hub.publish(eventId, type, { ...data, at: at.toISOString() });
    return { changed };
  });
}
