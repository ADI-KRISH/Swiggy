// @ts-check
import { forbidden } from '../../errors.js';
import { getOwned } from '../events/service.js';
import { listOrders } from '../orders/repo.js';
import { tick } from '../../sim/deliveries.js';

const guardSim = ctx => {
  if (!ctx.config.simEnabled) throw forbidden('Simulation is switched off on this server');
};

export async function state(ctx, organiserId, eventId) {
  const event = await getOwned(ctx.sql, eventId, organiserId);
  const orders = await listOrders(ctx.sql, eventId);
  return {
    simulated: true,
    eventStatus: event.status,
    clock: event.simClock ?? ctx.now().toISOString(),
    clockPinned: Boolean(event.simClock),
    lateSim: event.simLate,
    orders,
  };
}

export async function setClock(ctx, organiserId, eventId, at) {
  guardSim(ctx);
  await getOwned(ctx.sql, eventId, organiserId);
  await ctx.sql`UPDATE events SET sim_clock = ${at}, updated_at = now() WHERE id = ${eventId}`;
  await tick(ctx, eventId, at ?? ctx.now());
  return state(ctx, organiserId, eventId);
}

export async function setLate(ctx, organiserId, eventId, on) {
  guardSim(ctx);
  const event = await getOwned(ctx.sql, eventId, organiserId);
  await ctx.sql`UPDATE events SET sim_late = ${on}, updated_at = now() WHERE id = ${eventId}`;
  await tick(ctx, eventId, event.simClock ? new Date(event.simClock) : ctx.now());
  return state(ctx, organiserId, eventId);
}
