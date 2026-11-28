import assert from 'node:assert/strict';
import test from 'node:test';
import {
  advanceDuel,
  BETWEEN_ROUNDS_MS,
  CHARACTER_GUESS_COOLDOWN_MS,
  createDuel,
  duelView,
  forfeitDuel,
  readyDuel,
  readyDuelAudio,
  ROUND_MS,
  submitDuelGuess,
} from '../server/duel.mjs';

const players = [{ id: 'alice', name: 'Alice' }, { id: 'bob', name: 'Bob' }];
const fourPlayers = [...players, { id: 'carol', name: 'Carol' }, { id: 'dan', name: 'Dan' }];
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

  duel = guess(duel, 'bob', 'character-0', { now: now + CHARACTER_GUESS_COOLDOWN_MS });
  const ended = duelView(duel, { playerId: 'alice' });
  assert.equal(ended.round.answerId, 'character-0');
  assert.deepEqual(ended.round.opponentGuesses.map(entry => entry.entryId), ['character-2', 'character-0']);
  assert.equal(ended.round.winnerId, 'bob');
  assert.equal(ended.round.reason, 'correct');
});

test('only a valid wrong character guess sets that player’s two-second cooldown', () => {
  const initial = createDuel({ ...options, mode: 'character', bestOf: 3, players: fourPlayers });
  assert.equal(duelView(initial, { playerId: 'alice' }).round.cooldownUntil, null);
  assert.strictEqual(guess(initial, 'alice', 'unknown'), initial);
  let duel = guess(initial, 'alice', 'character-1');
  const allowedAt = now + CHARACTER_GUESS_COOLDOWN_MS;
  assert.equal(duelView(duel, { playerId: 'alice' }).round.cooldownUntil, allowedAt);
  assert.equal(duelView(duel, { playerId: 'bob' }).round.cooldownUntil, null);
  assert.strictEqual(guess(duel, 'alice', duel.round.answerId, { now: allowedAt - 1 }), duel);
  duel = guess(duel, 'bob', 'character-2');
  assert.strictEqual(guess(duel, 'alice', 'character-1', { now: allowedAt }), duel);
  assert.strictEqual(guess(duel, 'alice', 'unknown', { now: allowedAt }), duel);
  const live = duelView(duel, { playerId: 'alice' }).round;
  assert.deepEqual(live.opponents, [
    { id: 'bob', guessCount: 1 }, { id: 'carol', guessCount: 0 }, { id: 'dan', guessCount: 0 },
  ]);
  assert.equal(JSON.stringify(live).includes('character-2'), false);
  duel = guess(duel, 'alice', duel.round.answerId, { now: allowedAt });
  assert.equal(duel.round.winnerId, 'alice');
  const ended = duelView(duel, { playerId: 'alice' });
  assert.equal(ended.round.cooldownUntil, null);
  assert.equal(ended.round.opponents[0].guesses[0].entryId, 'character-2');
  assert.deepEqual(ended.history[0].opponents.map(({ id, guesses }) => [id, guesses.length]), [
    ['bob', 1], ['carol', 0], ['dan', 0],
  ]);
  duel = advanceDuel(duel, { ...options, now: duel.round.nextRoundAt });
  assert.equal(duel.round.number, 2);
  assert.equal(duelView(duel, { playerId: 'alice' }).round.cooldownUntil, null);
  assert.equal(duelView(duel, { playerId: 'bob' }).round.cooldownUntil, null);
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
  for (const [index, candidate] of characters.slice(1).entries()) {
    duel = guess(duel, 'alice', candidate.id, { now: now + index * CHARACTER_GUESS_COOLDOWN_MS });
  }
  assert.equal(duel.status, 'playing');
  assert.strictEqual(guess(duel, 'alice', 'character-0'), duel);

  duel = guess(duel, 'bob', 'character-1');
  assert.strictEqual(guess(duel, 'bob', 'character-1'), duel);
  for (const [index, candidate] of characters.slice(2).entries()) {
    duel = guess(duel, 'bob', candidate.id, { now: now + (index + 1) * CHARACTER_GUESS_COOLDOWN_MS });
  }
  assert.equal(duel.status, 'finished');
  assert.equal(duel.reason, 'draw');
  assert.equal(duel.round.reason, 'exhausted');
  assert.equal(duel.round.winnerId, null);
});

test('four-player series clinch on a majority or settle the final unique lead or tie', () => {
  function playSeries(winners) {
    let duel = createDuel({ ...options, mode: 'character', bestOf: 5, players: fourPlayers });
    for (const winner of winners) {
      assert.equal(duel.status, 'playing');
      duel = guess(duel, winner, duel.round.answerId, { now: duel.round.startedAt });
      if (duel.status === 'between') {
        duel = advanceDuel(duel, { ...options, now: duel.round.nextRoundAt });
      }
    }
    return duel;
  }
  const majority = playSeries(['alice', 'alice', 'alice']);
  assert.equal(majority.status, 'finished');
  assert.equal(majority.history.length, 3);
  assert.equal(majority.winnerId, 'alice');
  const plurality = playSeries(['alice', 'bob', 'carol', 'dan', 'alice']);
  assert.equal(plurality.status, 'finished');
  assert.deepEqual(plurality.players.map(player => player.score), [2, 1, 1, 1]);
  assert.equal(plurality.winnerId, 'alice');
  const tie = playSeries(['alice', 'bob', 'carol', 'alice', 'bob']);
  assert.equal(tie.status, 'finished');
  assert.equal(tie.winnerId, null);
  assert.equal(tie.reason, 'draw');
});

test('exhaustion and readiness only count active players as others forfeit', () => {
  let duel = createDuel({ ...options, mode: 'character', bestOf: 3, players: fourPlayers });
  const drain = playerId => {
    for (const [index, candidate] of characters.slice(1).entries()) {
      duel = guess(duel, playerId, candidate.id, { now: now + index * CHARACTER_GUESS_COOLDOWN_MS });
    }
  };
  for (const { id } of fourPlayers.slice(0, 3)) drain(id);
  const exhaustedAt = now + 5 * CHARACTER_GUESS_COOLDOWN_MS;
  assert.equal(duel.status, 'playing');
  duel = forfeitDuel(duel, { ...options, now: exhaustedAt, playerId: 'dan' });
  assert.equal(duel.status, 'between');
  assert.equal(duel.round.reason, 'exhausted');
  assert.equal(duel.players[3].forfeited, true);
  assert.strictEqual(readyDuel(duel, { ...options, now: exhaustedAt, playerId: 'dan' }), duel);
  for (const playerId of ['alice', 'bob']) {
    duel = readyDuel(duel, { ...options, now: exhaustedAt, playerId });
  }
  assert.equal(duel.status, 'between');
  duel = forfeitDuel(duel, { ...options, now: exhaustedAt + 1, playerId: 'carol' });
  assert.equal(duel.status, 'playing');
  assert.equal(duel.round.number, 2);
  assert.deepEqual(duel.history[0].guesses.carol.length, 6);
  duel = forfeitDuel(duel, { ...options, now: exhaustedAt + 2, playerId: 'bob' });
  assert.equal(duel.status, 'finished');
  assert.equal(duel.winnerId, 'alice');
  assert.equal(duel.reason, 'forfeit');
  assert.deepEqual(duel.players.filter(player => player.forfeited).map(({ id }) => id), ['bob', 'carol', 'dan']);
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

const songEntries = [
  { id: 'partial-song', tracks: { bass: './audio/catalog/bass.mp3' } },
  { id: 'complete-song', tracks: {
    drums: './audio/catalog/drums.mp3', bass: './audio/catalog/bass.mp3', guitar: './audio/catalog/guitar.mp3',
  } },
  { id: 'other-title' },
];
const songOptions = { ...options, entries: songEntries };

function activateSong(duel, playerId, at) {
  return readyDuelAudio(duel, { ...songOptions, playerId, now: at, roundNumber: duel.round.number });
}

test('song stages give both players one answer after the shared clip ends', () => {
  const initial = createDuel({ ...songOptions, mode: 'song', bestOf: 1, players });
  assert.equal(initial.round.answerId, 'complete-song');
  assert.deepEqual(duelView(initial, { playerId: 'alice' }).round.tracks, []);
  assert.strictEqual(advanceDuel(initial, { ...songOptions, now: now + ROUND_MS }), initial);
  const waiting = activateSong(initial, 'alice', now + 100);
  assert.strictEqual(activateSong(waiting, 'alice', now + 200), waiting);
  assert.strictEqual(activateSong(waiting, 'outsider', now + 200), waiting);

  const first = activateSong(waiting, 'bob', now + 200);
  const firstRound = duelView(first, { playerId: 'alice' }).round;
  assert.equal(firstRound.guessLimit, 3);
  assert.equal(firstRound.clipLength, 15);
  assert.deepEqual(firstRound.tracks, ['drums']);
  assert.deepEqual(firstRound.songTiming, {
    stage: 1, playAt: now + 3200, answerAt: now + 18200, deadlineAt: now + 48200,
    readyPlayerIds: ['alice', 'bob'], answered: false,
  });
  const { answerAt } = firstRound.songTiming;
  const answer = (duel, playerId, entryId, at, songStage = 1) => guess(duel, playerId, entryId, {
    ...songOptions, now: at, songStage,
  });
  assert.strictEqual(answer(first, 'alice', 'complete-song', answerAt - 1), first);
  assert.strictEqual(answer(first, 'alice', 'unknown-title', answerAt), first);
  const missed = answer(first, 'alice', 'partial-song', answerAt);
  assert.strictEqual(answer(missed, 'alice', 'complete-song', answerAt), missed);
  const bothAnsweredAt = answerAt + 100;
  const second = answer(missed, 'bob', 'other-title', bothAnsweredAt);
  const secondRound = duelView(second, { playerId: 'alice' }).round;
  assert.deepEqual(secondRound.tracks, ['drums', 'bass']);
  assert.deepEqual(secondRound.songTiming, {
    stage: 2, playAt: bothAnsweredAt + 3000, answerAt: bothAnsweredAt + 18000, deadlineAt: bothAnsweredAt + 48000,
    readyPlayerIds: ['alice', 'bob'], answered: false,
  });
  assert.strictEqual(answer(second, 'alice', 'complete-song', secondRound.songTiming.answerAt), second);
  const won = answer(second, 'bob', 'complete-song', secondRound.songTiming.answerAt, 2);
  assert.equal(won.status, 'finished');
  assert.equal(won.winnerId, 'bob');
  assert.deepEqual(won.players.map(player => player.score), [0, 1]);
  assert.equal(won.history.length, 1);
  assert.strictEqual(answer(won, 'alice', 'complete-song', secondRound.songTiming.answerAt, 2), won);
});

test('a timed skip spends one answer and still allows the other player to win', () => {
  const initial = createDuel({ ...songOptions, mode: 'song', bestOf: 1, players });
  const duel = activateSong(activateSong(initial, 'alice', now), 'bob', now);
  const { answerAt } = duel.round.songTiming;
  const skip = (current, at, songStage) => guess(current, 'alice', null, { ...songOptions, now: at, songStage });
  assert.strictEqual(skip(duel, answerAt - 1, 1), duel);
  assert.strictEqual(skip(duel, answerAt), duel);
  assert.strictEqual(skip(duel, answerAt, 2), duel);

  const skipped = skip(duel, answerAt, 1);
  const view = duelView(skipped, { playerId: 'alice' }).round;
  assert.equal(view.songTiming.answered, true);
  assert.deepEqual(view.myGuesses, [{ entryId: null, feedback: { correct: false } }]);
  assert.equal(view.songTiming.deadlineAt, duel.round.deadlineAt);
  assert.strictEqual(skip(skipped, answerAt, 1), skipped);
  assert.strictEqual(guess(skipped, 'alice', 'complete-song', { ...songOptions, now: answerAt, songStage: 1 }), skipped);

  const won = guess(skipped, 'bob', 'complete-song', { ...songOptions, now: answerAt + 1, songStage: 1 });
  assert.equal(won.status, 'finished');
  assert.equal(won.winnerId, 'bob');
  assert.equal(won.round.reason, 'correct');
});

test('four-player songs synchronize on all active listeners and advance when the final undecided player leaves', () => {
  let duel = createDuel({ ...songOptions, mode: 'song', bestOf: 1, players: fourPlayers });
  for (const playerId of ['alice', 'bob', 'carol']) duel = activateSong(duel, playerId, now);
  assert.equal(duel.round.songTiming.playAt, null);
  const allReady = activateSong(duel, 'dan', now + 100);
  assert.equal(allReady.round.songTiming.playAt, now + 3100);
  duel = forfeitDuel(duel, { ...songOptions, playerId: 'dan', now: now + 100 });
  assert.equal(duel.round.songTiming.playAt, now + 3100);
  assert.deepEqual(duel.round.songTiming.readyPlayerIds, ['alice', 'bob', 'carol']);
  const answerAt = duel.round.songTiming.answerAt;
  const answer = (duel, playerId, entryId, at, songStage = 1) => guess(duel, playerId, entryId, {
    ...songOptions, now: at, songStage,
  });
  assert.strictEqual(answer(duel, 'dan', 'complete-song', answerAt), duel);
  duel = answer(duel, 'alice', null, answerAt);
  duel = answer(duel, 'bob', 'other-title', answerAt + 1);
  assert.equal(duel.round.songTiming.stage, 1);
  assert.equal(duelView(duel, { playerId: 'bob' }).round.cooldownUntil, null);
  duel = forfeitDuel(duel, { ...songOptions, playerId: 'carol', now: answerAt + 2 });
  assert.equal(duel.round.songTiming.stage, 2);
  assert.deepEqual(duel.round.songTiming.readyPlayerIds, ['alice', 'bob']);
  const won = answer(duel, 'bob', 'complete-song', duel.round.songTiming.answerAt, 2);
  assert.equal(won.status, 'finished');
  assert.equal(won.winnerId, 'bob');
  assert.equal(won.players[3].forfeited, true);
});

test('a late poll catches up to the scheduled next round and draws a fully unanswered series', () => {
  const initial = createDuel({ ...songOptions, mode: 'song', bestOf: 3, players });
  const duel = activateSong(activateSong(initial, 'alice', now), 'bob', now);
  const stageLength = 48_000;
  const roundLength = 3 * stageLength;
  const nextStartedAt = now + roundLength + BETWEEN_ROUNDS_MS;
  const secondRound = advanceDuel(duel, { ...songOptions, now: nextStartedAt + 7000 });
  const view = duelView(secondRound, { playerId: 'bob' });
  assert.equal(view.status, 'playing');
  assert.equal(view.round.number, 2);
  assert.equal(view.round.songTiming.stage, 1);
  assert.equal(view.round.songTiming.playAt, nextStartedAt + 3000);
  assert.deepEqual(view.round.songTiming.readyPlayerIds, ['alice', 'bob']);
  assert.equal(view.history[0].winnerId, null);

  const finished = advanceDuel(duel, { ...songOptions, now: now + 3 * roundLength + 2 * BETWEEN_ROUNDS_MS });
  assert.equal(finished.status, 'finished');
  assert.equal(finished.reason, 'draw');
  assert.equal(finished.winnerId, null);
  assert.deepEqual(finished.players.map(player => player.score), [0, 0]);
  assert.deepEqual(finished.history.map(round => [round.number, round.winnerId]), [[1, null], [2, null], [3, null]]);
});

test('song best-of rounds use every playable song before repeating', () => {
  const entries = [
    { id: 'first', band: 'roselia', tracks: { drums: 'first' } },
    { id: 'partial', band: 'mygo', tracks: { bass: 'partial' } },
    { id: 'second', band: 'roselia', tracks: { drums: 'second' } },
    { id: 'third', band: 'roselia', tracks: { drums: 'third' } },
  ];
  const random = () => 0;
  let duel = createDuel({ entries, now, random, mode: 'song', difficulty: 'veteran', bestOf: 5, players });
  for (const { id } of players) {
    duel = readyDuelAudio(duel, { playerId: id, entries, now, random });
  }
  const answers = [];
  for (let round = 0; round < 5; round++) {
    assert.equal(duel.status, 'playing');
    answers.push(duel.round.answerId);
    duel = advanceDuel(duel, { entries, now: duel.round.deadlineAt, random });
    if (duel.status === 'between') {
      duel = advanceDuel(duel, { entries, now: duel.round.nextRoundAt, random });
    }
  }
  assert.deepEqual(answers, ['first', 'second', 'third', 'first', 'second']);
  assert.equal(duel.status, 'finished');
  assert.equal(duelView(duel, { playerId: players[0].id }).difficulty, 'veteran');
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
