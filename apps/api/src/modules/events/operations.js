import { z } from 'zod';
import { emptyOps, operate } from '@eventmode/engine';
import { invalid, conflict } from '../../errors.js';
import { getOwned } from './service.js';
import { idParam } from './schemas.js';
import { slotId } from '../catalog/schemas.js';
const body = z
  .object({
    revision: z.number().int(),
    type: z.enum(['issue', 'collect', 'refill', 'arrivals', 'supply']),
    slot: slotId.optional(),
    number: z.number().optional(),
    qty: z.number().optional(),
    code: z.string().max(100).optional(),
    cart: z.array(z.number()).max(6).optional(),
  })
  .strict();
export async function operationRoutes(app) {
  const opts = { preHandler: app.authenticate, schema: { params: idParam } };
  const path = '/events/:id/operations';
  async function read(sql, id) {
    const [row] = await sql`select data from event_operations where event_id=${id}`;
    return row?.data ?? emptyOps();
  }
  app.get(path, opts, async req => {
    await getOwned(app.ctx.sql, req.params.id, req.user.sub);
    return read(app.ctx.sql, req.params.id);
  });
  app.post(path, { ...opts, schema: { params: idParam, body } }, async req =>
    app.ctx.sql.begin(async sql => {
      const event = await getOwned(sql, req.params.id, req.user.sub, { lock: true });
      const data = await read(sql, event.id);
      if (req.body.revision !== data.revision)
        throw conflict('Another counter updated. Check the latest numbers and retry.');
      try {
        operate(data, event, req.body);
      } catch (err) {
        throw invalid(err.message);
      }
      await sql`insert into event_operations(event_id,data) values(${event.id},${sql.json(data)}) on conflict(event_id) do update set data=excluded.data`;
      return data;
    }),
  );
}
