// @ts-check
import { z } from 'zod';
import { ALLERGENS } from '@eventmode/engine';
import { dietId, slotId } from '../catalog/schemas.js';

export const answerBody = z
  .object({
    name: z.string().trim().min(1, 'name is required').max(60, 'name must be 60 characters or fewer'),
    diet: dietId,
    allergies: z
      .array(z.enum(/** @type {[string, ...string[]]} */ (ALLERGENS)))
      .max(ALLERGENS.length)
      .default([]),
    noAllergies: z.boolean().optional(),
    otherAllergies: z.string().trim().max(120).optional(),
    attend: z.record(slotId, z.boolean()),
  })
  .strict()
  .refine(a => !a.noAllergies || (!a.allergies.length && !a.otherAllergies?.trim()), {
    message: 'Choose No allergies or list your allergies.',
  });

export const tokenParam = z.object({ token: z.string().min(16).max(64) }).strict();
export const linkParams = z.object({ id: z.string().uuid(), linkId: z.string().uuid() }).strict();
export const listQuery = z
  .object({ limit: z.coerce.number().int().min(1).max(200).default(50), cursor: z.string().max(200).optional() })
  .strict();
export const simulateBody = z
  .object({ count: z.number().int().min(1).max(500), seed: z.number().int().min(0).max(1_000_000).default(7) })
  .strict();
