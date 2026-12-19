// @ts-check
import { z } from 'zod';
import { SLOT_DEFS, DIETS } from '@eventmode/engine';

export const slotId = z.enum(/** @type {[string, ...string[]]} */ (SLOT_DEFS.map(s => s.id)));
export const dietId = z.enum(/** @type {[string, ...string[]]} */ (DIETS.map(d => d.id)));

export const catalogQuery = z
  .object({
    slot: slotId.optional(),
    diet: dietId.optional(),
    eco: z.enum(['true', 'false']).optional(),
  })
  .strict();
