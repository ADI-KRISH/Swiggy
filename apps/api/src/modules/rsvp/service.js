// @ts-check
import { randomBytes } from 'node:crypto';
import {
  mergeAllergies,
  aggregate,
  applyResponses,
  simulateResponses,
  SLOT_DEFS,
  DIETS,
  ALLERGENS,
} from '@eventmode/engine';
import { conflict, invalid, notFound } from '../../errors.js';
import { assertEditable, getOwned } from '../events/service.js';
import * as events from '../events/repo.js';
import * as repo from './repo.js';

const MAX_RESPONSES = 20000;
const LINK_DAYS = 30;

export async function createLink({ sql, now }, organiserId, eventId) {
  await getOwned(sql, eventId, organiserId);
  const token = randomBytes(24).toString('base64url'); // 32 characters, unguessable
  return repo.insertLink(sql, eventId, token, new Date(now().getTime() + LINK_DAYS * 86400000));
}

export async function revokeLink({ sql }, organiserId, eventId, linkId) {
  await getOwned(sql, eventId, organiserId);
  const link = await repo.revokeLink(sql, eventId, linkId);
  if (!link) throw notFound('Link not found');
}

export async function listLinks({ sql }, organiserId, eventId) {
  await getOwned(sql, eventId, organiserId);
  return repo.listLinks(sql, eventId);
}

async function openLink(q, token, now) {
  const link = await repo.findLinkByToken(q, token);
  if (!link || link.revokedAt || (link.expiresAt && new Date(link.expiresAt) < now))
    throw notFound('This RSVP link is not valid any more');
  const [row] =
    await q`SELECT e.*, to_char(e.event_date, 'YYYY-MM-DD') AS date_str FROM events e WHERE e.id = ${link.eventId}`;
  if (!row) throw notFound('This RSVP link is not valid any more');
  return row;
}

/** What an attendee may see: no budget, no headcount, nobody else's answers. */
export async function publicForm({ sql, now }, token) {
  const e = await openLink(sql, token, now());
  return {
    name: e.name,
    date: e.date_str,
    open: ['draft', 'planned'].includes(e.status),
    slots: e.slots.map(id => {
      const d = SLOT_DEFS.find(s => s.id === id);
      return { id, label: d?.label ?? id, time: e.slot_times[id] ?? d?.time };
    }),
    diets: DIETS,
    allergens: ALLERGENS,
  };
}

export async function submitAnswer({ sql, now }, token, answer, withResponse = false) {
  const e = await openLink(sql, token, now());
  if (!['draft', 'planned'].includes(e.status))
    throw conflict('Food orders for this event are already confirmed, so answers are closed');
  for (const s of Object.keys(answer.attend))
    if (!e.slots.includes(s)) throw invalid(`attend: ${s} is not a meal at this event`);
  if ((await repo.countResponses(sql, e.id)) >= MAX_RESPONSES) throw conflict('This event is not taking more answers');
  const response = await repo.insertResponse(sql, e.id, {
    ...answer,
    allergies: mergeAllergies(answer.allergies, answer.otherAllergies),
    attend: Object.fromEntries(e.slots.map(s => [s, answer.attend[s] === true])),
  });
  return withResponse ? response : { ok: true };
}

const encode = c => Buffer.from(`${c.at}|${c.id}`).toString('base64url');
const decode = s => {
  try {
    const [at, id] = Buffer.from(s, 'base64url').toString().split('|');
    if (!at || !id || Number.isNaN(Date.parse(at)) || !/^[0-9a-f-]{36}$/.test(id)) throw new Error();
    return { at, id };
  } catch {
    throw invalid('cursor is not valid');
  }
};

export async function listResponses({ sql }, organiserId, eventId, { limit, cursor }) {
  await getOwned(sql, eventId, organiserId);
  const rows = await repo.pageResponses(sql, eventId, limit, cursor ? decode(cursor) : null);
  const page = rows.slice(0, limit);
  const last = page[page.length - 1];
  return {
    responses: page.map(({ _at, ...r }) => r),
    nextCursor: rows.length > limit ? encode({ at: last._at, id: last.id }) : null,
  };
}

export async function summary({ sql }, organiserId, eventId) {
  const event = await getOwned(sql, eventId, organiserId);
  const all = await repo.allResponses(sql, eventId);
  return { responses: all.length, summary: aggregate(all, event.slots) };
}

export async function simulate({ sql }, organiserId, eventId, { count, seed }) {
  const event = await getOwned(sql, eventId, organiserId);
  const current = await repo.countResponses(sql, eventId);
  if (current + count > MAX_RESPONSES) throw conflict('Too many answers for one event');
  await repo.insertMany(sql, eventId, simulateResponses(count, event.slots, seed));
  return { added: count, total: current + count };
}

export async function clear({ sql }, organiserId, eventId) {
  await getOwned(sql, eventId, organiserId);
  await sql.begin(async tx => {
    await getOwned(tx, eventId, organiserId, { lock: true });
    const [row] = await tx`select data from event_operations where event_id=${eventId}`;
    if (row?.data.guestMeals) {
      const data = row.data;
      for (const id of Object.keys(data.guestMeals)) {
        delete data.passes[id];
        for (const meal of Object.values(data.meals)) meal.served = meal.served.filter(n => n !== id);
      }
      delete data.guestMeals;
      data.revision++;
      await tx`update event_operations set data=${tx.json(data)} where event_id=${eventId}`;
    }
    await repo.clearResponses(tx, eventId);
  });
}

export async function apply({ sql }, organiserId, eventId) {
  return sql.begin(async tx => {
    const event = await getOwned(tx, eventId, organiserId, { lock: true });
    assertEditable(event);
    const all = await repo.allResponses(tx, eventId);
    const next = applyResponses(event, all);
    if (!next) throw conflict('No answers yet, so there is nothing to apply');
    await events.updateEvent(tx, eventId, next);
    return events.findEvent(tx, eventId, organiserId);
  });
}
