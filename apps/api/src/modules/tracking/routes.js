// @ts-check
import { z } from 'zod';
import { idParam } from '../events/schemas.js';
import { getOwned } from '../events/service.js';
import * as svc from './service.js';

const clockBody = z
  .object({
    at: z
      .string()
      .datetime({ offset: true })
      .transform(s => new Date(s))
      .nullable(),
  })
  .strict();
const lateBody = z.object({ on: z.boolean() }).strict();

export async function trackingRoutes(app) {
  const auth = { preHandler: app.authenticate };
  const uid = req => req.user.sub;

  app.get('/events/:id/tracking', { ...auth, schema: { params: idParam } }, async req =>
    svc.state(app.ctx, uid(req), req.params.id),
  );
  app.post('/events/:id/sim/clock', { ...auth, schema: { params: idParam, body: clockBody } }, async req =>
    svc.setClock(app.ctx, uid(req), req.params.id, req.body.at),
  );
  app.post('/events/:id/sim/late', { ...auth, schema: { params: idParam, body: lateBody } }, async req =>
    svc.setLate(app.ctx, uid(req), req.params.id, req.body.on),
  );

  // Server-Sent Events: delivery.updated, delivery.late, order.updated, plus a heartbeat comment from the hub.
  app.get('/events/:id/tracking/stream', { ...auth, schema: { params: idParam } }, async (req, reply) => {
    await getOwned(app.ctx.sql, req.params.id, uid(req)); // 404 for someone else's event
    const snapshot = await svc.state(app.ctx, uid(req), req.params.id);
    reply.hijack();
    const res = reply.raw;
    res.writeHead(200, {
      'Content-Type': 'text/event-stream; charset=utf-8',
      'Cache-Control': 'no-cache, no-transform',
      Connection: 'keep-alive',
      'X-Accel-Buffering': 'no',
      'Access-Control-Allow-Origin': app.ctx.config.WEB_ORIGIN,
      'Access-Control-Allow-Credentials': 'true',
    });
    res.write(`event: snapshot\ndata: ${JSON.stringify(snapshot)}\n\n`);
    const off = app.hub.subscribe(req.params.id, res);
    req.raw.on('close', off);
  });
}
