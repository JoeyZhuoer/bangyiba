const WAITING_TTL = 20 * 60_000;
const PLAYING_TTL = 90 * 60_000;
const COMPLETED_TTL = 45 * 60_000;
const QUEUE_TTL = 25_000;

function roomExpiry(room, now) {
  if (!room.duel) return now + WAITING_TTL;
  return now + (room.duel.status === 'finished' ? COMPLETED_TTL : PLAYING_TTL);
}

function record(row) {
  return row ? { revision: row.revision, room: JSON.parse(row.payload) } : null;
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
      'SELECT revision, payload FROM online_rooms WHERE code = ? AND expires_at > ?',
      code, now,
    ).first());
  }

  async active(playerId, now) {
    return record(await this.statement(
      'SELECT r.revision, r.payload FROM online_members m JOIN online_rooms r ON m.room_code = r.code WHERE m.player_id = ? AND r.expires_at > ?',
      playerId, now,
    ).first());
  }

  async create(room, playerId, now) {
    await this.db.batch([
      this.statement(
        'INSERT INTO online_rooms (code, payload, expires_at) VALUES (?, ?, ?)',
        room.code, JSON.stringify(room), roomExpiry(room, now),
      ),
      this.statement('INSERT INTO online_members (player_id, room_code) VALUES (?, ?)', playerId, room.code),
      this.statement('DELETE FROM online_queue WHERE player_id = ?', playerId),
    ]);
  }

  async save(previous, room, now, change = {}) {
    const payload = JSON.stringify(room);
    const params = [room.code, previous.revision + 1, payload];
    // Dependent membership writes run only if this exact revision and payload won the room update.
    const saved = 'EXISTS (SELECT 1 FROM online_rooms WHERE code = ? AND revision = ? AND payload = ?)';
    const update = this.statement(
      'UPDATE online_rooms SET revision = revision + 1, payload = ?, expires_at = ? WHERE code = ? AND revision = ? AND expires_at > ?',
      payload, roomExpiry(room, now), room.code, previous.revision, now,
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
    }
    const [result] = await this.db.batch(statements);
    return result.meta.changes > 0;
  }

  async close(previous) {
    const result = await this.statement(
      'DELETE FROM online_rooms WHERE code = ? AND revision = ?',
      previous.room.code, previous.revision,
    ).run();
    return result.meta.changes > 0;
  }

  async enqueue(playerId, matchKey, now) {
    await this.statement(
      'INSERT INTO online_queue (player_id, match_key, joined_at, expires_at) '
      + 'SELECT ?, ?, ?, ? WHERE NOT EXISTS (SELECT 1 FROM online_members WHERE player_id = ?) '
      + 'ON CONFLICT(player_id) DO UPDATE SET '
      + 'joined_at = CASE WHEN online_queue.match_key = excluded.match_key AND online_queue.expires_at > excluded.joined_at '
      + 'THEN online_queue.joined_at ELSE excluded.joined_at END, '
      + 'match_key = excluded.match_key, expires_at = excluded.expires_at',
      playerId, matchKey, now, now + QUEUE_TTL, playerId,
    ).run();
  }

  async opponent(playerId, matchKey, now) {
    const result = await this.statement(
      'SELECT player_id FROM online_queue WHERE match_key = ? AND player_id != ? AND expires_at > ? ORDER BY joined_at, player_id LIMIT 1',
      matchKey, playerId, now,
    ).first();
    return result?.player_id ?? null;
  }

  async claimPair(room, playerId, opponentId, matchKey, now) {
    const payload = JSON.stringify(room);
    const exists = 'EXISTS (SELECT 1 FROM online_rooms WHERE code = ? AND payload = ?)';
    const queueEntry = 'EXISTS (SELECT 1 FROM online_queue WHERE player_id = ? AND match_key = ? AND expires_at > ?)';
    // Both live queue entries are checked inside the same transaction that creates the room.
    const [result] = await this.db.batch([
      this.statement(
        'INSERT INTO online_rooms (code, payload, expires_at) SELECT ?, ?, ? WHERE ' + queueEntry + ' AND ' + queueEntry,
        room.code, payload, roomExpiry(room, now), playerId, matchKey, now, opponentId, matchKey, now,
      ),
      this.statement('INSERT INTO online_members (player_id, room_code) SELECT ?, ? WHERE ' + exists, playerId, room.code, room.code, payload),
      this.statement('INSERT INTO online_members (player_id, room_code) SELECT ?, ? WHERE ' + exists, opponentId, room.code, room.code, payload),
      this.statement('DELETE FROM online_queue WHERE player_id IN (?, ?) AND ' + exists, playerId, opponentId, room.code, payload),
    ]);
    return result.meta.changes > 0;
  }

  async cancel(playerId) {
    await this.statement('DELETE FROM online_queue WHERE player_id = ?', playerId).run();
  }
}
