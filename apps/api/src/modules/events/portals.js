import { z } from 'zod';
import { emptyOps, operate, slotLabel } from '@eventmode/engine';
import { getOwned } from './service.js';
import { idParam } from './schemas.js';
import { tokenParam, answerBody } from '../rsvp/schemas.js';
import { submitAnswer } from '../rsvp/service.js';
import { conflict, notFound, invalid } from '../../errors.js';

const uuid = z.string().uuid();
const stages = ['requested', 'accepted', 'preparing', 'ready'];
const key = req => {
  const k = req.headers['x-portal-key'];
  if (!uuid.safeParse(k).success) throw notFound('Invalid portal link');
  return k;
};

async function list(sql, event, restaurant = null) {
  return sql`select o.id,o.code,o.restaurant_id as kitchen,r.name,r.max_meals_per_slot as maximum,
coalesce(l.capacity,r.max_meals_per_slot) as capacity,o.qty,o.slot,o.kitchen_stage as stage,o.status,
(select json_agg(json_build_object('name',p.name,'qty',i.qty,'allergy',i.allergy_group)) from order_items i join packages p on p.id=i.package_id where i.order_id=o.id) items
from orders o join restaurants r on r.id=o.restaurant_id
left join partner_links l on l.restaurant_id=o.restaurant_id and l.event_id=o.event_id
where o.event_id=${event} and o.status!='cancelled' and (${restaurant}::text is null or o.restaurant_id=${restaurant})
order by r.name,o.code`;
}

export async function portalRoutes(app) {
  const { sql } = app.ctx;
  const auth = { preHandler: app.authenticate, schema: { params: idParam } };
  const endpoint = '/events/:id/portals';
  app.get(endpoint, auth, async req => {
    const id = req.params.id;
    await getOwned(sql, id, req.user.sub);
    const [e] = await sql`select pickup_point as pickup from events where id=${id}`;
    return {
      ...e,
      orders: await list(sql, id),
      links: await sql`select restaurant_id as kitchen,token from partner_links where event_id=${id}`,
    };
  });
  app.post(
    endpoint,
    {
      ...auth,
      schema: {
        params: idParam,
        body: z.union([
          z.object({ pickup: z.string().trim().max(120) }).strict(),
          z.object({ kitchen: z.string().min(1), revoke: z.boolean() }).strict(),
        ]),
      },
    },
    async req =>
      sql.begin(async tx => {
        const id = req.params.id;
        await getOwned(tx, id, req.user.sub, { lock: true });
        const { pickup, kitchen, revoke } = req.body;
        if (pickup !== undefined) {
          await tx`update events set pickup_point=${pickup} where id=${id}`;
          return { pickup };
        }
        if (revoke) {
          await tx`delete from partner_links where event_id=${id} and restaurant_id=${kitchen}`;
          return { ok: true };
        }
        const [row] = await tx`insert into partner_links(event_id,restaurant_id,capacity)
select ${id},r.id,r.max_meals_per_slot from restaurants r where r.id=${kitchen} and exists(select 1 from orders where event_id=${id} and restaurant_id=r.id and status!='cancelled')
on conflict(event_id,restaurant_id) do update set token=gen_random_uuid() returning token`;
        if (!row) throw notFound('Confirm this kitchen first');
        return row;
      }),
  );
  app.post(
    '/rsvp/:token/join',
    { config: { rateLimit: { max: 30, timeWindow: '1 minute' } }, schema: { params: tokenParam, body: answerBody } },
    async req =>
      sql.begin(async tx => {
        const [event] =
          await tx`select e.* from events e join rsvp_links l on l.event_id=e.id where l.token=${req.params.token} for update of e`;
        if (!event) throw notFound('Invitation unavailable');
        const response = await submitAnswer({ ...app.ctx, sql: tx }, req.params.token, req.body, true);
        const [row] = await tx`select data from event_operations where event_id=${event.id}`;
        const data = row?.data ?? emptyOps();
        let number = 1;
        while (data.passes[number]) number++;
        if (number > event.headcount) throw conflict('All passes have been issued. Contact the organiser.');
        operate(data, event, { type: 'issue', number });
        data.guestMeals ??= {};
        data.guestMeals[number] = response.attend;
        await tx`insert into event_operations(event_id,data) values(${event.id},${tx.json(data)}) on conflict(event_id) do update set data=excluded.data`;
        const [ticket] =
          await tx`insert into guest_tickets(response_id,guest_no) values(${response.id},${number}) returning ticket`;
        return ticket;
      }),
  );
  app.get('/guest', async (req, reply) => {
    reply.header('Cache-Control', 'no-store');
    const [row] =
      await sql`select e.name as event,to_char(e.event_date,'YYYY-MM-DD') as date,e.pickup_point as pickup,e.slots,e.slot_times,e.status,
r.name,r.diet,r.allergies,r.no_allergies as "noAllergies",r.attend,t.guest_no as number,op.data->'passes'->>(t.guest_no::text) as code,
op.data->'meals' as meals from guest_tickets t join responses r on r.id=t.response_id join events e on e.id=r.event_id join event_operations op on op.event_id=e.id
where t.ticket=${key(req)} and t.guest_no<=e.headcount and e.status!='cancelled'`;
    if (!row) throw notFound('Pass unavailable. Contact your organiser.');
    const { meals, slots, slot_times: times, attend, ...info } = row;
    return {
      ...info,
      slots: slots
        .filter(s => attend[s])
        .map(s => ({
          label: slotLabel(s),
          time: times[s],
          collected: meals?.[s]?.served.includes(String(row.number)) ?? false,
        })),
    };
  });
  app.get('/partner', async (req, reply) => {
    reply.header('Cache-Control', 'no-store');
    const [l] =
      await sql`select l.event_id,l.restaurant_id,r.name,e.name as event,to_char(e.event_date,'YYYY-MM-DD') as date,e.slot_times as times,l.capacity,r.max_meals_per_slot as maximum from partner_links l join restaurants r on r.id=l.restaurant_id join events e on e.id=l.event_id where l.token=${key(req)}`;
    if (!l) throw notFound('Kitchen link unavailable. Ask the organiser for access.');
    return { ...l, orders: await list(sql, l.event_id, l.restaurant_id) };
  });
  app.post(
    '/partner',
    {
      schema: {
        body: z.union([
          z.object({ capacity: z.number().int().positive().max(20000) }).strict(),
          z.object({ order: uuid, stage: z.enum(['accepted', 'preparing', 'ready']) }).strict(),
        ]),
      },
    },
    async req =>
      sql.begin(async tx => {
        const [l] =
          await tx`select l.*,r.max_meals_per_slot as maximum from partner_links l join restaurants r on r.id=l.restaurant_id where l.token=${key(req)} for update of l`;
        if (!l) throw notFound('Kitchen link unavailable');
        const orders = await list(tx, l.event_id, l.restaurant_id);
        const { capacity, order, stage } = req.body;
        const used = slot =>
          orders.filter(o => o.stage !== 'requested' && o.slot === slot).reduce((a, o) => a + o.qty, 0);
        if (capacity) {
          if (capacity > l.maximum || orders.some(o => used(o.slot) > capacity))
            throw invalid('Capacity must cover accepted meals and stay within kitchen limits');
          await tx`update partner_links set capacity=${capacity} where token=${l.token}`;
        } else {
          const o = orders.find(o => o.id === order);
          if (!o) throw notFound('Order unavailable');
          if (stages[stages.indexOf(o.stage) + 1] !== stage)
            throw conflict('Refresh the order and follow the preparation steps');
          if (stage === 'accepted' && used(o.slot) + o.qty > l.capacity)
            throw conflict('Insufficient capacity for this meal');
          const changed =
            await tx`update orders set kitchen_stage=${stage} where id=${order} and status!='cancelled' returning id`;
          if (!changed.length) throw conflict('Order cancelled');
        }
        return { ok: true };
      }),
  );
}
