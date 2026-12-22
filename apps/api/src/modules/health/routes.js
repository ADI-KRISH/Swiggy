// @ts-check
export async function healthRoutes(app) {
  // /api/health is the path the web page probes: some ad blockers block bare /health, which would silently
  // push the page into offline mode. /health stays for Render and Docker health checks.
  const handler = async (req, reply) => {
    let db = false;
    try {
      await app.ctx.sql`SELECT 1`;
      db = true;
    } catch (e) {
      req.log.error(e);
    }
    return reply.code(db ? 200 : 503).send({ ok: db, db, version: '0.1.0', revision: process.env.RENDER_GIT_COMMIT });
  };
  app.get('/health', handler);
  app.get('/api/health', handler);
}
