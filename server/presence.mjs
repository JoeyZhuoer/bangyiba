import { normalizeCharacterPool, normalizeSongPool } from '../dist/song-pools.mjs';
import { accountFor, isSameOriginMutation } from './accounts.mjs';
import { BEST_OF_OPTIONS } from './duel.mjs';
import { guestIdFor } from './guest-results.mjs';

const BROWSER_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const PRESENCE_MS = 120_000;
const CLEANUP_LIMIT = 64;
const encoder = new TextEncoder();

function json(data, status = 200) {
  return Response.json(data, { status, headers: { 'Cache-Control': 'private, no-store' } });
}

async function browserHash(browserId) {
  // Separate the presence identifier from other uses of a browser or guest ID.
  const input = encoder.encode('bangyiba:presence:v1:' + browserId.toLowerCase());
  const digest = new Uint8Array(await crypto.subtle.digest('SHA-256', input));
  return Array.from(digest, byte => byte.toString(16).padStart(2, '0')).join('');
}

async function heartbeat(request, db, readBody) {
  if (!isSameOriginMutation(request)) return json({ error: 'invalid_origin' }, 403);
  const now = Date.now();
  const { browserId } = await readBody(request);
  if (typeof browserId !== 'string' || !BROWSER_ID.test(browserId)) {
    return json({ error: 'invalid_browser_id' }, 400);
  }

  const [hash, account] = await Promise.all([browserHash(browserId), accountFor(request, db)]);
  const accountId = account?.id ?? null;
  const guestId = account ? null : await guestIdFor(request);
  const [, , snapshot] = await db.batch([
    db.prepare(`
      INSERT INTO online_presence (browser_id_hash, account_id, guest_id, expires_at) VALUES (?, ?, ?, ?)
      ON CONFLICT (browser_id_hash) DO UPDATE SET
        account_id = excluded.account_id, guest_id = excluded.guest_id, expires_at = excluded.expires_at
      WHERE excluded.expires_at >= online_presence.expires_at
    `).bind(hash, accountId, guestId, now + PRESENCE_MS),
    db.prepare(`
      DELETE FROM online_presence WHERE browser_id_hash IN (
        SELECT browser_id_hash FROM online_presence WHERE expires_at <= ? ORDER BY expires_at LIMIT ?
      )
    `).bind(now, CLEANUP_LIMIT),
    db.prepare(`
      SELECT COUNT(DISTINCT account_id) + COUNT(CASE WHEN account_id IS NULL THEN 1 END) AS online,
        EXISTS (SELECT 1 FROM presence_admin WHERE account_id = ?) AS can_view_users
      FROM online_presence WHERE expires_at > ?
    `).bind(accountId, now),
  ]);
  const { online, can_view_users } = snapshot.results[0];
  return json({ online, canViewUsers: Boolean(can_view_users) });
}

function gameSettings(mode, bestOf, pool, playerCount, difficulty) {
  if (!BEST_OF_OPTIONS.includes(bestOf) || ![2, 3, 4].includes(playerCount)) return null;
  if (mode === 'character') {
    const normalized = normalizeCharacterPool(pool == null || pool === 'random' ? 'all' : pool);
    return normalized && { mode, bestOf, pool: normalized, playerCount };
  }
  if (mode === 'song') {
    const normalized = normalizeSongPool(pool ?? 'all');
    return normalized && { mode, bestOf, pool: normalized, playerCount, difficulty: difficulty === 'normal' ? 'normal' : 'veteran' };
  }
  return null;
}

function queueSettings(matchKey) {
  if (!matchKey) return null;
  // Older entries omit difficulty and capacity. Both normal and legacy keys remain valid.
  const [mode, bestOf, pool, suffix, capacity] = matchKey.split('/');
  const difficulty = suffix === 'normal' || suffix === 'veteran' ? suffix : undefined;
  const playerCount = Number((difficulty ? capacity : suffix) ?? 2);
  return gameSettings(mode, Number(bestOf), pool, playerCount, difficulty);
}

function userActivity(row) {
  const { id, username, room_status: roomStatus } = row;
  const settings = gameSettings(row.room_mode, row.room_best_of, row.room_pool, row.room_capacity ?? 2, row.room_difficulty);
  if (settings && roomStatus === null) {
    return { id, username, status: 'waiting', settings: { ...settings, joined: row.room_joined } };
  }
  if (settings && ['playing', 'between'].includes(roomStatus)) {
    return { id, username, status: 'playing', settings };
  }
  const queued = queueSettings(row.match_key);
  return { id, username, status: queued ? 'matching' : 'browsing', settings: queued };
}

async function onlineUsers(request, db) {
  const account = await accountFor(request, db);
  if (!account) return json({ error: 'unauthorized' }, 401);
  const admin = await db.prepare('SELECT 1 AS access FROM presence_admin WHERE account_id = ?').bind(account.id).first();
  if (!admin) return json({ error: 'forbidden' }, 403);

  const now = Date.now();
  const { results } = await db.prepare(`
    WITH active AS (SELECT browser_id_hash, account_id, guest_id FROM online_presence WHERE expires_at > ?),
    identities AS (
      SELECT DISTINCT a.id, a.username, 'account:' || a.id AS player_id
        FROM active p JOIN accounts a ON a.id = p.account_id
      UNION ALL
      SELECT 'guest:' || p.browser_id_hash, NULL AS username, p.guest_id
        FROM active p WHERE p.account_id IS NULL
    )
    SELECT i.id, i.username, q.match_key,
      json_extract(r.payload, '$.mode') AS room_mode,
      json_extract(r.payload, '$.bestOf') AS room_best_of,
      json_extract(r.payload, '$.pool') AS room_pool,
      json_extract(r.payload, '$.playerCount') AS room_capacity,
      json_extract(r.payload, '$.difficulty') AS room_difficulty,
      json_extract(r.payload, '$.duel.status') AS room_status,
      json_array_length(r.payload, '$.players') AS room_joined
    FROM identities i
    LEFT JOIN online_members m ON m.player_id = i.player_id
    LEFT JOIN online_rooms r ON r.code = m.room_code AND r.expires_at > ?
    LEFT JOIN online_queue q ON q.player_id = i.player_id AND q.expires_at > ?
    ORDER BY i.username IS NULL, i.username, i.id
  `).bind(now, now, now).all();
  const users = results.map(userActivity);
  return json({ online: users.length, users });
}

export async function presenceResponse(request, db, readBody) {
  const path = new URL(request.url).pathname;
  try {
    if (path === '/api/presence/heartbeat') {
      if (request.method !== 'POST') return json({ error: 'invalid_method' }, 405);
      return await heartbeat(request, db, readBody);
    }
    if (path === '/api/presence/users') {
      if (request.method !== 'GET') return json({ error: 'invalid_method' }, 405);
      return await onlineUsers(request, db);
    }
    return json({ error: 'not_found' }, 404);
  } catch (error) {
    if (error?.status === 400 && error.message === 'invalid_request') return json({ error: 'invalid_request' }, 400);
    if (error?.status === 413 && error.message === 'body_too_large') return json({ error: 'body_too_large' }, 413);
    console.error('Presence API error:', error);
    return json({ error: 'server_error' }, 500);
  }
}
