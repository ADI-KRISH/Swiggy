// @ts-check
import { z } from 'zod';
import { idParam } from '../events/schemas.js';
import { invalid } from '../../errors.js';
import { confirm, listOrders, cancel } from './service.js';

const confirmBody = z.object({ planVersion: z.number().int().min(1) }).strict();

export async function orderRoutes(app) {
  const auth = { preHandler: app.authenticate };

  app.post(
    '/events/:id/orders/confirm',
    { ...auth, schema: { params: idParam, body: confirmBody } },
    async (req, reply) => {
      const key = req.headers['idempotency-key'];
      if (typeof key !== 'string' || key.length < 8 || key.length > 100)
        throw invalid('Idempotency-Key header is required (8 to 100 characters)');
      const { replay, body } = await confirm(app.ctx, req.user.sub, req.params.id, req.body, `${req.user.sub}:${key}`);
      return reply.code(replay ? 200 : 201).send(body);
    },
  );
  app.get('/events/:id/orders', { ...auth, schema: { params: idParam } }, async req =>
    listOrders(app.ctx, req.user.sub, req.params.id),
  );
  app.post('/events/:id/orders/cancel', { ...auth, schema: { params: idParam } }, async req =>
    cancel(app.ctx, req.user.sub, req.params.id),
  );
}
