// @ts-check
import { z } from 'zod';
import { idParam } from '../events/schemas.js';
import { getBudget, addContribution, accountsSummary, accountsCsv } from './service.js';

const contributionBody = z
  .object({
    payer: z.enum(['club', 'sponsor', 'attendee']),
    payerName: z.string().trim().min(1).max(60),
    amount: z.number().int().min(1).max(10_000_000),
  })
  .strict();
const formatQuery = z.object({ format: z.enum(['json', 'csv']).default('json') }).strict();

export async function budgetRoutes(app) {
  const auth = { preHandler: app.authenticate };
  const uid = req => req.user.sub;

  app.get('/events/:id/budget', { ...auth, schema: { params: idParam } }, async req =>
    getBudget(app.ctx, uid(req), req.params.id),
  );
  app.post(
    '/events/:id/contributions',
    { ...auth, schema: { params: idParam, body: contributionBody } },
    async (req, reply) => reply.code(201).send(await addContribution(app.ctx, uid(req), req.params.id, req.body)),
  );
  app.get(
    '/events/:id/accounts-summary',
    { ...auth, schema: { params: idParam, querystring: formatQuery } },
    async (req, reply) => {
      const s = await accountsSummary(app.ctx, uid(req), req.params.id);
      if (req.query.format === 'csv') {
        return reply
          .header('Content-Type', 'text/csv; charset=utf-8')
          .header('Content-Disposition', 'attachment; filename="event-mode-accounts.csv"')
          .send(accountsCsv(s));
      }
      return s;
    },
  );
}
