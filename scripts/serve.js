// Zero-dependency static server for the offline demo: `npm start`, then open http://localhost:5173
// Serves apps/web at "/" and the shared engine at "/engine/".
import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { extname, join, normalize, sep } from 'node:path';
import { fileURLToPath } from 'node:url';

const repo = fileURLToPath(new URL('..', import.meta.url));
const mounts = [
  ['/vendor/qrcode.js', join(repo, 'node_modules/qrcode-generator/dist/qrcode.js')],
  ['/vendor/jsQR.js', join(repo, 'node_modules/jsqr/dist/jsQR.js')],
  ['/engine/', join(repo, 'packages', 'engine')],
  ['/', join(repo, 'apps', 'web')],
];
const port = Number(process.env.PORT) || 5173;
const types = {
  '.html': 'text/html',
  '.js': 'text/javascript',
  '.css': 'text/css',
  '.json': 'application/json',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
};

createServer(async (req, res) => {
  const url = decodeURIComponent(new URL(req.url, 'http://x').pathname);
  const [prefix, dir] = mounts.find(([p]) => (p.endsWith('.js') ? url === p : url.startsWith(p)));
  const rel = normalize(url.slice(prefix.length)).replace(/^(\.\.[/\\])+/, '');
  const file = prefix.endsWith('.js')
    ? dir
    : join(dir, rel.endsWith(sep) || rel === '' || rel === '.' ? join(rel, 'index.html') : rel);
  if (!file.startsWith(dir)) {
    res.writeHead(403).end();
    return;
  }
  try {
    const body = await readFile(file);
    res
      .writeHead(200, { 'Content-Type': (types[extname(file)] || 'application/octet-stream') + '; charset=utf-8' })
      .end(body);
  } catch {
    res.writeHead(404).end('Not found');
  }
}).listen(port, () => console.log(`Event Mode running at http://localhost:${port}`));
