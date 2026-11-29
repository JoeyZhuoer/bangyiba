import { onlineResultDetail, onlineResultNames, soloResultDetail } from './result-details.mjs';

const FINISHED_SOLO = "json_extract(s.payload, '$.status') IN ('won', 'lost', 'revealed')";
const FINISHED_ONLINE = "json_extract(o.payload, '$.duel.status') = 'finished'";
const ONLINE_RESULT_ID = "json_extract(o.payload, '$.resultId')";

export async function legacyHistoryDetail(db, accountId, record) {
  if (record.play === 'solo') {
    const source = await db.prepare(`
      SELECT s.payload FROM solo_rounds s
      WHERE s.account_id = ? AND s.round_id = ? AND s.quiz_mode = ? AND ${FINISHED_SOLO}
    `).bind(accountId, record.id, record.mode).first();
    return source ? soloResultDetail(JSON.parse(source.payload)) : null;
  }
  const source = await db.prepare(`
    SELECT o.payload FROM online_rooms o WHERE ${ONLINE_RESULT_ID} = ? AND ${FINISHED_ONLINE}
  `).bind(record.id).first();
  if (!source) return null;
  const { duel, mode } = JSON.parse(source.payload);
  const playerId = `account:${accountId}`;
  if (mode !== record.mode || !duel.players.some(player => player.id === playerId)) return null;
  return onlineResultDetail(duel, playerId, await onlineResultNames(db, duel.players));
}

// The older sources keep only the current solo round or a temporary online room.
// Preserve only completed, recoverable details before the local server resumes cleanup.
export async function backfillHistoryDetails(db) {
  const { results } = await db.prepare(`
    SELECT r.account_id AS accountId, r.match_id AS id, r.play_type AS play, r.quiz_mode AS mode, s.payload
    FROM solo_rounds s JOIN game_results r ON r.account_id = s.account_id AND r.match_id = s.round_id
    WHERE r.play_type = 'solo' AND r.quiz_mode = s.quiz_mode AND r.detail IS NULL AND ${FINISHED_SOLO}
    UNION ALL
    SELECT r.account_id, r.match_id, r.play_type, r.quiz_mode, o.payload
    FROM online_rooms o JOIN game_results r ON r.match_id = ${ONLINE_RESULT_ID}
    WHERE r.play_type = 'online' AND r.detail IS NULL AND ${FINISHED_ONLINE}
    ORDER BY play, id
  `).all();
  const updates = [];
  let previousRoom;
  for (const { accountId, id, play, mode, payload } of results) {
    let detail;
    if (play === 'solo') {
      detail = soloResultDetail(JSON.parse(payload));
    } else {
      if (previousRoom?.id !== id) {
        const room = JSON.parse(payload);
        previousRoom = { id, room, names: await onlineResultNames(db, room.duel.players) };
      }
      if (previousRoom.room.mode === mode) {
        detail = onlineResultDetail(previousRoom.room.duel, `account:${accountId}`, previousRoom.names);
      }
    }
    if (detail) updates.push(db.prepare(`
      UPDATE game_results SET detail = ? WHERE account_id = ? AND play_type = ? AND match_id = ? AND detail IS NULL
    `).bind(JSON.stringify(detail), accountId, play, id));
  }
  let count = 0;
  for (let start = 0; start < updates.length; start += 50) {
    const batch = await db.batch(updates.slice(start, start + 50));
    count += batch.reduce((sum, result) => sum + result.meta.changes, 0);
  }
  return count;
}
