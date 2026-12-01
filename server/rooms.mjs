import { onlineResultDetail, onlineResultNames } from './result-details.mjs';
import { guestResultStatements, UNCLAIMED_GUEST } from './guest-results.mjs';

const WAITING_TTL = 20 * 60_000;
const PLAYING_TTL = 90 * 60_000;
export const COMPLETED_TTL = 45 * 60_000;
const QUEUE_TTL = 25_000;
const QUEUE_OFFER_LIMIT = 6;
const QUEUE_GROUP = `
  SELECT q.player_id, q.joined_at FROM online_queue q
  WHERE q.match_key = ? AND q.expires_at > ?
    AND NOT EXISTS (SELECT 1 FROM guest_claims c WHERE c.guest_id = q.player_id)
    AND NOT EXISTS (SELECT 1 FROM online_members m WHERE m.player_id = q.player_id)
  ORDER BY q.joined_at, q.player_id LIMIT ?
`;

function roomExpiry(room, now) {
  if (!room.duel) return now + WAITING_TTL;
  return now + (room.duel.status === 'finished' ? COMPLETED_TTL : PLAYING_TTL);
}

function record(row) {
  return row ? { revision: row.revision, expiresAt: row.expires_at, room: JSON.parse(row.payload) } : null;
}

export function onlineResults(room) {
  const { duel } = room;
  const results = [];
  for (const player of duel.players) {
    let guesses = 0;
    let correct = 0;
    for (const round of duel.history) {
      for (const guess of round.guesses?.[player.id] ?? []) {
        if (typeof guess.entryId !== 'string' || !guess.entryId) continue;
        guesses += 1;
        correct += Number(guess.entryId === round.answerId);
      }
    }
    let outcome = 'loss';
    if (!player.forfeited) outcome = !duel.winnerId ? 'draw' : duel.winnerId === player.id ? 'win' : 'loss';
    const accountId = player.id.startsWith('account:') ? player.id.slice('account:'.length) : null;
    results.push({ playerId: player.id, accountId, outcome, guesses, correct });
  }
  return results;
}

export class OnlineStore {
  constructor(db) {
    this.db = db;
  }

  statement(sql, ...params) {
    return this.db.prepare(sql).bind(...params);
  }

  async releaseExpiredMembership(playerId, now) {
    await this.statement(
      'DELETE FROM online_members WHERE player_id = ? AND room_code IN (SELECT code FROM online_rooms WHERE expires_at <= ?)',
      playerId, now,
    ).run();
  }

  async cleanup(now) {
    await this.db.batch([
      this.statement('DELETE FROM online_queue WHERE player_id IN (SELECT player_id FROM online_queue WHERE expires_at <= ? LIMIT 40)', now),
      this.statement('DELETE FROM online_rooms WHERE code IN (SELECT code FROM online_rooms WHERE expires_at <= ? LIMIT 40)', now),
    ]);
  }

  async read(code, now) {
    return record(await this.statement(
      'SELECT revision, payload, expires_at FROM online_rooms WHERE code = ? AND expires_at > ?',
      code, now,
    ).first());
  }

  async active(playerId, now) {
    return record(await this.statement(
      'SELECT r.revision, r.payload, r.expires_at FROM online_members m JOIN online_rooms r ON m.room_code = r.code WHERE m.player_id = ? AND r.expires_at > ?',
      playerId, now,
    ).first());
  }

  async create(room, playerId, now) {
    const payload = JSON.stringify(room);
    const created = 'EXISTS (SELECT 1 FROM online_rooms WHERE code = ? AND payload = ?)';
    const [result] = await this.db.batch([
      this.statement(
        'INSERT INTO online_rooms (code, payload, expires_at) SELECT ?, ?, ? WHERE ' + UNCLAIMED_GUEST,
        room.code, payload, roomExpiry(room, now), playerId,
      ),
      this.statement('INSERT INTO online_members (player_id, room_code) SELECT ?, ? WHERE ' + created,
        playerId, room.code, room.code, payload),
      this.statement('DELETE FROM online_queue WHERE player_id = ? AND ' + created, playerId, room.code, payload),
    ]);
    return result.meta.changes > 0;
  }

  async save(previous, room, now, change = {}) {
    const payload = JSON.stringify(room);
    const params = [room.code, previous.revision + 1, payload];
    // Dependent writes run only for the exact revision and payload saved by this update.
    const saved = 'EXISTS (SELECT 1 FROM online_rooms WHERE code = ? AND revision = ? AND payload = ?)';
    const admission = change.add ? ' AND ' + UNCLAIMED_GUEST : '';
    const { invitation } = change;
    const inviteGuard = invitation ? `
      AND json_extract(online_rooms.payload, '$.resultId') = ?
      AND EXISTS (
        SELECT 1 FROM room_invitations WHERE id = ? AND claim_token = ?
          AND room_code = online_rooms.code AND room_id = ?
          AND sender_id = ? AND recipient_id = ? AND expires_at > ? AND claim_expires_at > ?
      )` : '';
    const inviteParams = invitation ? [invitation.resultId, invitation.inviteId, invitation.claimToken,
      invitation.resultId, invitation.inviterId.slice('account:'.length), change.add.slice('account:'.length), now, now] : [];
    const update = this.statement(
      'UPDATE online_rooms SET revision = revision + 1, payload = ?, expires_at = ? WHERE code = ? AND revision = ? AND expires_at > ?'
        + admission + inviteGuard,
      payload, roomExpiry(room, now), room.code, previous.revision, now, ...(change.add ? [change.add] : []), ...inviteParams,
    );
    const statements = [update];
    if (change.add) {
      statements.push(this.statement(
        'INSERT INTO online_members (player_id, room_code) SELECT ?, ? WHERE ' + saved,
        change.add, room.code, ...params,
      ));
      statements.push(this.statement('DELETE FROM online_queue WHERE player_id = ? AND ' + saved, change.add, ...params));
    }
    if (change.remove) {
      statements.push(this.statement(
        'DELETE FROM online_members WHERE player_id = ? AND room_code = ? AND ' + saved,
        change.remove, room.code, ...params,
      ));
    }
    if (room.duel?.status === 'finished') {
      statements.push(this.statement('DELETE FROM online_members WHERE room_code = ? AND ' + saved, room.code, ...params));
      if (room.resultId && previous.room.duel?.status !== 'finished') {
        const names = await onlineResultNames(this.db, room.duel.players);
        for (const { playerId, accountId, outcome, guesses, correct } of onlineResults(room)) {
          const detail = onlineResultDetail(room.duel, playerId, names);
          if (!accountId) {
            statements.push(...guestResultStatements(this.db, {
              guestId: playerId, matchId: room.resultId, play: 'online', mode: room.mode,
              outcome, guesses, correct, completedAt: now, detail,
            }, { sql: saved, params }));
            continue;
          }
          statements.push(this.statement(`
            INSERT INTO game_results (account_id, match_id, play_type, quiz_mode, outcome, guesses, correct, completed_at, detail)
            SELECT id, ?, 'online', ?, ?, ?, ?, ?, ? FROM accounts WHERE id = ? AND ${saved}
            ON CONFLICT (account_id, play_type, match_id) DO NOTHING
          `, room.resultId, room.mode, outcome, guesses, correct, now, JSON.stringify(detail), accountId, ...params));
        }
      }
    }
    const [result] = await this.db.batch(statements);
    return result.meta.changes > 0;
  }

  async saveStamp(previous, room, now) {
    // Compare with the same room revision as gameplay writes and preserve its original expiry.
    const result = await this.statement(
      'UPDATE online_rooms SET revision = revision + 1, payload = ? WHERE code = ? AND revision = ? AND expires_at > ?',
      JSON.stringify(room), room.code, previous.revision, now,
    ).run();
    return result.meta.changes > 0;
  }

  async close(previous) {
    const result = await this.statement(
      'DELETE FROM online_rooms WHERE code = ? AND revision = ?',
      previous.room.code, previous.revision,
    ).run();
    return result.meta.changes > 0;
  }

  async queueOffers(playerId, now) {
    const { results } = await this.statement(`
      SELECT q.match_key AS matchKey, MIN(q.joined_at) AS openedAt, COUNT(*) AS waiting
      FROM online_queue q
      WHERE q.expires_at > ? AND q.player_id != ?
        AND NOT EXISTS (SELECT 1 FROM guest_claims c WHERE c.guest_id = q.player_id)
        AND NOT EXISTS (
          SELECT 1 FROM online_queue mine WHERE mine.player_id = ? AND mine.match_key = q.match_key AND mine.expires_at > ?
        )
        AND NOT EXISTS (
          SELECT 1 FROM online_members m JOIN online_rooms r ON r.code = m.room_code
          WHERE m.player_id = ? AND r.expires_at > ?
        )
        AND ${UNCLAIMED_GUEST}
      GROUP BY q.match_key ORDER BY openedAt, q.match_key LIMIT ?
    `, now, playerId, playerId, now, playerId, now, playerId, QUEUE_OFFER_LIMIT).all();
    return results;
  }

  async enqueue(playerId, matchKey, now, offeredCapacity) {
    // An offer can disappear between the notification and the request to join.
    const peerGuard = offeredCapacity ? `
      AND (
        SELECT COUNT(*) FROM online_queue q WHERE q.match_key = ? AND q.player_id != ? AND q.expires_at > ?
          AND NOT EXISTS (SELECT 1 FROM guest_claims c WHERE c.guest_id = q.player_id)
      ) BETWEEN 1 AND ?
    ` : '';
    const peers = offeredCapacity ? [matchKey, playerId, now, offeredCapacity - 1] : [];
    const result = await this.statement(
      'INSERT INTO online_queue (player_id, match_key, joined_at, expires_at) '
      + 'SELECT ?, ?, ?, ? WHERE NOT EXISTS (SELECT 1 FROM online_members WHERE player_id = ?) '
      + 'AND ' + UNCLAIMED_GUEST + peerGuard
      + ' ON CONFLICT(player_id) DO UPDATE SET '
      + 'joined_at = CASE WHEN online_queue.match_key = excluded.match_key AND online_queue.expires_at > excluded.joined_at '
      + 'THEN online_queue.joined_at ELSE excluded.joined_at END, '
      + 'match_key = excluded.match_key, expires_at = excluded.expires_at',
      playerId, matchKey, now, now + QUEUE_TTL, playerId, playerId, ...peers,
    ).run();
    return result.meta.changes > 0;
  }

  async opponents(playerId, matchKey, now, limit) {
    const { results } = await this.statement(
      'SELECT q.player_id FROM online_queue q WHERE q.match_key = ? AND q.player_id != ? AND q.expires_at > ? '
      + 'AND NOT EXISTS (SELECT 1 FROM guest_claims c WHERE c.guest_id = q.player_id) ORDER BY q.joined_at, q.player_id LIMIT ?',
      matchKey, playerId, now, limit,
    ).all();
    return results.map(row => row.player_id);
  }

  async queueEntry(playerId, now) {
    return this.statement(
      'SELECT match_key AS matchKey, joined_at AS joinedAt FROM online_queue WHERE player_id = ? AND expires_at > ?',
      playerId, now,
    ).first();
  }

  async queueGroup(matchKey, now, limit) {
    const { results } = await this.statement(
      'SELECT player_id AS playerId, joined_at AS joinedAt FROM (' + QUEUE_GROUP + ')', matchKey, now, limit,
    ).all();
    return results;
  }

  async claimGroup(room, playerIds, matchKey, now, queueSnapshot) {
    const payload = JSON.stringify(room);
    const exists = 'EXISTS (SELECT 1 FROM online_rooms WHERE code = ? AND payload = ?)';
    const queueEntry = 'EXISTS (SELECT 1 FROM online_queue WHERE player_id = ? AND match_key = ? AND expires_at > ?)';
    const ready = playerIds.map(() => queueEntry).join(' AND ');
    // An early start commits only the same waiting players in the same order.
    const unchangedGroup = queueSnapshot ? `
      AND (SELECT json_group_array(json_array(player_id, joined_at)) FROM (${QUEUE_GROUP})) = ?
    ` : '';
    const snapshotParams = queueSnapshot ? [matchKey, now, queueSnapshot.capacity,
      JSON.stringify(queueSnapshot.players.map(({ playerId, joinedAt }) => [playerId, joinedAt]))] : [];
    const slots = playerIds.map(() => '?').join(', ');
    const available = 'NOT EXISTS (SELECT 1 FROM online_members WHERE player_id IN (' + slots + '))';
    const unclaimed = 'NOT EXISTS (SELECT 1 FROM guest_claims WHERE guest_id IN (' + slots + '))';
    // Claim only if every picked player is still available in this same queue.
    const [result] = await this.db.batch([
      this.statement(
        'INSERT INTO online_rooms (code, payload, expires_at) SELECT ?, ?, ? WHERE ' + ready + ' AND ' + available + ' AND ' + unclaimed + unchangedGroup,
        room.code, payload, roomExpiry(room, now), ...playerIds.flatMap(id => [id, matchKey, now]), ...playerIds, ...playerIds, ...snapshotParams,
      ),
      ...playerIds.map(id => this.statement(
        'INSERT INTO online_members (player_id, room_code) SELECT ?, ? WHERE ' + exists,
        id, room.code, room.code, payload,
      )),
      this.statement('DELETE FROM online_queue WHERE player_id IN (' + slots + ') AND ' + exists, ...playerIds, room.code, payload),
    ]);
    return result.meta.changes > 0;
  }

  async cancel(playerId) {
    await this.statement('DELETE FROM online_queue WHERE player_id = ?', playerId).run();
  }
}
