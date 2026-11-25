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
    entryId: 'character-1', feedback: { band: 'match', instrument: 'match', birthday: 'earlier' },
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

test('song answers require a playable stem but any official title may be guessed', () => {
  const entries = [
    { id: 'title-without-audio' },
    { id: 'playable-title', tracks: { bass: './audio/catalog/bass.mp3' } },
  ];
  let duel = createDuel({ ...options, mode: 'song', bestOf: 1, players, entries });
  assert.equal(duel.round.track, 'bass');
  assert.equal(duel.round.answerId, 'playable-title');
  assert.equal(duelView(duel, { playerId: 'alice' }).round.clipLength, 2);
  duel = guess(duel, 'alice', 'title-without-audio', { entries });
  assert.deepEqual(duelView(duel, { playerId: 'alice' }).round.myGuesses, [{
    entryId: 'title-without-audio', feedback: { correct: false },
  }]);
  assert.equal(duelView(duel, { playerId: 'alice' }).round.clipLength, 4);
  assert.equal(duelView(duel, { playerId: 'bob' }).round.clipLength, 2);
  duel = guess(duel, 'bob', 'playable-title', { entries });
  assert.equal(duelView(duel, { playerId: 'alice' }).round.clipLength, 12);
  assert.throws(() => createDuel({ ...options, mode: 'song', bestOf: 1, players, entries: entries.slice(0, 1) }), RangeError);
});
