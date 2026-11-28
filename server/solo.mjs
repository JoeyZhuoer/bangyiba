import { publishedTrackPath, songTrackPaths, tracksAfterMisses } from '../dist/audio.mjs';
import { characterComparison, createRound, revealRound, skipSongGuess, songComparison, submitGuess } from '../dist/game.mjs';
import { chooseSong, isSongDifficulty } from '../dist/song-difficulty.mjs';
import { characterPoolEntries, normalizeCharacterPool, normalizeSongPool, songPoolEntries } from '../dist/song-pools.mjs';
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
  return { round: {
    id, mode, pool, ...(mode === 'song' && { difficulty }), status, guesses, feedback, songTracks,
    answerId: status === 'playing' ? null : answerId,
  } };
}

function quizEntries(catalog, mode, pool) {
  return mode === 'song' ? songPoolEntries(catalog.song, pool) : characterPoolEntries(catalog.character, pool);
}

function chooseRound(entries, published, mode, difficulty, previousId) {
  const random = () => crypto.getRandomValues(new Uint32Array(1))[0] / 2 ** 32;
  if (mode === 'character') {
    const state = createRound(entries, previousId, random);
    if (!state) throw new SoloError('no_characters', 409);
    return { ...state, feedback: [], songTracks: [] };
  }
  const candidates = entries.flatMap(entry => {
    const tracks = songTrackPaths(published, entry.id, entry.openingTrack);
    return tracks ? [{ id: entry.id, band: entry.band, songTracks: Object.keys(tracks) }] : [];
  });
  const answer = chooseSong(candidates, { difficulty, previousId, random });
  if (!answer) throw new SoloError('no_song_tracks', 409);
  return { answerId: answer.id, status: 'playing', guesses: [], feedback: [], songTracks: answer.songTracks };
}

async function startRound(db, accountId, catalog, {
  mode, pool: requestedPool, difficulty: requestedDifficulty, newRound, previousRoundId,
}) {
  if (mode !== 'character' && mode !== 'song') throw new SoloError('invalid_settings');
  const difficulty = mode === 'song' ? requestedDifficulty : undefined;
  if (difficulty !== undefined && !isSongDifficulty(difficulty)) throw new SoloError('invalid_settings');
  const pool = (mode === 'song' ? normalizeSongPool : normalizeCharacterPool)(requestedPool ?? 'all');
  if (!pool || (newRound !== undefined && typeof newRound !== 'boolean')) throw new SoloError('invalid_settings');
  if (newRound) validateRoundId(previousRoundId);
  const storedPool = difficulty === 'normal' ? NORMAL_POOL_PREFIX + pool : pool;
  const entries = quizEntries(catalog, mode, pool);
  for (let retry = 0; retry < MAX_RETRIES; retry++) {
    const current = roundRecord(await db.prepare(
      'SELECT round_id, quiz_mode, pool, revision, payload FROM solo_rounds WHERE account_id = ? AND quiz_mode = ? AND pool = ?',
    ).bind(accountId, mode, storedPool).first());
    if (current) {
      const { state } = current;
      const mayAdvance = newRound && current.id === previousRoundId && state.status !== 'playing';
      if (!mayAdvance) return roundView(current);
    } else if (newRound) {
      throw new SoloError('round_not_found', 404);
    }
    const id = crypto.randomUUID();
    const state = chooseRound(entries, catalog.published, mode, difficulty ?? 'veteran', current?.state.answerId);
    const payload = JSON.stringify(state);
    const write = current
      ? db.prepare('UPDATE solo_rounds SET round_id = ?, revision = 0, payload = ? WHERE account_id = ? AND round_id = ? AND revision = ?')
        .bind(id, payload, accountId, current.id, current.revision)
      : db.prepare('INSERT INTO solo_rounds (account_id, quiz_mode, pool, round_id, payload) VALUES (?, ?, ?, ?, ?) ON CONFLICT (account_id, quiz_mode, pool) DO NOTHING')
        .bind(accountId, mode, storedPool, id, payload);
    if ((await write.run()).meta.changes) return roundView({
      id, mode, pool, difficulty: difficulty ?? 'veteran', state,
    });
  }
  throw new SoloError('please_retry', 409);
}

async function loadRound(db, accountId, id) {
  validateRoundId(id);
  const row = roundRecord(await db.prepare(
    'SELECT round_id, quiz_mode, pool, revision, payload FROM solo_rounds WHERE account_id = ? AND round_id = ?',
  ).bind(accountId, id).first());
  if (!row) throw new SoloError('round_not_found', 404);
  return row;
}

async function saveRound(db, accountId, round, state) {
  const payload = JSON.stringify(state);
  const revision = round.revision + 1;
  const update = db.prepare(
    'UPDATE solo_rounds SET revision = ?, payload = ? WHERE account_id = ? AND round_id = ? AND revision = ?',
  ).bind(revision, payload, accountId, round.id, round.revision);
  if (state.status === 'playing') return (await update.run()).meta.changes > 0;

  const won = state.status === 'won';
  const guesses = state.guesses.filter(id => id !== null).length;
  const detail = JSON.stringify(soloResultDetail(state));
  // The result is inserted only when this exact round revision and state won the update.
  const result = db.prepare(
    'INSERT INTO game_results (account_id, match_id, play_type, quiz_mode, outcome, guesses, correct, completed_at, detail) '
    + "SELECT ?, ?, 'solo', ?, ?, ?, ?, ?, ? "
    + 'WHERE EXISTS (SELECT 1 FROM solo_rounds WHERE account_id = ? AND round_id = ? AND revision = ? AND payload = ?) '
    + 'ON CONFLICT (account_id, play_type, match_id) DO NOTHING',
  ).bind(accountId, round.id, round.mode, won ? 'win' : 'loss', guesses, Number(won), Date.now(), detail,
    accountId, round.id, revision, payload);
  const [saved] = await db.batch([update, result]);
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
  const comparison = mode === 'song' ? songComparison : characterComparison;
  return { ...next, feedback: [...state.feedback, guess ? comparison(guess, answer) : null] };
}

async function mutateRound(db, accountId, catalog, action, { roundId, guessId, expectedGuesses }) {
  if (action === 'guess' && (guessId !== null && (typeof guessId !== 'string' || !guessId))) {
    throw new SoloError('invalid_guess');
  }
  if (expectedGuesses !== undefined && (!Number.isInteger(expectedGuesses) || expectedGuesses < 0)) {
    throw new SoloError('invalid_guess');
  }
  const round = await loadRound(db, accountId, roundId);
  const { state } = round;
  if (state.status !== 'playing' || (expectedGuesses !== undefined && state.guesses.length !== expectedGuesses)) {
    return roundView(round);
  }
  const next = action === 'reveal' ? revealRound(state) : guessedRound(round, catalog, guessId);
  if (next === state) return roundView(round);
  if (await saveRound(db, accountId, round, next)) return roundView({ ...round, state: next });
  // The caller may show or retry from the winning state, without spending a second attempt.
  return roundView(await loadRound(db, accountId, roundId));
}

async function streamAudio(db, accountId, published, assets, url) {
  const { mode, state } = await loadRound(db, accountId, url.searchParams.get('round'));
  const track = url.searchParams.get('track');
  const misses = state.guesses.filter(id => id !== state.answerId).length;
  if (mode !== 'song' || !tracksAfterMisses(state.songTracks, misses).includes(track)) {
    throw new SoloError('audio_unavailable', 404);
  }
  const path = publishedTrackPath(published, state.answerId, track);
  if (!path) throw new SoloError('audio_unavailable', 404);
  const response = await assets.fetch(new Request(new URL(path, url.origin)));
  const contentType = response.headers.get('content-type');
  if (!response.ok || !contentType?.startsWith('audio/')) throw new SoloError('audio_unavailable', 404);
  return new Response(response.body, { headers: { 'Content-Type': contentType, 'Cache-Control': 'no-store' } });
}

export async function soloResponse(request, db, account, catalog, assets, readBody) {
  const url = new URL(request.url);
  const action = url.pathname.slice(PREFIX.length);
  try {
    if (!account) throw new SoloError('unauthorized', 401);
    if (!['start', 'guess', 'reveal', 'audio'].includes(action)) throw new SoloError('not_found', 404);
    if (request.method !== (action === 'audio' ? 'GET' : 'POST')) throw new SoloError('invalid_method', 405);
    if (action === 'audio') return await streamAudio(db, account.id, catalog.published, assets, url);
    const body = await readBody(request);
    const result = action === 'start'
      ? await startRound(db, account.id, catalog, body)
      : await mutateRound(db, account.id, catalog, action, body);
    return json(result);
  } catch (error) {
    if (!(error instanceof SoloError)) throw error;
    return json({ error: error.message }, error.status);
  }
}
