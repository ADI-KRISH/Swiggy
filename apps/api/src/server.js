// @ts-check
import Fastify from 'fastify';
import helmet from '@fastify/helmet';
import cors from '@fastify/cors';
import rateLimit from '@fastify/rate-limit';
import { installErrors, installZod } from './plugins/errors.js';
import { installAuth } from './plugins/auth.js';
import { installWeb, importMapHash } from './plugins/web.js';
import { createHub } from './plugins/sse.js';
import { swiggyRoutes } from './modules/swiggy.js';
import { copilotRoutes } from './modules/copilot.js';
import { portalRoutes } from './modules/events/portals.js';
import { operationRoutes } from './modules/events/operations.js';
import { healthRoutes } from './modules/health/routes.js';
import { authRoutes } from './modules/auth/routes.js';
import { catalogRoutes } from './modules/catalog/routes.js';
import { eventRoutes } from './modules/events/routes.js';
import { planRoutes } from './modules/plans/routes.js';
import { rsvpRoutes } from './modules/rsvp/routes.js';
import { orderRoutes } from './modules/orders/routes.js';
import { trackingRoutes } from './modules/tracking/routes.js';
import { budgetRoutes } from './modules/budget/routes.js';
import { surplusRoutes } from './modules/surplus/routes.js';

/**
 * Builds the app without listening, so tests can use `app.inject()`.
 * @param {{ config: any, sql: any, now?: () => Date, logger?: any }} opts
 */
export async function buildApp({ config, sql, now = () => new Date(), logger }) {
  const app = Fastify({
    logger: logger ?? {
      level: config.LOG_LEVEL,
      serializers: { req: req => ({ method: req.method, url: req.url.split('?')[0] }) },
      redact: ['req.headers.authorization', 'req.headers.cookie', 'req.body.password', 'res.headers["set-cookie"]'],
    },
    trustProxy: true,
    bodyLimit: 256 * 1024,
  });
  installErrors(app);
  installZod(app);

  const scriptHash = importMapHash();
  await app.register(helmet, {
    contentSecurityPolicy: {
      directives: {
        defaultSrc: ["'self'"],
        scriptSrc: ["'self'", ...(scriptHash ? [scriptHash] : [])],
        styleSrc: ["'self'", "'unsafe-inline'", 'https://fonts.googleapis.com'],
        fontSrc: ["'self'", 'https://fonts.gstatic.com'],
        imgSrc: ["'self'", 'data:'],
        connectSrc: ["'self'"],
        upgradeInsecureRequests: config.isProd ? [] : null,
      },
    },
  });
  await app.register(cors, { origin: config.WEB_ORIGIN, credentials: true });
  await app.register(rateLimit, { global: false });
  await installAuth(app, config);

  const hub = createHub();
  app.decorate('ctx', { sql, config, now, hub });
  app.decorate('hub', hub);
  const beat = setInterval(() => hub.heartbeat(), 15000);
  beat.unref();
  app.addHook('onClose', async () => {
    clearInterval(beat);
    hub.closeAll();
  });

  await app.register(healthRoutes);
  await app.register(
    async api => {
      await api.register(authRoutes);
      await api.register(catalogRoutes);
      await api.register(eventRoutes);
      await api.register(operationRoutes);
      await api.register(portalRoutes);
      await api.register(copilotRoutes);
      await api.register(swiggyRoutes);
      await api.register(planRoutes);
      await api.register(rsvpRoutes);
      await api.register(orderRoutes);
      await api.register(trackingRoutes);
      await api.register(budgetRoutes);
      await api.register(surplusRoutes);
    },
    { prefix: '/api' },
  );
  await installWeb(app);
  return app;
}
