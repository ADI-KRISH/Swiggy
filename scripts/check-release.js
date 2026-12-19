import assert from 'node:assert/strict';

const base = new URL(process.env.SMOKE_URL || 'http://127.0.0.1:8080');
if (!['127.0.0.1', 'localhost'].includes(base.hostname)) throw Error('Use a local test instance');
async function request(path, options = {}) {
  const response = await fetch(new URL(path, base), {
    redirect: 'error',
    signal: AbortSignal.timeout(15000),
    ...options,
  });
  assert.ok(response.ok, path + ' returned ' + response.status);
  return response;
}
const health = await (await request('/health')).json();
assert.ok(health.ok && health.db);
for (const path of [
  '/',
  '/rsvp.html',
  '/portal.html',
  '/js/app.js',
  '/js/routes.js',
  '/js/insights.js',
  '/js/advisor.js',
  '/css/insights.css',
  '/engine/src/index.js',
  '/vendor/qrcode.js',
  '/vendor/jsQR.js',
]) {
  const asset = await request(path);
  assert.ok(
    asset.headers
      .get('content-type')
      .includes(path.endsWith('.js') ? 'javascript' : path.endsWith('.css') ? 'css' : 'html'),
    path,
  );
  assert.ok((await asset.text()).length > 0, path);
}
const { restaurants } = await (await request('/api/catalog/restaurants')).json();
assert.ok(restaurants.length > 0);
const demo = await request('/api/auth/demo', { method: 'POST' });
const cookie = demo.headers.get('set-cookie')?.split(';')[0];
assert.ok(cookie, 'Expected a demo session');
const auth = { headers: { cookie } };
try {
  const { events } = await (await request('/api/events', auth)).json();
  const event = events[0];
  assert.ok(event);
  const { plan } = await (await request('/api/events/' + event.id + '/plan', auth)).json();
  assert.ok(plan.totals.meals > 0 && plan.orders.length > 0, 'Empty demo plan');
  console.log(
    'Release checks passed for ' +
      base.origin +
      ' with ' +
      restaurants.length +
      ' restaurants and ' +
      plan.totals.meals +
      ' meals',
  );
} finally {
  await request('/api/auth/logout', { ...auth, method: 'POST' });
}
