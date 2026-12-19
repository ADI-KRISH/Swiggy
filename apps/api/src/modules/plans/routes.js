// @ts-check
import { idParam } from '../events/schemas.js';
import { createPlan, getPlan, planCsv } from './service.js';

export async function planRoutes(app) {
  const auth = { preHandler: app.authenticate };
  const params = { params: idParam };

  app.post('/events/:id/plan', { ...auth, schema: params }, async (req, reply) =>
    reply.code(201).send(await createPlan(app.ctx, req.user.sub, req.params.id)),
  );
  app.get('/events/:id/plan', { ...auth, schema: params }, async req => getPlan(app.ctx, req.user.sub, req.params.id));
  app.get('/events/:id/plan.csv', { ...auth, schema: params }, async (req, reply) => {
    const csv = await planCsv(app.ctx, req.user.sub, req.params.id);
    return reply
      .header('Content-Type', 'text/csv; charset=utf-8')
      .header('Content-Disposition', 'attachment; filename="event-mode-plan.csv"')
      .send(csv);
  });
}
