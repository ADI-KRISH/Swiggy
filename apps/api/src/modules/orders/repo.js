// @ts-check
const iso = d => d.toISOString();

export async function listOrders(q, eventId) {
  const orders = await q`SELECT o.*, r.name AS restaurant FROM orders o JOIN restaurants r ON r.id = o.restaurant_id
    WHERE o.event_id = ${eventId} ORDER BY o.created_at, o.code`;
  if (!orders.length) return [];
  const ids = orders.map(o => o.id);
  const [items, deliveries] = await Promise.all([
    q`SELECT i.*, p.name AS package FROM order_items i JOIN packages p ON p.id = i.package_id WHERE i.order_id IN ${q(ids)} ORDER BY p.name, i.diet`,
    q`SELECT * FROM deliveries WHERE order_id IN ${q(ids)} ORDER BY dispatch_at, batch`,
  ]);
  return orders.map(o => ({
    id: o.id,
    code: o.code,
    slot: o.slot,
    restaurantId: o.restaurant_id,
    restaurant: o.restaurant,
    qty: o.qty,
    food: o.food,
    discount: o.discount,
    rewards: o.rewards,
    delivery: o.delivery,
    gst: o.gst,
    total: o.total,
    status: o.status,
    items: items
      .filter(i => i.order_id === o.id)
      .map(i => ({
        packageId: i.package_id,
        package: i.package,
        diet: i.diet,
        servedAs: i.served_as,
        allergyGroup: i.allergy_group,
        qty: i.qty,
        unitPrice: i.unit_price,
      })),
    deliveries: deliveries.filter(d => d.order_id === o.id).map(toDelivery),
  }));
}

export const toDelivery = d => ({
  id: d.id,
  batch: d.batch,
  meals: d.meals,
  dispatchAt: iso(d.dispatch_at),
  arriveAt: iso(d.arrive_at),
  serveAt: iso(d.serve_at),
  delayMin: d.delay_min,
  status: d.status,
});

export async function insertOrder(q, o) {
  const [row] =
    await q`INSERT INTO orders (event_id, plan_id, restaurant_id, slot, code, qty, food, discount, rewards, delivery, gst, total)
    VALUES (${o.eventId}, ${o.planId}, ${o.restaurantId}, ${o.slot}, ${o.code}, ${o.qty}, ${o.food}, ${o.discount}, ${o.rewards}, ${o.delivery}, ${o.gst}, ${o.total})
    RETURNING id`;
  for (const i of o.items) {
    await q`INSERT INTO order_items (order_id, package_id, diet, served_as, allergy_group, qty, unit_price)
      VALUES (${row.id}, ${i.packageId}, ${i.diet}, ${i.servedAs}, ${i.allergyGroup ?? null}, ${i.qty}, ${i.unitPrice})`;
  }
  for (const d of o.deliveries) {
    await q`INSERT INTO deliveries (order_id, batch, meals, dispatch_at, arrive_at, serve_at)
      VALUES (${row.id}, ${d.batch}, ${d.meals}, ${d.dispatchAt}, ${d.arriveAt}, ${d.serveAt})`;
  }
  return row.id;
}

export const getIdempotent = async (q, key) => (await q`SELECT * FROM idempotency WHERE key = ${key}`)[0] || null;
export const saveIdempotent = (q, key, organiserId, response) =>
  q`INSERT INTO idempotency (key, organiser_id, response) VALUES (${key}, ${organiserId}, ${q.json(response)})`;

export const firstDispatch = async (q, eventId) =>
  (
    await q`SELECT min(d.dispatch_at) AS at FROM deliveries d JOIN orders o ON o.id = d.order_id WHERE o.event_id = ${eventId} AND o.status <> 'cancelled'`
  )[0]?.at ?? null;

export async function cancelAll(q, eventId) {
  const rows =
    await q`UPDATE orders SET status = 'cancelled' WHERE event_id = ${eventId} AND status <> 'cancelled' RETURNING id`;
  if (rows.length)
    await q`UPDATE deliveries SET status = 'cancelled', updated_at = now() WHERE order_id IN ${q(rows.map(r => r.id))}`;
  return rows.length;
}
