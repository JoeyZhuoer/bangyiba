import { publishedTrackPath, songTrackPaths, tracksAfterMisses } from '../dist/audio.mjs';
import { characterComparison, createRound, revealRound, skipSongGuess, songComparison, submitGuess } from '../dist/game.mjs';
import { voiceComparison } from '../dist/voice-quiz.mjs';
import { chooseSong, isSongDifficulty, recentSongIds } from '../dist/song-difficulty.mjs';
import { characterPoolEntries, normalizeCharacterPool, normalizeSongPool, songPoolEntries } from '../dist/song-pools.mjs';
import { guestHasClaim, guestResultStatements, UNCLAIMED_GUEST } from './guest-results.mjs';
import { soloResultDetail } from './result-details.mjs';

const PREFIX = '/api/solo/';
const ROUND_ID = /^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/;
const CHARACTER_ATTEMPTS = 6;
const MAX_RETRIES = 6;
// Store the weighted round beside the legacy uniform round in the existing pool key.
const NORMAL_POOL_PREFIX = 'normal:';

class SoloError extends Error {
  constructor(code, status = 400) {
    super(code);
    this.status = status;
  }
}

function json(data, status = 200) {
  return Response.json(data, { status, headers: { 'Cache-Control': 'no-store' } });
}

function validateRoundId(id) {
  if (typeof id !== 'string' || !ROUND_ID.test(id)) throw new SoloError('invalid_round');
}

function roundRecord(row) {
  if (!row) return row;
  const mode = row.quiz_mode;
  const normal = mode === 'song' && row.pool.startsWith(NORMAL_POOL_PREFIX);
  return {
    id: row.round_id, mode, pool: normal ? row.pool.slice(NORMAL_POOL_PREFIX.length) : row.pool,
    ...(mode === 'song' && { difficulty: normal ? 'normal' : 'veteran' }),
    revision: row.revision, state: JSON.parse(row.payload),
  };
}

function roundView(record) {
  const { id, mode, pool, difficulty, state } = record;
  const { answerId, status, guesses, feedback, songTracks } = state;
  const serverNow = Date.now();
  return { round: {
    id, mode, pool, ...(mode === 'song' && { difficulty }), status, guesses, feedback, songTracks,
    answerId: status === 'playing' ? null : answerId,
    ...(mode === 'song' && status !== 'playing' && state.fever?.endAt > serverNow && { fever: state.fever, serverNow }),
  } };
}

function quizEntries(catalog, mode, pool) {
  return mode === 'song' ? songPoolEntries(catalog.song, pool) : characterPoolEntries(catalog[mode], pool);
}

function chooseRound(entries, published, mode, difficulty, previous) {
  const previousId = previous?.answerId;
  const random = () => crypto.getRandomValues(new Uint32Array(1))[0] / 2 ** 32;
  if (mode !== 'song') {
    const state = createRound(entries, previousId, random);
    if (!state) throw new SoloError(mode === 'voice' ? 'no_voice_actors' : 'no_characters', 409);
    return { ...state, feedback: [], songTracks: [] };
  }
  const candidates = entries.flatMap(entry => {
    const tracks = songTrackPaths(published, entry.id, entry.openingTrack);
    return tracks ? [{ id: entry.id, band: entry.band, songTracks: Object.keys(tracks) }] : [];
  });
  const recentIds = recentSongIds(previousId, previous?.recentSongIds);
  const answer = chooseSong(candidates, { difficulty, previousId, recentIds, random });
  if (!answer) throw new SoloError('no_song_tracks', 409);
  return { answerId: answer.id, status: 'playing', guesses: [], feedback: [], songTracks: answer.songTracks, recentSongIds: recentIds };
}

async function startRound(db, owner, catalog, {
  mode, pool: requestedPool, difficulty: requestedDifficulty, newRound, previousRoundId,
}) {
  const { id: ownerId, guest, table, ownerColumn } = owner;
  if (!['character', 'song', 'voice'].includes(mode)) throw new SoloError('invalid_settings');
  const difficulty = mode === 'song' ? requestedDifficulty : undefined;
  if (difficulty !== undefined && !isSongDifficulty(difficulty)) throw new SoloError('invalid_settings');
  const pool = (mode === 'song' ? normalizeSongPool : normalizeCharacterPool)(requestedPool ?? 'all');
  if (!pool || (newRound !== undefined && typeof newRound !== 'boolean')) throw new SoloError('invalid_settings');
  if (newRound) validateRoundId(previousRoundId);
  const storedPool = difficulty === 'normal' ? NORMAL_POOL_PREFIX + pool : pool;
  const entries = quizEntries(catalog, mode, pool);
  const eligible = guest ? UNCLAIMED_GUEST : '1';
  const eligibleParams = guest ? [ownerId] : [];
  for (let retry = 0; retry < MAX_RETRIES; retry++) {
    const current = roundRecord(await db.prepare(
      `SELECT round_id, quiz_mode, pool, revision, payload FROM ${table} WHERE ${ownerColumn} = ? AND quiz_mode = ? AND pool = ?`,
    ).bind(ownerId, mode, storedPool).first());
    if (current) {
      const { state } = current;
      const mayAdvance = newRound && current.id === previousRoundId && state.status !== 'playing';
      if (!mayAdvance) return roundView(current);
    } else if (newRound) {
      throw new SoloError('round_not_found', 404);
    }
    if (guest && await guestHasClaim(db, ownerId)) throw new SoloError('guest_claimed', 409);
    const id = crypto.randomUUID();
    const state = chooseRound(entries, catalog.published, mode, difficulty ?? 'veteran', current?.state);
    const payload = JSON.stringify(state);
    const write = current
      ? db.prepare(`UPDATE ${table} SET round_id = ?, revision = 0, payload = ? WHERE ${ownerColumn} = ? AND round_id = ? AND revision = ? AND ${eligible}`)
        .bind(id, payload, ownerId, current.id, current.revision, ...eligibleParams)
      : db.prepare(`INSERT INTO ${table} (${ownerColumn}, quiz_mode, pool, round_id, payload) SELECT ?, ?, ?, ?, ? WHERE ${eligible} ON CONFLICT (${ownerColumn}, quiz_mode, pool) DO NOTHING`)
        .bind(ownerId, mode, storedPool, id, payload, ...eligibleParams);
    if ((await write.run()).meta.changes) return roundView({
      id, mode, pool, difficulty: difficulty ?? 'veteran', state,
    });
  }
  throw new SoloError('please_retry', 409);
}

async function loadRound(db, { id: ownerId, table, ownerColumn }, id) {
  validateRoundId(id);
  const row = roundRecord(await db.prepare(
    `SELECT round_id, quiz_mode, pool, revision, payload FROM ${table} WHERE ${ownerColumn} = ? AND round_id = ?`,
  ).bind(ownerId, id).first());
  if (!row) throw new SoloError('round_not_found', 404);
  return row;
}

async function saveRound(db, { id: ownerId, guest, table, ownerColumn }, round, state) {
  const payload = JSON.stringify(state);
  const revision = round.revision + 1;
  const update = db.prepare(
    `UPDATE ${table} SET revision = ?, payload = ? WHERE ${ownerColumn} = ? AND round_id = ? AND revision = ?`,
  ).bind(revision, payload, ownerId, round.id, round.revision);
  if (state.status === 'playing') return (await update.run()).meta.changes > 0;

  const correct = Number(state.status === 'won');
  const outcome = correct ? 'win' : 'loss';
  const guesses = state.guesses.filter(id => id !== null).length;
  const detail = soloResultDetail(state);
  const completedAt = Date.now();
  // The result is inserted only when this exact round revision and state won the update.
  const guard = {
    sql: `EXISTS (SELECT 1 FROM ${table} WHERE ${ownerColumn} = ? AND round_id = ? AND revision = ? AND payload = ?)`,
    params: [ownerId, round.id, revision, payload],
  };
  const results = guest
    ? guestResultStatements(db, {
      guestId: ownerId, matchId: round.id, play: 'solo', mode: round.mode,
      outcome, guesses, correct, completedAt, detail,
    }, guard)
    : [db.prepare(`
      INSERT INTO game_results (account_id, match_id, play_type, quiz_mode, outcome, guesses, correct, completed_at, detail)
      SELECT ?, ?, 'solo', ?, ?, ?, ?, ?, ? WHERE ${guard.sql}
      ON CONFLICT (account_id, play_type, match_id) DO NOTHING
    `).bind(ownerId, round.id, round.mode, outcome, guesses, correct, completedAt, JSON.stringify(detail), ...guard.params)];
  const [saved] = await db.batch([update, ...results]);
  return saved.meta.changes > 0;
}

function guessedRound(round, catalog, guessId) {
  const { mode, pool, state } = round;
  if (guessId === null && mode !== 'song') throw new SoloError('invalid_guess');
  const entries = quizEntries(catalog, mode, pool);
  const answer = entries.find(entry => entry.id === state.answerId);
  if (!answer) throw new SoloError('invalid_round', 409);
  const guess = guessId === null ? null : entries.find(entry => entry.id === guessId);
  if (guessId !== null && !guess) throw new SoloError('invalid_guess');

  const limit = mode === 'song' ? state.songTracks.length : CHARACTER_ATTEMPTS;
  const next = guess ? submitGuess(state, guess.id, limit) : skipSongGuess(state, limit);
  if (next === state) return state;
  const comparison = mode === 'song' ? songComparison : mode === 'voice' ? voiceComparison : characterComparison;
  return { ...next, feedback: [...state.feedback, guess ? comparison(guess, answer) : null] };
}

async function mutateRound(db, owner, catalog, action, { roundId, guessId, expectedGuesses }) {
  if (action === 'guess' && (guessId !== null && (typeof guessId !== 'string' || !guessId))) {
    throw new SoloError('invalid_guess');
  }
  if (expectedGuesses !== undefined && (!Number.isInteger(expectedGuesses) || expectedGuesses < 0)) {
    throw new SoloError('invalid_guess');
  }
  const round = await loadRound(db, owner, roundId);
  const { state } = round;
  if (state.status !== 'playing' || (expectedGuesses !== undefined && state.guesses.length !== expectedGuesses)) {
    return roundView(round);
  }
  let next = action === 'reveal' ? revealRound(state) : guessedRound(round, catalog, guessId);
  if (next === state) return roundView(round);
  const clip = round.mode === 'song' && next.status !== 'playing' && catalog.fever?.[next.answerId];
  if (clip) {
    const startAt = Date.now();
    next = { ...next, fever: { startAt, endAt: startAt + clip.duration * 1000, duration: clip.duration } };
  }
  if (await saveRound(db, owner, round, next)) return roundView({ ...round, state: next });
  // The caller may show or retry from the winning state, without spending a second attempt.
  return roundView(await loadRound(db, owner, roundId));
}

async function streamAudio(db, owner, catalog, assets, url) {
  const { mode, state } = await loadRound(db, owner, url.searchParams.get('round'));
  const track = url.searchParams.get('track');
  const misses = state.guesses.filter(id => id !== state.answerId).length;
  const path = mode !== 'song' ? null : track === 'fever'
    ? state.status !== 'playing' && state.fever?.endAt > Date.now() && catalog.fever?.[state.answerId]?.src
    : tracksAfterMisses(state.songTracks, misses).includes(track) && publishedTrackPath(catalog.published, state.answerId, track);
  if (!path) throw new SoloError('audio_unavailable', 404);
  const response = await assets.fetch(new Request(new URL(path, url.origin)));
  const contentType = response.headers.get('content-type');
  if (!response.ok || !contentType?.startsWith('audio/')) throw new SoloError('audio_unavailable', 404);
  return new Response(response.body, { headers: { 'Content-Type': contentType, 'Cache-Control': 'no-store' } });
}

export async function soloResponse(request, db, participant, catalog, assets, readBody) {
  const url = new URL(request.url);
  const action = url.pathname.slice(PREFIX.length);
  try {
    if (!participant) throw new SoloError('unauthorized', 401);
    if (!['start', 'guess', 'reveal', 'audio'].includes(action)) throw new SoloError('not_found', 404);
    if (request.method !== (action === 'audio' ? 'GET' : 'POST')) throw new SoloError('invalid_method', 405);
    const { id, guest } = participant;
    const owner = { id, guest, table: guest ? 'guest_solo_rounds' : 'solo_rounds', ownerColumn: guest ? 'guest_id' : 'account_id' };
    if (action === 'audio') return await streamAudio(db, owner, catalog, assets, url);
    const body = await readBody(request);
    const result = action === 'start'
      ? await startRound(db, owner, catalog, body)
      : await mutateRound(db, owner, catalog, action, body);
    return json(result);
  } catch (error) {
    if (!(error instanceof SoloError)) throw error;
    return json({ error: error.message }, error.status);
  }
}
