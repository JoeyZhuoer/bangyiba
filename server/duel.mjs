import { CLIP_LENGTHS, characterComparison, createRound, songComparison } from '../dist/game.mjs';
import { ORIGINAL_SONG_TRACKS, SONG_CLIP_SECONDS, songTrackOrder, tracksAfterMisses } from '../dist/audio.mjs';
import { chooseSong, isSongDifficulty } from '../dist/song-difficulty.mjs';

export const ROUND_MS = 120_000;
export const CHARACTER_GUESS_COOLDOWN_MS = 2_000;
export const BETWEEN_ROUNDS_MS = 8_000;
export const BEST_OF_OPTIONS = Object.freeze([1, 3, 5, 7]);
export const SONG_PREP_MS = 3_000;
export const SONG_ANSWER_MS = 30_000;

const LEGACY_SINGLE_TRACKS = ['guitar', 'bass', 'drums'];

function activePlayers(players) {
  return players.filter(player => !player.forfeited);
}

function isActivePlayer(duel, playerId) {
  return duel.players.some(player => player.id === playerId && !player.forfeited);
}

function allPlayersListed(players, playerIds) {
  return players.every(({ id }) => playerIds.includes(id));
}

function allExhausted(duel, players) {
  const limit = guessLimitFor(duel);
  return players.every(({ id }) => duel.round.guesses[id].length >= limit);
}

export function isPlayableSong(entry, legacySong) {
  if (legacySong) return LEGACY_SINGLE_TRACKS.some(track => entry.tracks?.[track]);
  const openingTrack = entry.openingTrack ?? 'drums';
  return Boolean(entry.tracks && Object.hasOwn(entry.tracks, openingTrack) && entry.tracks[openingTrack]);
}

function guessLimitFor(duel) {
  if (duel.mode === 'character') return 6;
  if (duel.round.track) return CLIP_LENGTHS.length;
  return (duel.round.availableTracks ?? ORIGINAL_SONG_TRACKS).length;
}

export function unlockedSongTracks(duel, playerId) {
  if (duel.mode !== 'song' || !isActivePlayer(duel, playerId)) return [];
  const { round } = duel;
  const guesses = round.guesses[playerId];
  if (!guesses) return [];
  if (round.track) return [round.track];
  if (round.songTiming) {
    return round.songTiming.playAt === null ? [] : round.availableTracks.slice(0, round.songTiming.stage);
  }
  const wrongGuesses = guesses.filter(guess => guess.feedback.correct === false).length;
  return tracksAfterMisses(round.availableTracks ?? ORIGINAL_SONG_TRACKS, wrongGuesses);
}

function songStageTiming(stage, readyPlayerIds, players, prepareAt) {
  const playAt = allPlayersListed(players, readyPlayerIds) ? prepareAt + SONG_PREP_MS : null;
  const answerAt = playAt === null ? null : playAt + SONG_CLIP_SECONDS * 1_000;
  return {
    songTiming: { stage, playAt, answerAt, readyPlayerIds, answeredPlayerIds: [] },
    deadlineAt: answerAt === null ? null : answerAt + SONG_ANSWER_MS,
  };
}

function chooseDuelSong(duel, entries, legacySong, random) {
  const playable = entries.filter(entry => isPlayableSong(entry, legacySong));
  const drawn = new Set(duel.history.map(({ answerId }) => answerId));
  const unseen = playable.filter(({ id }) => !drawn.has(id));
  return chooseSong(unseen.length ? unseen : playable, {
    difficulty: duel.difficulty ?? 'veteran', previousId: duel.round?.answerId, random,
  });
}

function startRound(duel, entries, startedAt, random, legacySong = Boolean(duel.round?.track)) {
  const songMode = duel.mode === 'song';
  const song = songMode ? chooseDuelSong(duel, entries, legacySong, random) : null;
  const answerId = songMode ? song?.id : createRound(entries, duel.round?.answerId, random)?.answerId;
  if (!answerId) throw new RangeError('Cannot start a duel without a playable answer');

  let track = null;
  let availableTracks;
  if (song) {
    if (legacySong) {
      const tracks = LEGACY_SINGLE_TRACKS.filter(track => song.tracks[track]);
      track = tracks[Math.floor(random() * tracks.length)];
    } else {
      availableTracks = songTrackOrder(song.openingTrack).filter(track => song.tracks[track]);
    }
  }

  const timing = availableTracks
    ? songStageTiming(1, duel.round?.songTiming?.readyPlayerIds ?? [], activePlayers(duel.players), startedAt)
    : { deadlineAt: startedAt + ROUND_MS };
  return {
    ...duel,
    status: 'playing',
    round: {
      number: (duel.round?.number ?? 0) + 1,
      status: 'playing',
      answerId,
      track,
      ...(availableTracks && { availableTracks }),
      ...timing,
      startedAt,
      nextRoundAt: null,
      winnerId: null,
      reason: null,
      guesses: Object.fromEntries(duel.players.map(player => [player.id, []])),
      readyPlayerIds: [],
    },
  };
}

export function createDuel({ mode, bestOf, players, entries, now, difficulty = 'veteran', random = Math.random, legacySong = false }) {
  if (!['character', 'song'].includes(mode)) throw new RangeError('Unknown duel mode');
  if (mode === 'song' && !isSongDifficulty(difficulty)) throw new RangeError('Unknown song difficulty');
  if (!BEST_OF_OPTIONS.includes(bestOf)) throw new RangeError('Unsupported duel series length');
  const ids = players.map(({ id }) => id);
  if (ids.length < 2 || ids.length > 4 || ids.some(id => !id) || new Set(ids).size !== ids.length) {
    throw new RangeError('A duel requires two to four distinct players');
  }
  if (!Number.isFinite(now)) throw new RangeError('A duel requires a start time');

  const duel = {
    mode,
    ...(mode === 'song' && { difficulty }),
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
  const active = activePlayers(players);
  const highScore = Math.max(...active.map(player => player.score));
  const leaders = active.filter(player => player.score === highScore);
  const clinched = highScore >= (duel.bestOf + 1) / 2;
  const forfeited = reason === 'forfeit';
  const finished = forfeited || clinched || duel.round.number >= duel.bestOf;
  const seriesWinner = finished && leaders.length === 1 ? leaders[0].id : null;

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

function endSongStage(duel, endedAt, reason) {
  const { round } = duel;
  const { stage, readyPlayerIds } = round.songTiming;
  if (stage >= round.availableTracks.length) return endRound(duel, null, reason, endedAt);
  const next = songStageTiming(stage + 1, readyPlayerIds, activePlayers(duel.players), endedAt);
  return { ...duel, round: { ...round, ...next } };
}

export function advanceDuel(duel, { entries, now, random = Math.random }) {
  let current = duel;
  while (true) {
    const { round } = current;
    if (current.status === 'playing' && round.deadlineAt !== null && now >= round.deadlineAt) {
      current = round.songTiming
        ? endSongStage(current, round.deadlineAt, 'timeout')
        : endRound(current, null, 'timeout', round.deadlineAt);
    } else if (current.status === 'between' && now >= current.round.nextRoundAt) {
      current = startRound(current, entries, current.round.nextRoundAt, random);
    } else {
      return current;
    }
  }
}

export function submitDuelGuess(duel, { playerId, entryId, roundNumber = duel.round.number, songStage, entries, now, random }) {
  const current = advanceDuel(duel, { entries, now, random });
  const { round } = current;
  if (!isActivePlayer(current, playerId) || current.status !== 'playing' || round.number !== roundNumber) return current;
  const cooldownUntil = round.cooldownUntil?.[playerId];
  if (current.mode === 'character' && cooldownUntil != null && now < cooldownUntil) return current;

  const guessLimit = guessLimitFor(current);
  const previous = round.guesses[playerId];
  if (previous.length >= guessLimit) return current;
  const skipped = entryId === null && current.mode === 'song';
  const timing = round.songTiming;
  if (timing && (timing.stage !== songStage || timing.answerAt === null || now < timing.answerAt
      || timing.answeredPlayerIds.includes(playerId))) return current;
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
  const nextRound = { ...round, guesses: { ...round.guesses, [playerId]: guesses } };
  if (timing) nextRound.songTiming = { ...timing, answeredPlayerIds: [...timing.answeredPlayerIds, playerId] };
  if (current.mode === 'character' && !correct) {
    nextRound.cooldownUntil = { ...round.cooldownUntil, [playerId]: now + CHARACTER_GUESS_COOLDOWN_MS };
  }
  const next = { ...current, round: nextRound };
  if (correct) return endRound(next, playerId, 'correct', now);
  const active = activePlayers(next.players);
  if (timing && allPlayersListed(active, nextRound.songTiming.answeredPlayerIds)) {
    return endSongStage(next, now, 'exhausted');
  }
  if (!timing && guesses.length === guessLimit && allExhausted(next, active)) {
    return endRound(next, null, 'exhausted', now);
  }
  return next;
}

export function readyDuelAudio(duel, { playerId, roundNumber = duel.round.number, entries, now, random = Math.random }) {
  const current = advanceDuel(duel, { entries, now, random });
  const { round } = current;
  const timing = round.songTiming;
  if (!isActivePlayer(current, playerId) || current.status !== 'playing' || round.number !== roundNumber
      || !timing || timing.readyPlayerIds.includes(playerId)) return current;
  const next = songStageTiming(timing.stage, [...timing.readyPlayerIds, playerId], activePlayers(current.players), now);
  return { ...current, round: { ...round, ...next } };
}

export function readyDuel(duel, { playerId, roundNumber = duel.round.number, entries, now, random = Math.random }) {
  const current = advanceDuel(duel, { entries, now, random });
  const { round } = current;
  if (!isActivePlayer(current, playerId) || current.status !== 'between' || round.number !== roundNumber) return current;
  if (round.readyPlayerIds.includes(playerId)) return current;

  const readyPlayerIds = [...round.readyPlayerIds, playerId];
  const next = { ...current, round: { ...round, readyPlayerIds } };
  return allPlayersListed(activePlayers(next.players), readyPlayerIds) ? startRound(next, entries, now, random) : next;
}

export function forfeitDuel(duel, { playerId, entries, now, random }) {
  const current = advanceDuel(duel, { entries, now, random });
  if (!isActivePlayer(current, playerId) || current.status === 'finished') return current;

  const players = current.players.map(player => player.id === playerId ? { ...player, forfeited: true } : player);
  const withoutLeaver = ids => ids.filter(id => id !== playerId);
  const round = { ...current.round, readyPlayerIds: withoutLeaver(current.round.readyPlayerIds) };
  if (round.songTiming) {
    round.songTiming = {
      ...round.songTiming,
      readyPlayerIds: withoutLeaver(round.songTiming.readyPlayerIds),
      answeredPlayerIds: withoutLeaver(round.songTiming.answeredPlayerIds),
    };
  }
  const next = { ...current, players, round };
  const active = activePlayers(players);
  if (active.length < 2) {
    const winnerId = active[0]?.id ?? null;
    if (next.status === 'playing') return endRound(next, winnerId, 'forfeit', now);
    // The prior round already counted. Leaving here changes the series result only.
    return {
      ...next, status: 'finished', winnerId, reason: winnerId ? 'forfeit' : 'draw',
      round: { ...round, nextRoundAt: null },
    };
  }
  if (next.status === 'between') {
    return allPlayersListed(active, round.readyPlayerIds) ? startRound(next, entries, now, random) : next;
  }
  const timing = round.songTiming;
  if (!timing) return allExhausted(next, active) ? endRound(next, null, 'exhausted', now) : next;
  if (timing.playAt === null && allPlayersListed(active, timing.readyPlayerIds)) {
    return { ...next, round: { ...round, ...songStageTiming(timing.stage, timing.readyPlayerIds, active, now) } };
  }
  if (timing.answerAt !== null && now >= timing.answerAt && allPlayersListed(active, timing.answeredPlayerIds)) {
    return endSongStage(next, now, 'exhausted');
  }
  return next;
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
  const viewer = duel.players.find(player => player.id === playerId);
  if (!viewer) return null;

  const { mode, bestOf, status, winnerId, reason, players, round } = duel;
  const opponents = players.filter(player => player.id !== playerId);
  const own = round.guesses[playerId];
  const guessLimit = guessLimitFor(duel);
  let clipLength = null;
  if (mode === 'song') {
    const clipIndex = round.status === 'ended' ? guessLimit - 1 : Math.min(own.length, guessLimit - 1);
    clipLength = round.track ? CLIP_LENGTHS[clipIndex] : SONG_CLIP_SECONDS;
  }
  const ended = round.status === 'ended';
  const opponentProgress = opponents.map(({ id }) => {
    const guesses = round.guesses[id] ?? [];
    return { id, guessCount: guesses.length, ...(ended && { guesses: publicGuesses(guesses) }) };
  });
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
    opponents: opponentProgress,
    opponentGuessCount: opponentProgress.reduce((total, player) => total + player.guessCount, 0),
    cooldownUntil: mode === 'character' && !ended && !viewer.forfeited ? round.cooldownUntil?.[playerId] ?? null : null,
    readyPlayerIds: [...round.readyPlayerIds],
    winnerId: round.winnerId,
    reason: round.reason,
  };
  if (round.songTiming) {
    const { stage, playAt, answerAt, readyPlayerIds, answeredPlayerIds } = round.songTiming;
    view.songTiming = {
      stage, playAt, answerAt, deadlineAt: round.deadlineAt, readyPlayerIds: [...readyPlayerIds],
      answered: answeredPlayerIds.includes(playerId),
    };
  }
  if (ended) {
    view.answerId = round.answerId;
    if (opponents.length === 1) view.opponentGuesses = opponentProgress[0].guesses;
  }

  return {
    mode, bestOf, status, winnerId, reason,
    ...(mode === 'song' && { difficulty: duel.difficulty ?? 'veteran' }),
    players: players.map(player => ({ ...player })),
    round: view,
    history: duel.history.map(({ guesses, ...result }) => {
      if (!guesses) return result;
      const others = opponents.map(({ id }) => ({ id, guesses: publicGuesses(guesses[id] ?? []) }));
      return {
        ...result,
        myGuesses: publicGuesses(guesses[playerId] ?? []),
        opponents: others,
        ...(others.length === 1 && { opponentGuesses: others[0].guesses }),
      };
    }),
  };
}
