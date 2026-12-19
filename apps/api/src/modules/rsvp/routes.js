// @ts-check
import { idParam } from '../events/schemas.js';
import { answerBody, tokenParam, linkParams, listQuery, simulateBody } from './schemas.js';
import * as svc from './service.js';

export async function rsvpRoutes(app) {
  const auth = { preHandler: app.authenticate };
  const uid = req => req.user.sub;
  const rsvpLimit = {
    rateLimit: {
      max: app.ctx.config.RATE_RSVP_MAX ?? 30,
      timeWindow: '1 minute',
      keyGenerator: req => `${req.ip}:${req.params?.token ?? ''}`, // per IP and per link
    },
  };

  // Organiser side
  app.post('/events/:id/rsvp-links', { ...auth, schema: { params: idParam } }, async (req, reply) =>
    reply.code(201).send(await svc.createLink(app.ctx, uid(req), req.params.id)),
  );
  app.get('/events/:id/rsvp-links', { ...auth, schema: { params: idParam } }, async req => ({
    links: await svc.listLinks(app.ctx, uid(req), req.params.id),
  }));
  app.delete('/events/:id/rsvp-links/:linkId', { ...auth, schema: { params: linkParams } }, async (req, reply) => {
    await svc.revokeLink(app.ctx, uid(req), req.params.id, req.params.linkId);
    return reply.code(204).send();
  });
  app.get('/events/:id/responses', { ...auth, schema: { params: idParam, querystring: listQuery } }, async req =>
    svc.listResponses(app.ctx, uid(req), req.params.id, req.query),
  );
  app.get('/events/:id/responses/summary', { ...auth, schema: { params: idParam } }, async req =>
    svc.summary(app.ctx, uid(req), req.params.id),
  );
  app.post(
    '/events/:id/responses/simulate',
    { ...auth, schema: { params: idParam, body: simulateBody } },
    async (req, reply) => reply.code(201).send(await svc.simulate(app.ctx, uid(req), req.params.id, req.body)),
  );
  app.post('/events/:id/responses/apply', { ...auth, schema: { params: idParam } }, async req =>
    svc.apply(app.ctx, uid(req), req.params.id),
  );
  app.delete('/events/:id/responses', { ...auth, schema: { params: idParam } }, async (req, reply) => {
    await svc.clear(app.ctx, uid(req), req.params.id);
    return reply.code(204).send();
  });

  // Public side: attendees, no login
  app.get('/rsvp/:token', { config: rsvpLimit, schema: { params: tokenParam } }, async req =>
    svc.publicForm(app.ctx, req.params.token),
  );
  app.post(
    '/rsvp/:token',
    { config: rsvpLimit, schema: { params: tokenParam, body: answerBody } },
    async (req, reply) => reply.code(201).send(await svc.submitAnswer(app.ctx, req.params.token, req.body)),
  );
}
