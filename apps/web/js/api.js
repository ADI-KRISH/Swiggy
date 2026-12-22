// Tiny client for the Event Mode API: fetch with cookies, JSON in and out, one error shape.
// Same origin by default. When the page is served by `npm start` on localhost (offline demo server),
// it also looks for an API on http://localhost:8080 so the two can run side by side in development.

export class ApiError extends Error {
  constructor(status, code, message, details) {
    super(message);
    this.status = status;
    this.code = code;
    this.details = details;
  }
}

let base = '';

async function withTimeout(url, ms = 2500, opts = {}) {
  const ctl = new AbortController();
  const timer = setTimeout(() => ctl.abort(), ms);
  try {
    return await fetch(url, { ...opts, signal: ctl.signal, credentials: 'include' });
  } finally {
    clearTimeout(timer);
  }
}

/** Finds a reachable API. Returns true when one answers /api/health with ok. */
export async function detect() {
  const injected = globalThis.EVENT_MODE_API; // tests and custom deployments can set this; false means "stay offline"
  if (injected === false || new URLSearchParams(globalThis.location?.search || '').has('offline')) return false;
  const candidates = injected != null ? [injected] : [''];
  const host = globalThis.location?.hostname;
  if (injected == null && (host === 'localhost' || host === '127.0.0.1') && globalThis.location.port !== '8080') {
    candidates.push(`http://${host}:8080`);
  }
  for (const c of candidates) {
    try {
      const r = await withTimeout(`${c}/api/health`);
      if (r.ok && (await r.json()).ok) {
        base = c;
        return true;
      }
    } catch {
      /* not reachable, try the next one */
    }
  }
  return false;
}

export const apiBase = () => base;

async function request(method, path, body, headers = {}) {
  const res = await fetch(`${base}${path}`, {
    method,
    credentials: 'include',
    headers: { ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}), ...headers },
    body: body !== undefined ? JSON.stringify(body) : undefined,
  });
  if (res.status === 204) return null;
  const type = res.headers.get('content-type') || '';
  const data = type.includes('json') ? await res.json() : await res.text();
  if (!res.ok) {
    const e = data?.error || {};
    throw new ApiError(res.status, e.code || 'INTERNAL', e.message || `Request failed (${res.status})`, e.details);
  }
  return data;
}

export const api = {
  get: (path, headers) => request('GET', path, undefined, headers),
  post: (path, body, headers) => request('POST', path, body ?? undefined, headers),
  patch: (path, body) => request('PATCH', path, body),
  del: path => request('DELETE', path),
  /** Live updates for one event's deliveries. Returns a function that closes the stream. */
  stream(path, handlers) {
    if (typeof EventSource === 'undefined') return () => {};
    const es = new EventSource(`${base}${path}`, { withCredentials: true });
    for (const [type, fn] of Object.entries(handlers)) es.addEventListener(type, ev => fn(JSON.parse(ev.data)));
    return () => es.close();
  },
};
