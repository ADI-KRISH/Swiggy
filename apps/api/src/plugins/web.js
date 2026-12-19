// @ts-check
import fastifyStatic from '@fastify/static';
import { createHash } from 'node:crypto';
import { existsSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const repo = fileURLToPath(new URL('../../../../', import.meta.url));
export const WEB_DIR = repo + 'apps/web/';
export const ENGINE_DIR = repo + 'packages/engine/';

/** sha256 of the inline import map in index.html, so the CSP can allow exactly that script. */
export function importMapHash() {
  try {
    const html = readFileSync(WEB_DIR + 'index.html', 'utf8');
    const m = html.match(/<script type="importmap">([\s\S]*?)<\/script>/);
    return m ? `'sha256-${createHash('sha256').update(m[1]).digest('base64')}'` : null;
  } catch {
    return null;
  }
}

/** Serves the static web app at / and the shared engine at /engine/ (same layout as scripts/serve.js). */
export async function installWeb(app) {
  if (!existsSync(WEB_DIR + 'index.html')) return;
  await app.register(fastifyStatic, { root: ENGINE_DIR, prefix: '/engine/', decorateReply: false });
  for (const file of ['qrcode-generator/dist/qrcode.js', 'jsqr/dist/jsQR.js']) {
    const source = readFileSync(repo + 'node_modules/' + file);
    app.get('/vendor/' + file.split('/').pop(), async (req, reply) => reply.type('text/javascript').send(source));
  }
  await app.register(fastifyStatic, { root: WEB_DIR, prefix: '/' });
}
