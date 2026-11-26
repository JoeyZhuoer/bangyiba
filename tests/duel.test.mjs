import assert from 'node:assert/strict';
import test from 'node:test';
import {
  advanceDuel,
  BETWEEN_ROUNDS_MS,
  createDuel,
  duelView,
  forfeitDuel,
  readyDuel,
  ROUND_MS,
  submitDuelGuess,
} from '../server/duel.mjs';

const players = [{ id: 'alice', name: 'Alice' }, { id: 'bob', name: 'Bob' }];
const characters = Array.from({ length: 7 }, (_, index) => ({
  id: `character-${index}`,
  band: 'band-1',
  instruments: ['guitar'],
  birthday: `${index + 1}-01`,
}));
const now = 1700000000000;
const options = { entries: characters, now, random: () => 0 };

function createCharacterDuel(bestOf = 3) {
  return createDuel({ ...options, mode: 'character', bestOf, players });
}

function guess(duel, playerId, entryId, override) {
  return submitDuelGuess(duel, { ...options, playerId, entryId, ...override });
}

test('live views include only own guesses and aggregate opponent progress', () => {
  let duel = createCharacterDuel();
  assert.equal(duelView(duel, { playerId: 'outsider' }), null);
  duel = guess(duel, 'alice', 'character-1');
  duel = guess(duel, 'bob', 'character-2');

  const live = duelView(duel, { playerId: 'alice' });
  assert.equal(live.status, 'playing');
  assert.equal(live.round.deadlineAt, now + ROUND_MS);
  assert.equal(live.round.opponentGuessCount, 1);
  assert.deepEqual(live.round.myGuesses, [{
    entryId: 'character-1', feedback: {
      band: 'match', instrument: 'match', birthday: 'earlier', school: 'unknown', age: 'unknown', height: 'unknown',
    },
  }]);
  assert.equal(Object.hasOwn(live.round, 'answerId'), false);
  assert.equal(Object.hasOwn(live.round, 'opponentGuesses'), false);
  assert.equal(JSON.stringify(live).includes('character-2'), false);

  duel = guess(duel, 'bob', 'character-0');
  const ended = duelView(duel, { playerId: 'alice' });
  assert.equal(ended.round.answerId, 'character-0');
  assert.deepEqual(ended.round.opponentGuesses.map(entry => entry.entryId), ['character-2', 'character-0']);
  assert.equal(ended.round.winnerId, 'bob');
  assert.equal(ended.round.reason, 'correct');
});

test('detailed clues stay private during play and do not alias the duel state', () => {
  const entries = [
    { ...characters[0], instruments: ['guitar', 'vocals'], birthday: '06-15' },
    { ...characters[1], instruments: ['guitar', 'bass'], birthday: '06-18' },
  ];
  const duel = createDuel({ ...options, entries, mode: 'character', bestOf: 1, players });
  const guessed = guess(duel, 'alice', entries[1].id, { entries });
  const expected = {
    band: 'match', instrument: 'close', birthday: 'close',
    instrumentOverlap: ['guitar'], birthdayDay: 'earlier',
    school: 'unknown', age: 'unknown', height: 'unknown',
  };
  const ownFeedback = duelView(guessed, { playerId: 'alice' }).round.myGuesses[0].feedback;
  assert.deepEqual(ownFeedback, expected);
  assert.equal(Object.hasOwn(duelView(guessed, { playerId: 'bob' }).round, 'opponentGuesses'), false);
  ownFeedback.instrumentOverlap.push('drums');
  assert.deepEqual(duelView(guessed, { playerId: 'alice' }).round.myGuesses[0].feedback, expected);

  const finished = guess(guessed, 'bob', entries[0].id, { entries });
  assert.deepEqual(duelView(finished, { playerId: 'bob' }).round.opponentGuesses[0].feedback, expected);
});

test('first correct guess is atomic and the first player to clinch ends the series', () => {
  let duel = createCharacterDuel(3);
  const firstAnswer = duel.round.answerId;
  const firstWin = guess(duel, 'alice', firstAnswer);
  assert.equal(firstWin.status, 'between');
  assert.equal(firstWin.players[0].score, 1);
  assert.strictEqual(guess(firstWin, 'bob', firstAnswer), firstWin);

  const aliceReady = readyDuel(firstWin, { ...options, playerId: 'alice', now: now + 200 });
  assert.deepEqual(aliceReady.round.readyPlayerIds, ['alice']);
  assert.strictEqual(readyDuel(aliceReady, { ...options, playerId: 'alice' }), aliceReady);
  duel = readyDuel(aliceReady, { ...options, playerId: 'bob', now: now + 500 });
  assert.equal(duel.status, 'playing');
  assert.equal(duel.round.startedAt, now + 500);
  assert.equal(duel.round.number, 2);
  assert.notEqual(duel.round.answerId, firstAnswer);

  duel = guess(duel, 'alice', duel.round.answerId, { now: now + 700 });
  assert.equal(duel.status, 'finished');
  assert.equal(duel.winnerId, 'alice');
  assert.deepEqual(duel.players.map(player => player.score), [2, 0]);
  assert.equal(duel.history.length, 2);
});

test('timed out draws auto-advance from scheduled deadlines and reject stale guesses', () => {
  const duel = createCharacterDuel();
  const expiry = now + ROUND_MS;
  const reserve = guess(duel, 'alice', duel.round.answerId, { now: expiry });
  assert.equal(reserve.status, 'between');
  assert.equal(reserve.round.reason, 'timeout');
  assert.equal(reserve.round.nextRoundAt, expiry + BETWEEN_ROUNDS_MS);

  const resumed = guess(reserve, 'bob', 'character-1', { now: expiry + BETWEEN_ROUNDS_MS, roundNumber: 1 });
  assert.equal(resumed.status, 'playing');
  assert.equal(resumed.round.number, 2);
  assert.deepEqual(resumed.round.guesses.bob, []);
  assert.equal(resumed.round.deadlineAt, expiry + BETWEEN_ROUNDS_MS + ROUND_MS);

  const finished = advanceDuel(duel, { ...options, now: now + 3 * ROUND_MS + 2 * BETWEEN_ROUNDS_MS });
  assert.equal(finished.status, 'finished');
  assert.equal(finished.reason, 'draw');
  assert.deepEqual(finished.history.map(round => round.reason), ['timeout', 'timeout', 'timeout']);
});

test('invalid and duplicate guesses do not count and both exhausted players draw', () => {
  let duel = createCharacterDuel(1);
  assert.strictEqual(guess(duel, 'alice', 'unknown'), duel);
  assert.strictEqual(guess(duel, 'outsider', 'character-0'), duel);
  for (const candidate of characters.slice(1)) duel = guess(duel, 'alice', candidate.id);
  assert.equal(duel.status, 'playing');
  assert.strictEqual(guess(duel, 'alice', 'character-0'), duel);

  duel = guess(duel, 'bob', 'character-1');
  assert.strictEqual(guess(duel, 'bob', 'character-1'), duel);
  for (const candidate of characters.slice(2)) duel = guess(duel, 'bob', candidate.id);
  assert.equal(duel.status, 'finished');
  assert.equal(duel.reason, 'draw');
  assert.equal(duel.round.reason, 'exhausted');
  assert.equal(duel.round.winnerId, null);
});

test('forfeiting an active round or intermission awards the series to the opponent', () => {
  const initial = createCharacterDuel(7);
  const activeForfeit = forfeitDuel(initial, { ...options, playerId: 'alice' });
  assert.equal(activeForfeit.winnerId, 'bob');
  assert.equal(activeForfeit.reason, 'forfeit');
  assert.equal(activeForfeit.round.reason, 'forfeit');
  assert.equal(activeForfeit.status, 'finished');

  const between = guess(initial, 'alice', initial.round.answerId);
  const betweenForfeit = forfeitDuel(between, { ...options, playerId: 'alice' });
  assert.equal(betweenForfeit.winnerId, 'bob');
  assert.equal(betweenForfeit.reason, 'forfeit');
  assert.equal(betweenForfeit.round.nextRoundAt, null);
  assert.equal(betweenForfeit.history.length, 1);
  assert.deepEqual(betweenForfeit.players.map(player => player.score), [1, 0]);
});

test('new song rounds unlock the same clip in three stages for each player', () => {
  const entries = [
    { id: 'partial-song', tracks: { bass: './audio/catalog/bass.mp3' } },
    { id: 'complete-song', tracks: {
      drums: './audio/catalog/drums.mp3',
      bass: './audio/catalog/bass.mp3',
      guitar: './audio/catalog/guitar.mp3',
    } },
    { id: 'other-title' },
    { id: 'last-title' },
  ];
  let duel = createDuel({ ...options, mode: 'song', bestOf: 1, players, entries });
  assert.equal(duel.round.answerId, 'complete-song');
  const roundFor = playerId => duelView(duel, { playerId }).round;
  const tryGuess = (playerId, id) => guess(duel, playerId, id, { entries });
  assert.equal(roundFor('alice').guessLimit, 3);
  assert.equal(roundFor('alice').clipLength, 15);
  assert.deepEqual(roundFor('alice').tracks, ['drums']);
  assert.strictEqual(tryGuess('alice', 'unknown-title'), duel);

  duel = tryGuess('alice', 'partial-song');
  assert.deepEqual(roundFor('alice').tracks, ['drums', 'bass']);
  assert.deepEqual(roundFor('bob').tracks, ['drums']);
  assert.strictEqual(tryGuess('alice', 'partial-song'), duel);
  duel = tryGuess('alice', 'other-title');
  assert.equal(roundFor('alice').clipLength, 15);
  assert.deepEqual(roundFor('alice').tracks, ['drums', 'bass', 'guitar']);
  duel = tryGuess('alice', 'last-title');
  assert.strictEqual(tryGuess('alice', 'complete-song'), duel);
  duel = tryGuess('bob', 'complete-song');
  assert.equal(duel.winnerId, 'bob');
  assert.deepEqual(roundFor('bob').tracks, ['drums']);
});

test('legacy song rounds retain the single stem and progressive clip length', () => {
  const entries = [
    { id: 'title-without-audio' },
    { id: 'playable-title', tracks: { bass: './audio/catalog/bass.mp3' } },
  ];
  let duel = createDuel({ ...options, mode: 'song', bestOf: 1, players, entries, legacySong: true });
  assert.equal(duel.round.track, 'bass');
  assert.equal(duel.round.answerId, 'playable-title');
  assert.equal(duelView(duel, { playerId: 'alice' }).round.clipLength, 2);
  assert.equal(duelView(duel, { playerId: 'alice' }).round.guessLimit, 4);
  assert.deepEqual(duelView(duel, { playerId: 'alice' }).round.tracks, ['bass']);
  duel = guess(duel, 'alice', 'title-without-audio', { entries });
  assert.deepEqual(duelView(duel, { playerId: 'alice' }).round.myGuesses, [{
    entryId: 'title-without-audio', feedback: { correct: false, band: 'unknown', album: 'unknown', year: 'unknown' },
  }]);
  assert.equal(duelView(duel, { playerId: 'alice' }).round.clipLength, 4);
  assert.equal(duelView(duel, { playerId: 'bob' }).round.clipLength, 2);
  duel = guess(duel, 'bob', 'playable-title', { entries });
  assert.equal(duelView(duel, { playerId: 'alice' }).round.clipLength, 12);
  assert.throws(() => createDuel({ ...options, mode: 'song', bestOf: 1, players, entries: entries.slice(0, 1) }), RangeError);
});
