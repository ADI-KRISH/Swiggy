// @ts-check
import { z } from 'zod';
import { signup, keepDemo, login, me, createDemoSession } from './service.js';

const email = z.string().trim().toLowerCase().email().max(120);
const signupBody = z
  .object({
    email,
    name: z.string().trim().min(1).max(60),
    password: z.string().min(8, 'password must be at least 8 characters').max(72),
  })
  .strict();
const loginBody = z.object({ email, password: z.string().min(1).max(72) }).strict();

export async function authRoutes(app) {
  const limit = { rateLimit: { max: app.ctx.config.RATE_AUTH_MAX ?? 20, timeWindow: '1 minute' } };

  app.post('/auth/signup', { config: limit, schema: { body: signupBody } }, async (req, reply) => {
    const organiser = await signup(app.ctx, req.body);
    app.startSession(reply, organiser);
    return reply.code(201).send({ organiser });
  });
  app.post(
    '/auth/keep-demo',
    { ...limit, preHandler: app.authenticate, schema: { body: signupBody } },
    async (req, reply) => {
      const organiser = await keepDemo(app.ctx, req.user.sub, req.body);
      app.startSession(reply, organiser);
      return { organiser };
    },
  );
  app.post('/auth/login', { config: limit, schema: { body: loginBody } }, async (req, reply) => {
    const organiser = await login(app.ctx, req.body);
    app.startSession(reply, organiser);
    return { organiser };
  });
  app.post('/auth/logout', { preHandler: app.authenticate }, async (req, reply) => {
    app.ctx.disconnectSwiggy(req);
    app.endSession(reply);
    return reply.code(204).send();
  });
  app.get('/auth/me', { preHandler: app.authenticate }, async req => ({ organiser: await me(app.ctx, req.user.sub) }));
  app.post('/auth/demo', { config: limit }, async (req, reply) => {
    const { organiser, event } = await createDemoSession(app.ctx);
    app.startSession(reply, organiser);
    return reply.code(201).send({ organiser, event, sample: true });
  });
}
