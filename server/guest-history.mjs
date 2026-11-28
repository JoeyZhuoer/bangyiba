import { guestResultStatements } from './guest-results.mjs';
import { onlineResultDetail, onlineResultNames } from './result-details.mjs';
import { COMPLETED_TTL, onlineResults } from './rooms.mjs';

export async function resolveClaimedGuestNames(db, matchId, detail) {
  const players = detail?.players;
  if (!Array.isArray(players) || players.length < 2 || players.length > 4
    || !players.some(player => player?.name === null)) return detail;

  const { results } = await db.prepare(`
    SELECT r.detail, a.username
    FROM guest_game_results r JOIN guest_claims c ON c.guest_id = r.guest_id
    JOIN accounts a ON a.id = c.account_id
    WHERE r.play_type = 'online' AND r.match_id = ? AND r.detail IS NOT NULL
    LIMIT ?
  `).bind(matchId, players.length + 1).all();
  if (results.length > players.length) return detail;

  const names = new Map();
  for (const { detail: snapshot, username } of results) {
    let seats;
    try { seats = JSON.parse(snapshot)?.players; } catch { continue; }
    if (!Array.isArray(seats) || seats.length !== players.length) continue;
    const ownSeats = seats.flatMap((seat, index) => seat?.self === true ? [index] : []);
    if (ownSeats.length !== 1 || players[ownSeats[0]]?.name !== null) continue;
    const [index] = ownSeats;
    // An ambiguous seat stays unnamed rather than taking either claim.
    names.set(index, names.has(index) ? null : username);
  }
  if (![...names.values()].some(Boolean)) return detail;
  return { ...detail, players: players.map((player, index) => {
    const name = names.get(index);
    return name ? { ...player, name } : player;
  }) };
}

export async function legacyGuestResults(db, guestId = null) {
  const { results } = await db.prepare(`
    SELECT o.payload, o.expires_at AS expiresAt, json_extract(p.value, '$.id') AS guestId
    FROM online_rooms o JOIN json_each(o.payload, '$.duel.players') p
    WHERE json_extract(o.payload, '$.duel.status') = 'finished'
      AND json_extract(o.payload, '$.resultId') IS NOT NULL
      AND length(json_extract(p.value, '$.id')) = 64
      AND json_extract(p.value, '$.id') NOT GLOB '*[^0-9a-f]*'
      ${guestId ? `AND json_extract(p.value, '$.id') = ?
        AND NOT EXISTS (SELECT 1 FROM guest_claims c WHERE c.guest_id = ?)` : ''}
      AND NOT EXISTS (
        SELECT 1 FROM guest_game_results r WHERE r.guest_id = json_extract(p.value, '$.id') AND r.play_type = 'online'
          AND r.match_id = json_extract(o.payload, '$.resultId')
      )
    ORDER BY o.code
  `).bind(...(guestId ? [guestId, guestId] : [])).all();
  const records = [];
  let previousRoom;
  for (const { payload, expiresAt, guestId: playerId } of results) {
    if (previousRoom?.payload !== payload) {
      const room = JSON.parse(payload);
      previousRoom = { payload, room, names: await onlineResultNames(db, room.duel.players), results: onlineResults(room) };
    }
    const { room, names } = previousRoom;
    const result = previousRoom.results.find(player => player.playerId === playerId);
    if (!result) continue;
    const { outcome, guesses, correct } = result;
    records.push({ guestId: playerId, matchId: room.resultId, play: 'online', mode: room.mode, outcome, guesses, correct,
      completedAt: expiresAt - COMPLETED_TTL, detail: onlineResultDetail(room.duel, playerId, names) });
  }
  return records;
}

export async function backfillGuestResults(db) {
  const results = await legacyGuestResults(db);
  for (let start = 0; start < results.length; start += 25) {
    await db.batch(results.slice(start, start + 25).flatMap(result => guestResultStatements(db, result)));
  }
  return results.length;
}
