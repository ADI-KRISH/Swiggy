// @ts-check
import { z } from 'zod';
import { ALLERGENS, PRESETS } from '@eventmode/engine';
import { slotId, dietId } from '../catalog/schemas.js';

const time = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/, 'must be a time like 13:00');
const rupees = z.number().int().min(0).max(100_000_000);

export const allergyGroup = z
  .object({
    allergen: z.enum(/** @type {[string, ...string[]]} */ (ALLERGENS)),
    count: z.number().int().min(0).max(20000),
    diet: dietId.default('veg'),
  })
  .strict();

const dietMix = z
  .object({
    veg: z.number().min(0).max(100).optional(),
    nonveg: z.number().min(0).max(100).optional(),
    jain: z.number().min(0).max(100).optional(),
    vegan: z.number().min(0).max(100).optional(),
  })
  .strict()
  .refine(d => Object.values(d).some(v => v > 0), 'diet mix needs at least one percentage above 0')
  .transform(d => ({ veg: 0, nonveg: 0, jain: 0, vegan: 0, ...d }));

const slotNumbers = z.record(slotId, z.number().int().min(0).max(100));

/** Every field of an event the organiser controls. */
export const eventFields = z
  .object({
    name: z.string().trim().min(1).max(80),
    type: z.string().trim().min(1).max(30).default('Event'),
    date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'must be a date like 2026-12-25'),
    headcount: z.number().int().min(1, 'headcount must be at least 1').max(20000),
    turnoutPct: z.number().int().min(1).max(100),
    budget: rupees,
    slots: z
      .array(slotId)
      .min(1)
      .max(5)
      .refine(a => new Set(a).size === a.length, 'slots must be unique'),
    slotTimes: z.record(slotId, time).default({}),
    diet: dietMix,
    allergies: z.array(allergyGroup).max(20).default([]),
    club: rupees.default(0),
    sponsor: rupees.default(0),
    rewardsPct: z.number().int().min(0).max(100).default(0),
    ecoOnly: z.boolean().default(false),
    excluded: z.array(z.string().max(40)).max(50).default([]),
    slotTurnout: slotNumbers.nullable().default(null),
  })
  .strict();

const validDate = d => !Number.isNaN(Date.parse(d));

export const createEventBody = z.union([
  z
    .object({
      preset: z.enum(/** @type {[string, ...string[]]} */ (Object.keys(PRESETS))),
      date: eventFields.shape.date.optional(),
    })
    .strict(),
  eventFields.refine(e => validDate(e.date), { message: 'date is not a real date', path: ['date'] }),
]);

// Partial update: fields left out stay as they are, so defaults must not be applied here.
const optionalShape = Object.fromEntries(
  Object.entries(eventFields.shape).map(([k, v]) => [
    k,
    (v instanceof z.ZodDefault ? v.removeDefault() : v).optional(),
  ]),
);
export const patchEventBody = z
  .object(optionalShape)
  .strict()
  .refine(o => Object.keys(o).length > 0, 'nothing to change')
  .refine(o => o.date === undefined || validDate(o.date), { message: 'date is not a real date', path: ['date'] });

export const idParam = z.object({ id: z.string().uuid() }).strict();
export const exclusionParams = z.object({ id: z.string().uuid(), restaurantId: z.string().max(40) }).strict();
