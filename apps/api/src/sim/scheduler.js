// @ts-check
import { tick } from './deliveries.js';

/** Ticks every confirmed or live event. Events with a pinned clock keep it; the rest follow real time. */
export function startSimulator(ctx, log) {
  let running = false;
  const run = async () => {
    if (running) return; // never overlap with a slow tick
    running = true;
    try {
      const rows = await ctx.sql`SELECT id, sim_clock FROM events WHERE status IN ('confirmed', 'live')`;
      for (const e of rows) await tick(ctx, e.id, e.sim_clock ?? ctx.now());
    } catch (err) {
      log.error(err, 'simulator tick failed');
    } finally {
      running = false;
    }
  };
  const timer = setInterval(run, ctx.config.SIM_TICK_MS);
  timer.unref();
  return { stop: () => clearInterval(timer), runOnce: run };
}
