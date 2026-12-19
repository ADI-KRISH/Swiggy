// @ts-check
/** In-process publish/subscribe for Server-Sent Events, one channel per event. */
export function createHub() {
  /** @type {Map<string, Set<import('node:http').ServerResponse>>} */
  const channels = new Map();
  return {
    subscribe(eventId, res) {
      if (!channels.has(eventId)) channels.set(eventId, new Set());
      channels.get(eventId).add(res);
      return () => {
        channels.get(eventId)?.delete(res);
        if (!channels.get(eventId)?.size) channels.delete(eventId);
      };
    },
    publish(eventId, type, data) {
      const msg = `event: ${type}\ndata: ${JSON.stringify(data)}\n\n`;
      for (const res of channels.get(eventId) || []) res.write(msg);
    },
    heartbeat() {
      for (const set of channels.values()) for (const res of set) res.write(': ping\n\n');
    },
    count: () => [...channels.values()].reduce((n, s) => n + s.size, 0),
    closeAll() {
      for (const set of channels.values()) for (const res of set) res.end();
      channels.clear();
    },
  };
}
