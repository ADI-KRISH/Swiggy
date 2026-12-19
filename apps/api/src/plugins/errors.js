// @ts-check
import { AppError } from '../errors.js';

const shape = (code, message, details = []) => ({ error: { code, message, details } });

/** One error shape for everything; no stack traces leave the server. */
export function installErrors(app) {
  app.setErrorHandler((err, req, reply) => {
    if (err instanceof AppError) return reply.code(err.status).send(shape(err.code, err.message, err.details));
    if (Array.isArray(err.issues)) {
      // Zod error, passed through Fastify's validator hook.
      const i = err.issues[0];
      const where = i.path.length ? `${i.path.join('.')}: ` : '';
      return reply.code(400).send(
        shape(
          'VALIDATION_FAILED',
          `${where}${i.message}`,
          err.issues.map(x => ({ path: x.path, message: x.message })),
        ),
      );
    }
    if (err.statusCode === 429)
      return reply.code(429).send(shape('RATE_LIMITED', 'Too many requests. Please slow down.'));
    if (err.statusCode && err.statusCode < 500) {
      const code = err.statusCode === 404 ? 'NOT_FOUND' : 'VALIDATION_FAILED';
      return reply.code(err.statusCode).send(shape(code, err.message));
    }
    req.log.error(err);
    return reply.code(500).send(shape('INTERNAL', 'Something went wrong on our side.'));
  });
  app.setNotFoundHandler((req, reply) => {
    reply.code(404).send(shape('NOT_FOUND', 'Not found'));
  });
}

/** Lets Fastify validate with Zod schemas directly (routes pass Zod objects as `schema`). */
export function installZod(app) {
  app.setValidatorCompiler(({ schema }) => data => {
    const r = schema.safeParse(data);
    return r.success ? { value: r.data } : { error: r.error };
  });
  // Accept an empty body with a JSON content type (a POST with nothing to say).
  app.addContentTypeParser('application/json', { parseAs: 'string' }, (req, body, done) => {
    if (body === '' || body == null) return done(null, undefined);
    try {
      done(null, JSON.parse(/** @type {string} */ (body)));
    } catch {
      const e = new AppError(400, 'VALIDATION_FAILED', 'Body is not valid JSON');
      done(e, undefined);
    }
  });
}
