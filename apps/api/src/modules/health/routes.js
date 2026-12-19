// @ts-check
export async function healthRoutes(app) {
  app.get('/health', async (req, reply) => {
    let db = false;
    try {
      await app.ctx.sql`SELECT 1`;
      db = true;
    } catch (e) {
      req.log.error(e);
    }
    return reply.code(db ? 200 : 503).send({ ok: db, db, version: '0.1.0', revision: process.env.RENDER_GIT_COMMIT });
  });
}
