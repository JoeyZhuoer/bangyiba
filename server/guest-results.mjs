const guestToken = /^Bearer ([0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12})$/i;
const encoder = new TextEncoder();

export const UNCLAIMED_GUEST = 'NOT EXISTS (SELECT 1 FROM guest_claims WHERE guest_id = ?)';

export async function guestIdFor(request) {
  const token = request.headers.get('Authorization')?.match(guestToken)?.[1];
  if (!token) return null;
  const hash = await crypto.subtle.digest('SHA-256', encoder.encode(token.toLowerCase()));
  return Array.from(new Uint8Array(hash), byte => byte.toString(16).padStart(2, '0')).join('');
}

export async function guestHasClaim(db, guestId) {
  return Boolean(await db.prepare('SELECT 1 FROM guest_claims WHERE guest_id = ?').bind(guestId).first());
}

export function guestResultStatements(db, result, { sql, params } = { sql: '1', params: [] }) {
  const { guestId, matchId, play, mode, outcome, guesses, correct, completedAt, detail = null } = result;
  const payload = detail === null ? null : JSON.stringify(detail);
  return [
    db.prepare(`
      INSERT INTO guest_game_results (guest_id, match_id, play_type, quiz_mode, outcome, guesses, correct, completed_at, detail)
      SELECT ?, ?, ?, ?, ?, ?, ?, ?, ? WHERE ${sql}
      ON CONFLICT (guest_id, play_type, match_id) DO NOTHING
    `).bind(guestId, matchId, play, mode, outcome, guesses, correct, completedAt, payload, ...params),
    db.prepare(`
      INSERT INTO game_results (account_id, match_id, play_type, quiz_mode, outcome, guesses, correct, completed_at, detail)
      SELECT c.account_id, r.match_id, r.play_type, r.quiz_mode, r.outcome, r.guesses, r.correct, r.completed_at, r.detail
      FROM guest_game_results r JOIN guest_claims c ON c.guest_id = r.guest_id
      WHERE r.guest_id = ? AND r.match_id = ? AND r.play_type = ? AND (${sql})
      ON CONFLICT (account_id, play_type, match_id) DO NOTHING
    `).bind(guestId, matchId, play, ...params),
  ];
}
