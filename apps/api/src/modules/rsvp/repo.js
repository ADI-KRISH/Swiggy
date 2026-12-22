// @ts-check
const toResponse = r => ({
  id: r.id,
  name: r.name,
  diet: r.diet,
  allergies: r.allergies,
  noAllergies: r.no_allergies,
  attend: r.attend,
  simulated: r.simulated,
  createdAt: r.created_at.toISOString(),
});
const toLink = r => ({
  id: r.id,
  token: r.token,
  expiresAt: r.expires_at?.toISOString() ?? null,
  revokedAt: r.revoked_at?.toISOString() ?? null,
  createdAt: r.created_at.toISOString(),
});

export async function insertLink(q, eventId, token, expiresAt) {
  const [r] =
    await q`INSERT INTO rsvp_links (event_id, token, expires_at) VALUES (${eventId}, ${token}, ${expiresAt}) RETURNING *`;
  return toLink(r);
}
export async function revokeLink(q, eventId, linkId) {
  const rows =
    await q`UPDATE rsvp_links SET revoked_at = COALESCE(revoked_at, now()) WHERE id = ${linkId} AND event_id = ${eventId} RETURNING *`;
  return rows[0] ? toLink(rows[0]) : null;
}
export async function listLinks(q, eventId) {
  return (await q`SELECT * FROM rsvp_links WHERE event_id = ${eventId} ORDER BY created_at DESC`).map(toLink);
}
export async function findLinkByToken(q, token) {
  const [r] = await q`SELECT * FROM rsvp_links WHERE token = ${token}`;
  return r ? { ...toLink(r), eventId: r.event_id } : null;
}

export async function insertResponse(q, eventId, a, simulated = false) {
  const [r] = await q`INSERT INTO responses (event_id, name, diet, allergies, no_allergies, attend, simulated)
    VALUES (${eventId}, ${a.name}, ${a.diet}, ${a.allergies}, ${a.noAllergies ?? false}, ${q.json(a.attend)}, ${simulated}) RETURNING *`;
  return toResponse(r);
}
export async function insertMany(q, eventId, list) {
  for (const a of list) await insertResponse(q, eventId, a, true);
}
export async function countResponses(q, eventId) {
  const [{ n }] = await q`SELECT count(*)::int AS n FROM responses WHERE event_id = ${eventId}`;
  return n;
}
export async function allResponses(q, eventId) {
  return (await q`SELECT * FROM responses WHERE event_id = ${eventId} ORDER BY created_at, id`).map(toResponse);
}
/** Keyset pagination on (created_at, id): stable even while new answers arrive. The cursor keeps microseconds and goes through ::text, because a timestamptz parameter is turned into a JS Date (milliseconds) by the driver and would repeat rows. */
export async function pageResponses(q, eventId, limit, cursor) {
  const after = cursor ? q`AND (created_at, id) > (${cursor.at}::text::timestamptz, ${cursor.id}::uuid)` : q``;
  const rows =
    await q`SELECT *, to_char(created_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"') AS cursor_at FROM responses WHERE event_id = ${eventId} ${after} ORDER BY created_at, id LIMIT ${limit + 1}`;
  return rows.map(r => ({ ...toResponse(r), _at: r.cursor_at }));
}
export const clearResponses = (q, eventId) => q`DELETE FROM responses WHERE event_id = ${eventId}`;
