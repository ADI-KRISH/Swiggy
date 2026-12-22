import { randomUUID } from 'node:crypto';
import { z } from 'zod';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { auth } from '@modelcontextprotocol/sdk/client/auth.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { Server } from '@modelcontextprotocol/sdk/server/index.js';
import { CallToolRequestSchema, ListToolsRequestSchema } from '@modelcontextprotocol/sdk/types.js';
import { RESTAURANTS } from '@eventmode/engine';
import { AppError, invalid } from '../errors.js';
import { COOKIE } from '../plugins/auth.js';

const serverUrl = new URL('https://mcp.swiggy.com/food');
const tools = ['get_addresses', 'search_restaurants', 'get_restaurant_menu'];
const metadata = { name: 'Event Mode', version: '1.0.0' };
const id = z.string().trim().min(1).max(256);
const action = z.discriminatedUnion('tool', [
  z.object({ tool: z.literal(tools[0]), page: z.number().int().min(1).max(100).default(1) }).strict(),
  z.object({ tool: z.literal(tools[1]), addressId: id, query: z.string().trim().min(1).max(100) }).strict(),
  z
    .object({
      tool: z.literal(tools[2]),
      addressId: id,
      restaurantId: id,
      page: z.number().int().min(1).max(100).default(1),
    })
    .strict(),
]);
const body = z.object({ sample: z.boolean(), action }).strict();
const safeFetch = (url, options = {}) => {
  const target = new URL(url instanceof Request ? url.url : url);
  if (target.origin !== serverUrl.origin) throw Error('Unexpected OAuth host');
  return fetch(url, {
    ...options,
    redirect: 'error',
    signal: AbortSignal.any([AbortSignal.timeout(15000), ...(options.signal ? [options.signal] : [])]),
  });
};
export function session(origin, registration) {
  const redirectUrl = origin + '/api/swiggy/callback';
  const s = { state: randomUUID(), expires: Date.now() + 600000 };
  s.provider = {
    redirectUrl,
    state: () => s.state,
    clientMetadata: {
      client_name: 'Event Mode',
      redirect_uris: [redirectUrl],
      response_types: ['code'],
      grant_types: ['authorization_code', 'refresh_token'],
      token_endpoint_auth_method: 'none',
      scope: 'mcp:tools',
    },
    clientInformation: () => registration.info,
    saveClientInformation: info => {
      registration.info = info;
    },
    tokens: () => s.tokens,
    saveTokens: t => {
      s.tokens = t;
      s.expires = Date.now() + 3600000;
    },
    saveCodeVerifier: v => {
      s.verifier = v;
    },
    codeVerifier: () => s.verifier,
    redirectToAuthorization: url => {
      if (url.origin !== serverUrl.origin) throw Error('Unexpected authorization host');
      s.url = url.href;
    },
    invalidateCredentials: scope => {
      if (['all', 'client'].includes(scope)) registration.info = undefined;
      if (['all', 'tokens'].includes(scope)) s.tokens = undefined;
    },
  };
  return s;
}
export function authorize(s, authorizationCode) {
  return auth(s.provider, { serverUrl, authorizationCode, scope: 'mcp:tools', fetchFn: safeFetch });
}
// Local protocol fixture. No Swiggy account or network is used in this mode.
async function sampleServer() {
  const [transport, peer] = InMemoryTransport.createLinkedPair();
  const server = new Server({ name: 'Event Mode sample catalogue', version: '1.0.0' }, { capabilities: { tools: {} } });
  server.setRequestHandler(ListToolsRequestSchema, async () => ({
    tools: tools.map(name => ({ name, inputSchema: { type: 'object' } })),
  }));
  server.setRequestHandler(CallToolRequestSchema, async ({ params: { name, arguments: a } }) => {
    let data;
    if (name === tools[0]) data = { addresses: [{ id: 'sample', addressLine: 'Sample campus • Main gate' }] };
    else if (name === tools[1])
      data = {
        restaurants: RESTAURANTS.filter(r =>
          [r.name, ...r.cuisines, ...r.packages.map(p => p.name)]
            .join(' ')
            .toLowerCase()
            .includes(a.query.toLowerCase()),
        ).map(r => ({ ...r, avgRating: r.rating, areaName: r.area })),
      };
    else data = { categories: [{ items: RESTAURANTS.find(r => r.id === a.restaurantId)?.packages || [] }] };
    return { structuredContent: { data }, content: [] };
  });
  await server.connect(peer);
  return transport;
}
export function normalize(tool, result) {
  if (result.isError) throw Error('Tool failed');
  const data = result.structuredContent?.data ?? result.structuredContent;
  const text = v => String(v ?? '').slice(0, 180);
  if (tool === tools[0])
    return {
      more: !!data.pagination?.hasMore,
      rows: data.addresses.map(a => ({
        id: text(a.id),
        name: text(a.addressLine || a.addressTag || a.addressCategory),
      })),
    };
  if (tool === tools[1])
    return {
      rows: data.restaurants.map(r => ({
        id: text(r.id),
        name: text(r.name),
        area: text(r.areaName),
        rating: text(r.avgRating),
        cuisines: text(r.cuisines?.join(', ')),
        eta: text(r.deliveryTimeMinutes),
        status: text(r.availabilityStatus),
      })),
    };
  const cats = data.categories.flatMap(c => c.subcategories || [c]);
  return {
    more: !!data.hasMore,
    // Swiggy shows at most 10 dishes per category, so tell the page when a category was cut short.
    trimmed: cats.some(c => c.hasMoreItems),
    rows: cats
      .flatMap(c => c.items || [])
      .map(i => ({
        name: text(i.name),
        price: typeof i.price === 'number' ? i.price : null,
        available: i.inStock !== 0,
        variants: !!i.hasVariants,
      })),
  };
}
async function call(sample, s, { tool, ...args }) {
  const client = new Client(metadata);
  try {
    const transport = sample
      ? await sampleServer()
      : new StreamableHTTPClientTransport(serverUrl, { authProvider: s.provider, fetch: safeFetch });
    await client.connect(transport);
    const list = await client.listTools();
    if (!list.tools.some(t => t.name === tool)) throw Error('Unavailable tool');
    const result = await client.callTool({ name: tool, arguments: args }, undefined, { timeout: 20000 });
    return normalize(tool, result);
  } finally {
    await client.close();
  }
}
export async function swiggyRoutes(app) {
  const { config } = app.ctx;
  const origin = config.SWIGGY_ORIGIN || 'http://localhost:' + config.PORT;
  const sessions = new Map(),
    registration = {};
  const age = setInterval(() => {
    for (const [key, s] of sessions) if (s.expires < Date.now()) sessions.delete(key);
  }, 60000);
  age.unref();
  app.addHook('onClose', async () => {
    clearInterval(age);
    sessions.clear();
  });
  const key = req => req.cookies[COOKIE];
  app.ctx.disconnectSwiggy = req => sessions.delete(key(req));
  const current = req => {
    const s = sessions.get(key(req));
    return s?.expires > Date.now() ? s : null;
  };
  const opts = { preHandler: app.authenticate, config: { rateLimit: { max: 30, timeWindow: '1 minute' } } };
  app.addHook('onSend', async (req, reply, payload) => {
    reply.header('cache-control', 'no-store');
    return payload;
  });
  app.get('/swiggy/status', opts, async req => ({ connected: !!current(req)?.tokens, origin }));
  app.post('/swiggy/connect', opts, async req => {
    if (!key(req) || req.headers.origin !== origin) throw invalid('Open the app at ' + origin + ' to connect.');
    const s = session(origin, registration);
    try {
      await authorize(s);
      if (!s.url) throw Error();
      sessions.set(key(req), s);
      return { url: s.url };
    } catch {
      throw new AppError(
        502,
        'SWIGGY_AUTH',
        'Swiggy sign-in could not start. Check network and callback registration.',
      );
    }
  });
  app.get('/swiggy/callback', opts, async (req, reply) => {
    const s = current(req);
    if (!s?.state || req.query.state !== s.state) throw invalid('Invalid or expired Swiggy sign-in. Start again.');
    s.state = null;
    try {
      if (typeof req.query.code !== 'string' || !req.query.code) throw Error();
      await authorize(s, req.query.code);
      if (!s.tokens) throw Error();
      delete s.verifier;
      delete s.url;
      return reply.redirect('/#swiggy');
    } catch {
      sessions.delete(key(req));
      return reply.redirect('/?swiggy=failed#swiggy');
    }
  });
  app.post('/swiggy/disconnect', opts, async req => {
    app.ctx.disconnectSwiggy(req);
    return { connected: false };
  });
  app.post('/swiggy/read', { ...opts, schema: { body } }, async req => {
    const { sample, action } = req.body,
      s = current(req);
    if (!sample && !s?.tokens) throw new AppError(409, 'SWIGGY_LOGIN', 'Connect your Swiggy account first.');
    try {
      return { sample, tool: action.tool, ...(await call(sample, s, action)) };
    } catch {
      throw new AppError(502, 'SWIGGY_READ', 'Swiggy could not complete this lookup. Check availability or reconnect.');
    }
  });
}
