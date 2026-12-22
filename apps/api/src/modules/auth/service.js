// @ts-check
import bcrypt from 'bcryptjs';
import { randomBytes } from 'node:crypto';
import { conflict, unauthenticated } from '../../errors.js';
import { createEvent } from '../events/service.js';
import { planAndStore } from '../plans/service.js';
import { findEvent } from '../events/repo.js';
import { DEMO_DOMAIN } from '../../demo.js';

const DUMMY_HASH = bcrypt.hashSync('not-a-real-password', 10);
export const DEMO_EMAIL = `demo@${DEMO_DOMAIN}`;

const publicOrganiser = r => ({ id: r.id, email: r.email, name: r.name });

export async function signup({ sql }, { email, name, password }) {
  const hash = await bcrypt.hash(password, 10);
  try {
    const [row] =
      await sql`INSERT INTO organisers (email, name, password_hash) VALUES (${email}, ${name}, ${hash}) RETURNING *`;
    return publicOrganiser(row);
  } catch (e) {
    if (e.code === '23505') throw conflict('An account with this email already exists');
    throw e;
  }
}

// Preserve the organiser ID so shared links, guest passes and responses stay attached.
export async function keepDemo({ sql }, id, { email, name, password }) {
  if (email.endsWith('@' + DEMO_DOMAIN)) throw conflict('Use a personal or college email address');
  const hash = await bcrypt.hash(password, 10);
  try {
    const [row] = await sql`UPDATE organisers SET email = ${email}, name = ${name}, password_hash = ${hash}
      WHERE id = ${id} AND password_hash = '!' AND email LIKE ${'demo-%@' + DEMO_DOMAIN}
      RETURNING id, email, name`;
    if (!row) throw conflict('Only a temporary demo can be saved this way');
    return publicOrganiser(row);
  } catch (e) {
    if (e.code === '23505') throw conflict('This email is already registered. Use a different address.');
    throw e;
  }
}

export async function login({ sql }, { email, password }) {
  const [row] = await sql`SELECT * FROM organisers WHERE email = ${email}`;
  // Compare against a dummy hash for unknown emails so timing does not reveal which emails exist.
  const ok = await bcrypt.compare(password, row?.password_hash ?? DUMMY_HASH);
  if (!row || !ok) throw unauthenticated('Email or password is wrong');
  return publicOrganiser(row);
}

export async function me({ sql }, id) {
  const [row] = await sql`SELECT * FROM organisers WHERE id = ${id}`;
  if (!row) throw unauthenticated();
  return publicOrganiser(row);
}

/**
 * A throwaway organiser with a ready fest event and plan, so judges never sign up and never
 * share state with each other. Never discard an organiser with attendee submissions.
 */
export async function createDemoSession(ctx) {
  const { sql, now } = ctx;
  await sql`DELETE FROM organisers o WHERE password_hash = '!' AND email LIKE ${'%@' + DEMO_DOMAIN} AND email <> ${DEMO_EMAIL} AND created_at < ${new Date(now().getTime() - 24 * 3600 * 1000)}
    AND NOT EXISTS (SELECT 1 FROM events e JOIN responses r ON r.event_id = e.id
      WHERE e.organiser_id = o.id AND NOT r.simulated)`;
  return sql.begin(async tx => {
    const email = `demo-${randomBytes(6).toString('hex')}@${DEMO_DOMAIN}`;
    const [org] =
      await tx`INSERT INTO organisers (email, name, password_hash) VALUES (${email}, 'Demo organiser', '!') RETURNING *`;
    const created = await createEvent(ctx, org.id, { preset: 'fest' }, tx);
    await planAndStore(tx, created, now());
    return { organiser: publicOrganiser(org), event: await findEvent(tx, created.id, org.id) };
  });
}

/** Seeded, permanent demo organiser for local development (no password login). */
export async function ensureSeedDemo(ctx) {
  const { sql, now } = ctx;
  let [org] = await sql`SELECT * FROM organisers WHERE email = ${DEMO_EMAIL}`;
  if (!org)
    [org] =
      await sql`INSERT INTO organisers (email, name, password_hash) VALUES (${DEMO_EMAIL}, 'Demo organiser', '!') RETURNING *`;
  const [has] = await sql`SELECT 1 FROM events WHERE organiser_id = ${org.id} LIMIT 1`;
  if (!has) {
    const created = await createEvent(ctx, org.id, { preset: 'fest' });
    await planAndStore(sql, created, now());
  }
  return publicOrganiser(org);
}
