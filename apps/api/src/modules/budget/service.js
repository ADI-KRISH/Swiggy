// @ts-check
import { notFound } from '../../errors.js';
import { getOwned } from '../events/service.js';
import { latestPlan } from '../plans/repo.js';
import { planView } from '../plans/service.js';

const toContribution = c => ({
  id: c.id,
  payer: c.payer,
  payerName: c.payer_name,
  amount: c.amount,
  status: c.status,
  createdAt: c.created_at.toISOString(),
});

async function load(sql, organiserId, eventId) {
  const event = await getOwned(sql, eventId, organiserId);
  const stored = await latestPlan(sql, eventId);
  if (!stored) throw notFound('No plan yet. Create one first.');
  const contributions = (await sql`SELECT * FROM contributions WHERE event_id = ${eventId} ORDER BY created_at`).map(
    toContribution,
  );
  return { event, plan: planView(stored, event), contributions };
}

function paid(contributions) {
  const by = { club: 0, sponsor: 0, attendee: 0 };
  for (const c of contributions) if (c.status === 'paid_simulated') by[c.payer] += c.amount;
  return { ...by, total: by.club + by.sponsor + by.attendee };
}

function perSlot(orders) {
  const out = {};
  for (const o of orders) out[o.slot] = (out[o.slot] || 0) + o.total;
  return out;
}

export async function getBudget({ sql }, organiserId, eventId) {
  const { plan, contributions } = await load(sql, organiserId, eventId);
  const r = plan.plan;
  const p = paid(contributions);
  return {
    sample: true,
    planVersion: plan.version,
    stale: plan.stale,
    summary: r.budget,
    breakdown: { ...r.totals, perSlot: perSlot(r.orders) },
    savings: r.savings,
    contributions: { items: contributions, paid: p, outstanding: Math.max(0, r.totals.total - p.total) },
  };
}

export async function addContribution({ sql }, organiserId, eventId, body) {
  await getOwned(sql, eventId, organiserId);
  const [row] = await sql`INSERT INTO contributions (event_id, payer, payer_name, amount, status)
    VALUES (${eventId}, ${body.payer}, ${body.payerName}, ${body.amount}, 'paid_simulated') RETURNING *`; // simulated: paid at once
  return toContribution(row);
}

export async function accountsSummary({ sql, now }, organiserId, eventId) {
  const { event, plan, contributions } = await load(sql, organiserId, eventId);
  const r = plan.plan;
  const orders =
    await sql`SELECT code, slot, restaurant_id FROM orders WHERE event_id = ${eventId} AND status <> 'cancelled'`;
  const code = (slot, rid) => orders.find(o => o.slot === slot && o.restaurant_id === rid)?.code ?? null;
  const p = paid(contributions);
  return {
    sample: true,
    note: 'Simulated figures for a prototype. Not a tax invoice.',
    generatedAt: now().toISOString(),
    event: {
      name: event.name,
      type: event.type,
      date: event.date,
      headcount: event.headcount,
      turnoutPct: event.turnoutPct,
      status: event.status,
    },
    planVersion: plan.version,
    stale: plan.stale,
    kitchens: r.orders.map(o => ({
      orderCode: code(o.slot, o.restaurantId),
      slot: o.slot,
      restaurant: o.restaurant,
      meals: o.qty,
      food: o.food,
      discount: o.discount,
      rewards: o.rewards,
      delivery: o.delivery,
      gst: o.gst,
      total: o.total,
    })),
    totals: r.totals,
    funding: {
      budget: r.budget.budget,
      club: r.budget.club,
      sponsor: r.budget.sponsor,
      perAttendee: r.budget.perAttendee,
      fundsLeft: r.budget.fundsLeft,
    },
    paid: p,
    contributions,
  };
}

export function accountsCsv(s) {
  const esc = v => (/[",\n]/.test(String(v ?? '')) ? `"${String(v).replace(/"/g, '""')}"` : String(v ?? ''));
  const rows = [
    [`Event Mode accounts summary (simulated)`, s.event.name, s.event.date],
    [],
    ['Order', 'Meal', 'Kitchen', 'Meals', 'Food (INR)', 'Discount', 'Rewards', 'Delivery', 'GST', 'Total'],
    ...s.kitchens.map(k => [
      k.orderCode,
      k.slot,
      k.restaurant,
      k.meals,
      k.food,
      k.discount,
      k.rewards,
      k.delivery,
      k.gst,
      k.total,
    ]),
    [
      '',
      '',
      'Total',
      s.totals.meals,
      s.totals.food,
      s.totals.discount,
      s.totals.rewards,
      s.totals.delivery,
      s.totals.gst,
      s.totals.total,
    ],
    [],
    ['Budget', s.funding.budget],
    ['Club fund', s.funding.club],
    ['Sponsor', s.funding.sponsor],
    ['Per attendee share', s.funding.perAttendee],
    ['Paid so far (simulated)', s.paid.total],
  ];
  return rows.map(r => r.map(esc).join(',')).join('\n');
}
