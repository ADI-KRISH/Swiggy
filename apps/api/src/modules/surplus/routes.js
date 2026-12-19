// @ts-check
import { idParam } from '../events/schemas.js';
import { getSurplus, requestPickup } from './service.js';

export async function surplusRoutes(app) {
  const auth = { preHandler: app.authenticate };
  app.get('/events/:id/surplus', { ...auth, schema: { params: idParam } }, async req =>
    getSurplus(app.ctx, req.user.sub, req.params.id),
  );
  app.post('/events/:id/surplus/pickup', { ...auth, schema: { params: idParam } }, async (req, reply) =>
    reply.code(201).send(await requestPickup(app.ctx, req.user.sub, req.params.id)),
  );
}
