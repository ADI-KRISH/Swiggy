// @ts-check
import { createEventBody, patchEventBody, idParam, exclusionParams } from './schemas.js';
import * as svc from './service.js';

export async function eventRoutes(app) {
  const auth = { preHandler: app.authenticate };
  const uid = req => req.user.sub;

  app.post('/events', { ...auth, schema: { body: createEventBody } }, async (req, reply) =>
    reply.code(201).send(await svc.createEvent(app.ctx, uid(req), req.body)),
  );
  app.get('/events', auth, async req => ({ events: await svc.listEvents(app.ctx, uid(req)) }));
  app.get('/events/:id', { ...auth, schema: { params: idParam } }, async req =>
    svc.getOwned(app.ctx.sql, req.params.id, uid(req)),
  );
  app.patch('/events/:id', { ...auth, schema: { params: idParam, body: patchEventBody } }, async req =>
    svc.updateEvent(app.ctx, uid(req), req.params.id, req.body),
  );
  app.delete('/events/:id', { ...auth, schema: { params: idParam } }, async (req, reply) => {
    await svc.deleteEvent(app.ctx, uid(req), req.params.id);
    return reply.code(204).send();
  });
  app.post('/events/:id/exclusions/:restaurantId', { ...auth, schema: { params: exclusionParams } }, async req =>
    svc.setExclusion(app.ctx, uid(req), req.params.id, req.params.restaurantId, true),
  );
  app.delete('/events/:id/exclusions/:restaurantId', { ...auth, schema: { params: exclusionParams } }, async req =>
    svc.setExclusion(app.ctx, uid(req), req.params.id, req.params.restaurantId, false),
  );
}
