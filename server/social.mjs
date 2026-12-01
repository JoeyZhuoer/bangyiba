import { accountFor, isSameOriginMutation } from './accounts.mjs';
import { OnlineStore } from './rooms.mjs';

const ACCOUNT_ID = /^[A-Za-z0-9_-]{1,128}$/;
const INVITE_ID = /^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/i;
const ROOM_CODE = /^[2-9A-HJ-NP-Z]{6}$/;
const INVITE_TTL = 120_000;
const CLAIM_TTL = 15_000;
const SEARCH_LIMIT = 20;
const INVITE_CLEANUP_LIMIT = 64;

class SocialError extends Error {
  constructor(code, status = 400) {
    super(code);
    this.status = status;
  }
}

function json(data, status = 200) {
  return Response.json(data, { status, headers: { 'Cache-Control': 'private, no-store' } });
}

function accountId(value, selfId) {
  if (typeof value !== 'string' || !ACCOUNT_ID.test(value) || value === selfId) {
    throw new SocialError('invalid_account_id');
  }
  return value;
}

function pair(first, second) {
  return first < second ? [first, second] : [second, first];
}

const RELATIONSHIP = `CASE
  WHEN f.accepted_at IS NOT NULL THEN 'friend'
  WHEN f.requested_by = a.id THEN 'incoming'
  WHEN f.requested_by IS NOT NULL THEN 'outgoing'
  ELSE 'none' END`;

async function search(db, account, query) {
  const input = (query.get('q') ?? '').trim().normalize('NFKC').toLowerCase().normalize('NFKC');
  if (!input || [...input].length > 24) return { users: [] };
  const escaped = input.replace(/[\\%_]/g, character => '\\' + character);
  const { results: users } = await db.prepare(`
    SELECT a.id, a.username, ${RELATIONSHIP} AS relationship
    FROM accounts a LEFT JOIN account_friendships f
      ON f.first_id = min(a.id, ?) AND f.second_id = max(a.id, ?)
    WHERE a.id != ? AND a.username_key LIKE ? ESCAPE '\\'
    ORDER BY (a.username_key = ?) DESC, (a.username_key LIKE ? ESCAPE '\\') DESC, a.username_key
    LIMIT ?
  `).bind(account.id, account.id, account.id, `%${escaped}%`, input, `${escaped}%`, SEARCH_LIMIT).all();
  return { users };
}

async function friends(db, account) {
  const { results } = await db.prepare(`
    WITH relations AS (
      SELECT second_id AS peer_id, requested_by, accepted_at FROM account_friendships WHERE first_id = ?
      UNION ALL
      SELECT first_id AS peer_id, requested_by, accepted_at FROM account_friendships WHERE second_id = ?
    )
    SELECT a.id, a.username, ${RELATIONSHIP} AS relationship,
      CASE WHEN f.accepted_at IS NOT NULL THEN EXISTS (
        SELECT 1 FROM online_presence p WHERE p.account_id = a.id AND p.expires_at > ?
      ) ELSE 0 END AS online
    FROM relations f JOIN accounts a ON a.id = f.peer_id
    ORDER BY a.username_key
  `).bind(account.id, account.id, Date.now()).all();
  const lists = { friends: [], incoming: [], outgoing: [] };
  for (const { id, username, relationship, online } of results) {
    if (relationship === 'friend') lists.friends.push({ id, username, online: Boolean(online) });
    else lists[relationship].push({ id, username });
  }
  return lists;
}

async function friendship(db, self, peer) {
  return db.prepare(`
    SELECT ${RELATIONSHIP} AS relationship
    FROM accounts a LEFT JOIN account_friendships f ON f.first_id = ? AND f.second_id = ?
    WHERE a.id = ?
  `).bind(...pair(self, peer), peer).first('relationship');
}

async function requestFriend(db, account, body) {
  const peer = accountId(body.accountId, account.id);
  await db.prepare(`
    INSERT INTO account_friendships (first_id, second_id, requested_by)
    SELECT ?, ?, ? FROM accounts WHERE id = ?
    ON CONFLICT (first_id, second_id) DO NOTHING
  `).bind(...pair(account.id, peer), account.id, peer).run();
  const relationship = await friendship(db, account.id, peer);
  if (!relationship) throw new SocialError('account_not_found', 404);
  return { relationship };
}

async function respondFriend(db, account, body) {
  const peer = accountId(body.accountId, account.id);
  if (typeof body.accept !== 'boolean') throw new SocialError('invalid_request');
  const pending = 'WHERE first_id = ? AND second_id = ? AND requested_by = ? AND accepted_at IS NULL';
  const params = [...pair(account.id, peer), peer];
  const statement = body.accept
    ? db.prepare('UPDATE account_friendships SET accepted_at = ? ' + pending).bind(Date.now(), ...params)
    : db.prepare('DELETE FROM account_friendships ' + pending).bind(...params);
  const { meta } = await statement.run();
  if (meta.changes === 1) return { relationship: body.accept ? 'friend' : 'none' };
  if (body.accept && await friendship(db, account.id, peer) === 'friend') return { relationship: 'friend' };
  throw new SocialError('friend_request_not_found', 404);
}

function member(room, playerId) {
  return room.players.some(player => player.id === playerId && !player.forfeited);
}

async function inviteFriend(db, account, body) {
  const peer = accountId(body.friendId, account.id);
  const code = typeof body.roomCode === 'string' ? body.roomCode.trim().toUpperCase() : '';
  if (!ROOM_CODE.test(code)) throw new SocialError('invalid_room_code');
  const store = new OnlineStore(db);
  const sender = 'account:' + account.id;
  const id = crypto.randomUUID();

  for (let attempt = 0; attempt < 3; attempt += 1) {
    const now = Date.now();
    if (await friendship(db, account.id, peer) !== 'friend') throw new SocialError('not_friends', 403);
    const current = await store.read(code, now);
    if (!current) throw new SocialError('room_not_found', 404);
    const { room, revision } = current;
    if (!member(room, sender)) throw new SocialError('not_in_room', 403);
    if (room.duel || room.players.length >= (room.playerCount ?? 2)) throw new SocialError('room_full', 409);
    if (typeof room.resultId !== 'string' || !room.resultId) throw new SocialError('invite_unavailable', 409);

    const [, saved] = await db.batch([
      db.prepare(`
        DELETE FROM room_invitations WHERE id IN (
          SELECT id FROM room_invitations WHERE expires_at <= ? ORDER BY expires_at LIMIT ?
        )
      `).bind(now, INVITE_CLEANUP_LIMIT),
      db.prepare(`
        INSERT INTO room_invitations (id, sender_id, recipient_id, room_code, room_id, expires_at)
        SELECT ?, ?, ?, r.code, ?, ? FROM online_rooms r
        WHERE r.code = ? AND r.revision = ? AND r.expires_at > ? AND json_extract(r.payload, '$.resultId') = ?
          AND EXISTS (SELECT 1 FROM account_friendships WHERE first_id = ? AND second_id = ? AND accepted_at IS NOT NULL)
        ON CONFLICT (sender_id, recipient_id, room_id) DO UPDATE SET
          id = CASE WHEN room_invitations.expires_at <= ? THEN excluded.id ELSE room_invitations.id END,
          expires_at = CASE WHEN room_invitations.expires_at <= ? THEN excluded.expires_at ELSE room_invitations.expires_at END,
          claim_token = CASE WHEN room_invitations.expires_at <= ? THEN NULL ELSE room_invitations.claim_token END,
          claim_expires_at = CASE WHEN room_invitations.expires_at <= ? THEN NULL ELSE room_invitations.claim_expires_at END
        RETURNING id, expires_at AS expiresAt
      `).bind(id, account.id, peer, room.resultId, now + INVITE_TTL, code, revision, now, room.resultId,
        ...pair(account.id, peer), now, now, now, now),
    ]);
    if (saved.results[0]) return saved.results[0];
  }
  throw new SocialError('please_retry', 409);
}

async function invitations(db, account) {
  const now = Date.now();
  const { results } = await db.prepare(`
    SELECT i.id, i.room_code AS roomCode, i.expires_at AS expiresAt, a.id AS fromId, a.username AS fromUsername
    FROM room_invitations i JOIN accounts a ON a.id = i.sender_id
    WHERE i.recipient_id = ? AND i.expires_at > ? AND (i.claim_token IS NULL OR i.claim_expires_at <= ?)
    ORDER BY i.expires_at DESC, i.id
  `).bind(account.id, now, now).all();
  return { invitations: results.map(({ fromId, fromUsername, ...invite }) => ({
    ...invite, from: { id: fromId, username: fromUsername },
  })) };
}

const AVAILABLE_INVITE = 'WHERE id = ? AND recipient_id = ? AND expires_at > ? AND (claim_token IS NULL OR claim_expires_at <= ?)';

async function unavailableInvite(db, id, recipient) {
  if (await db.prepare('SELECT 1 AS present FROM room_invitations WHERE id = ? AND recipient_id = ? AND expires_at > ?')
    .bind(id, recipient, Date.now()).first()) throw new SocialError('please_retry', 409);
  throw new SocialError('invite_not_found', 404);
}

async function respondInvitation(db, account, body, joinRoom) {
  if (typeof body.inviteId !== 'string' || !INVITE_ID.test(body.inviteId) || typeof body.accept !== 'boolean') {
    throw new SocialError('invalid_request');
  }
  const id = body.inviteId.toLowerCase();
  const now = Date.now();
  const params = [id, account.id, now, now];
  if (!body.accept) {
    const { meta } = await db.prepare('DELETE FROM room_invitations ' + AVAILABLE_INVITE).bind(...params).run();
    if (!meta.changes) await unavailableInvite(db, id, account.id);
    return { roomCode: null };
  }

  const claimToken = crypto.randomUUID();
  const invite = await db.prepare(`
    UPDATE room_invitations SET claim_token = ?, claim_expires_at = ? ${AVAILABLE_INVITE}
    RETURNING sender_id, room_code, room_id
  `).bind(claimToken, now + CLAIM_TTL, ...params).first();
  if (!invite) await unavailableInvite(db, id, account.id);

  const { sender_id: sender, room_code: code, room_id: resultId } = invite;
  const inviterId = 'account:' + sender;
  let consume = false;
  try {
    const current = await new OnlineStore(db).read(code, Date.now());
    const room = current?.room;
    if (!room || room.resultId !== resultId || room.duel || !member(room, inviterId)) {
      consume = true;
      throw new SocialError('invite_unavailable', 409);
    }
    if (!member(room, 'account:' + account.id) && room.players.length >= (room.playerCount ?? 2)) {
      throw new SocialError('room_full', 409);
    }
    await joinRoom(account.id, code, { resultId, inviterId, inviteId: id, claimToken });
    consume = true;
    return { roomCode: code };
  } finally {
    const change = consume ? 'DELETE FROM room_invitations' : 'UPDATE room_invitations SET claim_token = NULL, claim_expires_at = NULL';
    await db.prepare(change + ' WHERE id = ? AND recipient_id = ? AND claim_token = ?')
      .bind(id, account.id, claimToken).run();
  }
}

const READS = { search, friends, invitations };
const WRITES = { request: requestFriend, respond: respondFriend, invite: inviteFriend, 'invitation-response': respondInvitation };
const EXTERNAL_ERRORS = {
  invalid_request: 400, body_too_large: 413, room_not_found: 404, room_full: 409, active_room: 409,
  invite_unavailable: 409, invite_not_found: 404, please_retry: 409,
};

export async function socialResponse(request, db, readBody, { joinRoom }) {
  const url = new URL(request.url);
  const action = url.pathname.slice('/api/social/'.length);
  try {
    const read = Object.hasOwn(READS, action);
    if (!read && !Object.hasOwn(WRITES, action)) throw new SocialError('not_found', 404);
    if (request.method !== (read ? 'GET' : 'POST')) throw new SocialError('invalid_method', 405);
    const account = await accountFor(request, db);
    if (!account) throw new SocialError('unauthorized', 401);
    if (read) return json(await READS[action](db, account, url.searchParams));
    if (!isSameOriginMutation(request)) throw new SocialError('invalid_origin', 403);
    return json(await WRITES[action](db, account, await readBody(request), joinRoom));
  } catch (error) {
    if (error instanceof SocialError || (Object.hasOwn(EXTERNAL_ERRORS, error?.message) && EXTERNAL_ERRORS[error.message] === error.status)) {
      return json({ error: error.message }, error.status);
    }
    console.error('Social API error:', error);
    return json({ error: 'server_error' }, 500);
  }
}
