import { CLIP_LENGTHS, characterComparison, createRound, songComparison } from '../dist/game.mjs';
import { ORIGINAL_SONG_TRACKS, SONG_CLIP_SECONDS, SONG_TRACK_ORDER, tracksAfterMisses } from '../dist/audio.mjs';

export const ROUND_MS = 120_000;
export const BETWEEN_ROUNDS_MS = 8_000;
export const BEST_OF_OPTIONS = Object.freeze([1, 3, 5, 7]);

const LEGACY_SINGLE_TRACKS = ['guitar', 'bass', 'drums'];

export function isPlayableSong(entry, legacySong) {
  if (legacySong) return LEGACY_SINGLE_TRACKS.some(track => entry.tracks?.[track]);
  return Boolean(entry.tracks?.drums);
}

function guessLimitFor(duel) {
  if (duel.mode === 'character') return 6;
  if (duel.round.track) return CLIP_LENGTHS.length;
  return (duel.round.availableTracks ?? ORIGINAL_SONG_TRACKS).length;
}

export function unlockedSongTracks(duel, playerId) {
  if (duel.mode !== 'song') return [];
  const { round } = duel;
  const guesses = round.guesses[playerId];
  if (!guesses) return [];
  if (round.track) return [round.track];
  const wrongGuesses = guesses.filter(guess => guess.feedback.correct === false).length;
  return tracksAfterMisses(round.availableTracks ?? ORIGINAL_SONG_TRACKS, wrongGuesses);
}

function startRound(duel, entries, startedAt, random, legacySong = Boolean(duel.round?.track)) {
  const candidates = duel.mode === 'song' ? entries.filter(entry => isPlayableSong(entry, legacySong)) : entries;
  const target = createRound(candidates, duel.round?.answerId, random);
  if (!target) throw new RangeError('Cannot start a duel without a playable answer');

  let track = null;
  let availableTracks;
  if (duel.mode === 'song') {
    const answer = candidates.find(entry => entry.id === target.answerId);
    if (legacySong) {
      const tracks = LEGACY_SINGLE_TRACKS.filter(track => answer.tracks[track]);
      track = tracks[Math.floor(random() * tracks.length)];
    } else {
      availableTracks = SONG_TRACK_ORDER.filter(track => answer.tracks[track]);
    }
  }

  return {
    ...duel,
    status: 'playing',
    round: {
      number: (duel.round?.number ?? 0) + 1,
      status: 'playing',
      answerId: target.answerId,
      track,
      ...(availableTracks && { availableTracks }),
      startedAt,
      deadlineAt: startedAt + ROUND_MS,
      nextRoundAt: null,
      winnerId: null,
      reason: null,
      guesses: Object.fromEntries(duel.players.map(player => [player.id, []])),
      readyPlayerIds: [],
    },
  };
}

export function createDuel({ mode, bestOf, players, entries, now, random = Math.random, legacySong = false }) {
  if (!['character', 'song'].includes(mode)) throw new RangeError('Unknown duel mode');
  if (!BEST_OF_OPTIONS.includes(bestOf)) throw new RangeError('Unsupported duel series length');
  if (players.length !== 2 || players.some(player => !player.id) || players[0].id === players[1].id) {
    throw new RangeError('A duel requires two distinct players');
  }
  if (!Number.isFinite(now)) throw new RangeError('A duel requires a start time');

  const duel = {
    mode,
    bestOf,
    players: players.map(({ id, name }) => ({ id, name, score: 0 })),
    winnerId: null,
    reason: null,
    history: [],
  };
  return startRound(duel, entries, now, random, legacySong);
}

function endRound(duel, winnerId, reason, endedAt) {
  const players = duel.players.map(player => ({
    ...player,
    score: player.score + Number(player.id === winnerId),
  }));
  const [first, second] = players;
  const clinched = Math.max(first.score, second.score) >= (duel.bestOf + 1) / 2;
  const forfeited = reason === 'forfeit';
  const finished = forfeited || clinched || duel.round.number >= duel.bestOf;
  let seriesWinner = null;
  if (forfeited) seriesWinner = winnerId;
  else if (finished && first.score !== second.score) seriesWinner = first.score > second.score ? first.id : second.id;

  const round = {
    ...duel.round,
    status: 'ended',
    winnerId,
    reason,
    nextRoundAt: finished ? null : endedAt + BETWEEN_ROUNDS_MS,
  };
  const { number, answerId, track } = round;
  const seriesReason = seriesWinner ? (forfeited ? 'forfeit' : 'score') : 'draw';
  return {
    ...duel,
    players,
    round,
    status: finished ? 'finished' : 'between',
    winnerId: seriesWinner,
    reason: finished ? seriesReason : null,
    history: [...duel.history, { number, winnerId, reason, answerId, track, guesses: round.guesses }],
  };
}

export function advanceDuel(duel, { entries, now, random = Math.random }) {
  let current = duel;
  while (true) {
    if (current.status === 'playing' && now >= current.round.deadlineAt) {
      current = endRound(current, null, 'timeout', current.round.deadlineAt);
    } else if (current.status === 'between' && now >= current.round.nextRoundAt) {
      current = startRound(current, entries, current.round.nextRoundAt, random);
    } else {
      return current;
    }
  }
}

function opponentOf(duel, playerId) {
  if (!duel.players.some(player => player.id === playerId)) return null;
  return duel.players.find(player => player.id !== playerId);
}

export function submitDuelGuess(duel, { playerId, entryId, roundNumber = duel.round.number, entries, now, random }) {
  const current = advanceDuel(duel, { entries, now, random });
  const { round } = current;
  const opponent = opponentOf(current, playerId);
  if (!opponent || current.status !== 'playing' || round.number !== roundNumber) return current;

  const guessLimit = guessLimitFor(current);
  const previous = round.guesses[playerId];
  if (previous.length >= guessLimit) return current;
  const skipped = entryId === null && current.mode === 'song';
  if (!skipped && previous.some(guess => guess.entryId === entryId)) return current;
  const entry = entries.find(candidate => candidate.id === entryId);
  if (!skipped && !entry) return current;

  const answer = entries.find(candidate => candidate.id === round.answerId);
  const correct = entryId === round.answerId;
  let feedback;
  if (skipped) feedback = { correct: false };
  else if (current.mode === 'song') feedback = songComparison(entry, answer);
  else feedback = characterComparison(entry, answer);
  const guesses = [...previous, { entryId, feedback }];
  const next = { ...current, round: { ...round, guesses: { ...round.guesses, [playerId]: guesses } } };
  if (correct) return endRound(next, playerId, 'correct', now);
  if (guesses.length === guessLimit && round.guesses[opponent.id].length === guessLimit) {
    return endRound(next, null, 'exhausted', now);
  }
  return next;
}

export function readyDuel(duel, { playerId, roundNumber = duel.round.number, entries, now, random = Math.random }) {
  const current = advanceDuel(duel, { entries, now, random });
  const { round } = current;
  if (!opponentOf(current, playerId) || current.status !== 'between' || round.number !== roundNumber) return current;
  if (round.readyPlayerIds.includes(playerId)) return current;

  const readyPlayerIds = [...round.readyPlayerIds, playerId];
  const next = { ...current, round: { ...round, readyPlayerIds } };
  return readyPlayerIds.length === current.players.length ? startRound(next, entries, now, random) : next;
}

export function forfeitDuel(duel, { playerId, entries, now, random }) {
  const current = advanceDuel(duel, { entries, now, random });
  const opponent = opponentOf(current, playerId);
  if (!opponent || current.status === 'finished') return current;
  if (current.status === 'playing') return endRound(current, opponent.id, 'forfeit', now);

  // The prior round already counted. Leaving here changes the series result only.
  return {
    ...current,
    status: 'finished',
    winnerId: opponent.id,
    reason: 'forfeit',
    round: { ...current.round, nextRoundAt: null },
  };
}

function publicGuesses(guesses) {
  return guesses.map(({ entryId, feedback }) => ({
    entryId,
    feedback: {
      ...feedback,
      ...(feedback.instrumentOverlap && { instrumentOverlap: [...feedback.instrumentOverlap] }),
    },
  }));
}

export function duelView(duel, { playerId }) {
  const opponent = opponentOf(duel, playerId);
  if (!opponent) return null;

  const { mode, bestOf, status, winnerId, reason, players, round } = duel;
  const own = round.guesses[playerId];
  const other = round.guesses[opponent.id];
  const guessLimit = guessLimitFor(duel);
  let clipLength = null;
  if (mode === 'song') {
    const clipIndex = round.status === 'ended' ? guessLimit - 1 : Math.min(own.length, guessLimit - 1);
    clipLength = round.track ? CLIP_LENGTHS[clipIndex] : SONG_CLIP_SECONDS;
  }
  const view = {
    number: round.number,
    status: round.status,
    startedAt: round.startedAt,
    deadlineAt: round.deadlineAt,
    nextRoundAt: round.nextRoundAt,
    track: round.track,
    tracks: unlockedSongTracks(duel, playerId),
    guessLimit,
    clipLength,
    myGuesses: publicGuesses(own),
    opponentGuessCount: other.length,
    readyPlayerIds: [...round.readyPlayerIds],
    winnerId: round.winnerId,
    reason: round.reason,
  };
  if (round.status === 'ended') {
    view.answerId = round.answerId;
    view.opponentGuesses = publicGuesses(other);
  }

  return {
    mode, bestOf, status, winnerId, reason,
    players: players.map(player => ({ ...player })),
    round: view,
    history: duel.history.map(({ guesses, ...result }) => {
      if (!guesses) return result;
      return {
        ...result,
        myGuesses: publicGuesses(guesses[playerId] ?? []),
        opponentGuesses: publicGuesses(guesses[opponent.id] ?? []),
      };
    }),
  };
}
