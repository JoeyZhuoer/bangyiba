import { accountFor, isSameOriginMutation } from './accounts.mjs';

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
  const [, , snapshot] = await db.batch([
    db.prepare(`
      INSERT INTO online_presence (browser_id_hash, account_id, expires_at) VALUES (?, ?, ?)
      ON CONFLICT (browser_id_hash) DO UPDATE SET
        account_id = excluded.account_id, expires_at = excluded.expires_at
      WHERE excluded.expires_at >= online_presence.expires_at
    `).bind(hash, accountId, now + PRESENCE_MS),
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

async function onlineUsers(request, db) {
  const account = await accountFor(request, db);
  if (!account) return json({ error: 'unauthorized' }, 401);
  const admin = await db.prepare('SELECT 1 AS access FROM presence_admin WHERE account_id = ?').bind(account.id).first();
  if (!admin) return json({ error: 'forbidden' }, 403);

  const { results: users } = await db.prepare(`
    WITH active AS (SELECT browser_id_hash, account_id FROM online_presence WHERE expires_at > ?)
    SELECT id, username FROM (
      SELECT DISTINCT a.id, a.username FROM active p JOIN accounts a ON a.id = p.account_id
      UNION ALL
      SELECT 'guest:' || p.browser_id_hash, NULL AS username FROM active p WHERE p.account_id IS NULL
    )
    ORDER BY username IS NULL, username, id
  `).bind(Date.now()).all();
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
