import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import test from 'node:test';
import { openLocalD1 } from '../scripts/dev-d1.mjs';
import { soloResponse } from '../server/solo.mjs';
import { voiceAge, voiceComparison } from '../dist/voice-quiz.mjs';

const origin = 'https://bangyiba.test';
const catalog = {
  character: [
    { id: 'first', band: 'mygo', instruments: ['guitar'], birthday: '01-01' },
    { id: 'second', band: 'mygo', instruments: ['bass'], birthday: '02-02' },
    { id: 'out-of-pool', band: 'roselia', instruments: ['drums'], birthday: '03-03' },
  ],
  song: [
    { id: 'drumless', band: 'ave-mujica', openingTrack: 'keys', albums: ['Record'], releaseYear: 2025 },
    { id: 'unplayable', band: 'ave-mujica', albums: ['Record'], releaseYear: 2024 },
  ],
  published: {
    drumless: { vocals: './audio/catalog/piece-voice.webm', keys: './audio/catalog/piece-keys.webm' },
    unplayable: { keys: './audio/catalog/partial-keys.webm' },
  },
};

async function fixture(t, testCatalog = catalog) {
  const db = await openLocalD1();
  t.after(() => db.close());
  const account = { id: randomUUID() };
  const other = { id: randomUUID() };
  for (const [index, user] of [account, other].entries()) {
    await db.prepare('INSERT INTO accounts (id, username, username_key, password_digest, created_at) VALUES (?, ?, ?, ?, ?)')
      .bind(user.id, `Fixture ${index}`, `fixture-${index}`, 'fixture', Date.now()).run();
  }
  const assets = {
    fetch(request) {
      return new Response(new URL(request.url).pathname, { headers: { 'Content-Type': 'audio/webm' } });
    },
  };
  const readBody = request => request.json();

  async function post(action, body, user = account) {
    const response = await soloResponse(new Request(`${origin}/api/solo/${action}`, {
      method: 'POST', body: JSON.stringify(body), headers: { 'Content-Type': 'application/json' },
    }), db, user, testCatalog, assets, readBody);
    assert.equal(response.headers.get('cache-control'), 'no-store');
    return { status: response.status, body: await response.json() };
  }
  async function audio(id, track, user = account) {
    const query = new URLSearchParams({ round: id, track });
    return soloResponse(new Request(`${origin}/api/solo/audio?${query}`), db, user, testCatalog, assets, readBody);
  }
  async function result(id) {
    return db.prepare('SELECT quiz_mode, outcome, guesses, correct FROM game_results WHERE account_id = ? AND match_id = ?')
      .bind(account.id, id).all().then(result => result.results);
  }
  return { account, db, post, audio, other, result };
}

function roundOf(response) {
  assert.equal(response.status, 200, JSON.stringify(response.body));
  return response.body.round;
}

test('voice ages change at midnight in Japan and unknown clues stay neutral', () => {
  const before = Date.parse('2025-03-25T14:59:59Z');
  const after = before + 1_000;
  assert.equal(voiceAge('2000-03-26', before), 24);
  assert.equal(voiceAge('2000-03-26', after), 25);
  const guess = { id: 'voice-a', band: 'mygo', birthday: '01-03', birthDate: '2001-01-03', origin: '東京都', height: 152.5 };
  const answer = { id: 'voice-b', band: 'roselia', birthday: '03-26', birthDate: '2000-03-26', origin: '東京都', height: 160 };
  assert.deepEqual(voiceComparison(guess, answer, after), {
    correct: false, band: 'miss', instrument: 'unknown', age: 'higher', height: 'higher', agency: 'unknown', birthday: 'later', origin: 'match',
  });
  assert.equal(voiceComparison({ ...guess, birthDate: undefined }, answer, after).age, 'unknown');
  assert.equal(voiceComparison(answer, guess, after).height, 'lower');
  assert.equal(voiceComparison(guess, { ...answer, height: guess.height }, after).height, 'match');
  assert.equal(voiceComparison(guess, { ...answer, height: undefined }, after).height, 'unknown');
  assert.equal(voiceComparison({ ...guess, height: undefined }, answer, after).height, 'unknown');
  assert.equal(voiceComparison({ ...guess, origin: undefined }, answer, after).origin, 'unknown');
  assert.equal(voiceComparison(guess, { ...answer, origin: undefined }, after).origin, 'unknown');
  assert.equal(voiceComparison({ ...guess, origin: '栃木県' }, answer, after).origin, 'close');
  assert.equal(voiceComparison({ ...guess, origin: '大阪府' }, answer, after).origin, 'miss');
  const singer = { ...guess, instruments: ['vocals'] };
  const singerGuitarist = { ...answer, instruments: ['guitar', 'vocals'] };
  assert.equal(voiceComparison(singer, answer, after).instrument, 'unknown');
  assert.equal(voiceComparison(singer, { ...answer, instruments: ['drums'] }, after).instrument, 'miss');
  const shared = voiceComparison(singer, singerGuitarist, after);
  assert.equal(shared.instrument, 'close');
  assert.deepEqual(shared.instrumentOverlap, ['vocals']);
  assert.equal(voiceComparison({ ...guess, instruments: ['vocals', 'guitar'] }, singerGuitarist, after).instrument, 'match');
});

test('solo voice rounds use their own pool and retain the result and guesses', async t => {
  const actors = Array.from({ length: 7 }, (_, index) => ({ id: `voice-${index}`, band: 'mygo', birthday: '03-26' }));
  const { db, post, result } = await fixture(t, { ...catalog, voice: actors });
  const settings = { mode: 'voice', pool: 'mygo' };
  const opened = roundOf(await post('start', settings));
  assert.equal(opened.answerId, null);
  const { answerId } = JSON.parse(await db.prepare('SELECT payload FROM solo_rounds WHERE round_id = ?')
    .bind(opened.id).first('payload'));
  assert.equal((await post('guess', { roundId: opened.id, guessId: 'first' })).status, 400);
  const misses = actors.filter(actor => actor.id !== answerId);
  for (const [index, actor] of misses.entries()) {
    const next = roundOf(await post('guess', { roundId: opened.id, guessId: actor.id, expectedGuesses: index }));
    assert.equal(next.feedback.at(-1).band, 'match');
    assert.equal(next.feedback.at(-1).age, 'unknown');
    assert.equal(next.answerId, index === 5 ? answerId : null);
    assert.equal(next.status, index === 5 ? 'lost' : 'playing');
  }
  assert.deepEqual(await result(opened.id), [{ quiz_mode: 'voice', outcome: 'loss', guesses: 6, correct: 0 }]);
  assert.deepEqual(roundOf(await post('start', settings)).guesses, misses.map(actor => actor.id));
});

test('only the owner of a settled song round can fetch its original highlight during playback', async t => {
  const src = '/audio/fever/piece-a12b3456.webm';
  const { db, post, audio, other, result } = await fixture(t, {
    ...catalog, fever: { drumless: { src, duration: 30 } },
  });
  const settings = { mode: 'song', pool: 'ave-mujica' };
  const initial = roundOf(await post('start', settings));
  assert.equal(initial.fever, undefined);
  assert.equal((await audio(initial.id, 'fever')).status, 404);

  const settled = roundOf(await post('guess', { roundId: initial.id, guessId: 'drumless' }));
  assert.equal(settled.status, 'won');
  assert.equal(settled.fever.duration, 30);
  assert.equal(settled.fever.endAt - settled.fever.startAt, 30_000);
  assert.ok(settled.fever.startAt <= settled.serverNow);
  assert.ok(settled.fever.endAt > settled.serverNow);
  assert.ok(!JSON.stringify(settled).includes(src));
  assert.deepEqual(roundOf(await post('start', settings)).fever, settled.fever);
  assert.equal((await audio(initial.id, 'fever', other)).status, 404);
  const highlight = await audio(initial.id, 'fever');
  assert.equal(highlight.status, 200);
  assert.equal(await highlight.text(), src);

  const payload = await db.prepare('SELECT payload FROM solo_rounds WHERE round_id = ?').bind(initial.id).first('payload');
  const state = JSON.parse(payload);
  state.fever.endAt = Date.now() - 1;
  await db.prepare('UPDATE solo_rounds SET payload = ? WHERE round_id = ?')
    .bind(JSON.stringify(state), initial.id).run();
  assert.equal((await audio(initial.id, 'fever')).status, 404);
  assert.equal(roundOf(await post('start', settings)).fever, undefined);
  const next = roundOf(await post('start', { ...settings, newRound: true, previousRoundId: initial.id }));
  assert.notEqual(next.id, initial.id);
  assert.equal(next.fever, undefined);
  assert.equal((await result(initial.id)).length, 1);
});

test('signed-in character rounds hide the target, settle once, and advance idempotently', async t => {
  const { db, post, other, result } = await fixture(t);
  const settings = { mode: 'character', pool: 'mygo' };
  assert.deepEqual(await post('start', settings, null), { status: 401, body: { error: 'unauthorized' } });
  assert.deepEqual(await post('start', { mode: 'daily' }), { status: 400, body: { error: 'invalid_settings' } });
  const [first, resumed] = (await Promise.all([post('start', settings), post('start', settings)])).map(roundOf);
  assert.deepEqual(first, resumed);
  assert.deepEqual(first, {
    id: first.id, ...settings, status: 'playing', guesses: [], feedback: [], songTracks: [], answerId: null,
  });
  assert.deepEqual(await post('guess', { roundId: first.id, guessId: 'first' }, other), {
    status: 404, body: { error: 'round_not_found' },
  });
  assert.deepEqual(await post('guess', { roundId: first.id, guessId: 'out-of-pool' }), {
    status: 400, body: { error: 'invalid_guess' },
  });
  const payload = await db.prepare('SELECT payload FROM solo_rounds WHERE round_id = ?').bind(first.id).first('payload');
  const { answerId } = JSON.parse(payload);
  const wrong = answerId === 'first' ? 'second' : 'first';
  const miss = roundOf(await post('guess', { roundId: first.id, guessId: wrong }));
  assert.equal(miss.answerId, null);
  assert.deepEqual(miss.guesses, [wrong]);
  assert.equal(miss.feedback[0].band, 'match');
  assert.equal(miss.feedback[0].instrument, 'miss');
  assert.deepEqual(roundOf(await post('guess', { roundId: first.id, guessId: wrong })), miss);

  const won = { roundId: first.id, guessId: answerId, expectedGuesses: 1 };
  const submissions = (await Promise.all([post('guess', won), post('guess', won)])).map(roundOf);
  assert.deepEqual(submissions[0], submissions[1]);
  assert.equal(submissions[0].status, 'won');
  assert.equal(submissions[0].answerId, answerId);
  assert.deepEqual(await result(first.id), [{ quiz_mode: 'character', outcome: 'win', guesses: 2, correct: 1 }]);
  assert.deepEqual(roundOf(await post('start', settings)), submissions[0]);
  assert.deepEqual(roundOf(await post('reveal', { roundId: first.id })), submissions[0]);

  const next = { ...settings, newRound: true, previousRoundId: first.id };
  const nextRounds = (await Promise.all([post('start', next), post('start', next)])).map(roundOf);
  assert.deepEqual(nextRounds[0], nextRounds[1]);
  assert.notEqual(nextRounds[0].id, first.id);
  assert.equal(nextRounds[0].answerId, null);
  const revealed = roundOf(await post('reveal', { roundId: nextRounds[0].id }));
  assert.equal(revealed.answerId, wrong);
  assert.equal(revealed.status, 'revealed');
  assert.deepEqual(await result(revealed.id), [{ quiz_mode: 'character', outcome: 'loss', guesses: 0, correct: 0 }]);
});

test('signed-in song rounds gate the ordered stems and skip without counting a guess in stats', async t => {
  const { post, audio, other, result } = await fixture(t);
  assert.deepEqual(await post('start', { mode: 'song', pool: 'mygo' }), { status: 409, body: { error: 'no_song_tracks' } });
  const initial = roundOf(await post('start', { mode: 'song', pool: 'ave-mujica' }));
  assert.equal(initial.answerId, null);
  assert.deepEqual(initial.songTracks, ['keys', 'vocals']);
  const keys = await audio(initial.id, 'keys');
  assert.equal(keys.status, 200);
  assert.equal(keys.headers.get('cache-control'), 'no-store');
  assert.equal(await keys.text(), '/audio/catalog/piece-keys.webm');
  assert.equal((await audio(initial.id, 'vocals')).status, 404);
  assert.equal((await audio(initial.id, 'keys', other)).status, 404);

  const skip = { roundId: initial.id, guessId: null, expectedGuesses: 0 };
  const skips = (await Promise.all([post('guess', skip), post('guess', skip)])).map(roundOf);
  assert.deepEqual(skips[0], skips[1]);
  assert.deepEqual(skips[0].guesses, [null]);
  assert.deepEqual(skips[0].feedback, [null]);
  assert.equal(skips[0].answerId, null);
  assert.deepEqual(roundOf(await post('guess', skip)), skips[0]);
  assert.equal((await audio(initial.id, 'vocals')).status, 200);
  assert.deepEqual(await result(initial.id), []);

  const lost = roundOf(await post('guess', { roundId: initial.id, guessId: 'unplayable', expectedGuesses: 1 }));
  assert.equal(lost.status, 'lost');
  assert.equal(lost.answerId, 'drumless');
  assert.deepEqual(lost.feedback, [null, { correct: false, band: 'match', album: 'match', year: 'later' }]);
  assert.deepEqual(await result(initial.id), [{ quiz_mode: 'song', outcome: 'loss', guesses: 1, correct: 0 }]);
});

test('signed-in song difficulties draw playable songs and resume separately in the same pool', async t => {
  t.mock.method(crypto, 'getRandomValues', values => values.fill(2 ** 31));
  const { account, db, post } = await fixture(t, {
    ...catalog,
    song: [
      { id: 'fire-bird', band: 'roselia' },
      { id: 'no-opening-clip', band: 'roselia' },
      { id: 'fixture-plain', band: 'roselia' },
    ],
    published: {
      'fire-bird': { drums: './audio/catalog/fire-drums.webm' },
      'no-opening-clip': { bass: './audio/catalog/partial-bass.webm' },
      'fixture-plain': { drums: './audio/catalog/plain-drums.webm' },
    },
  });
  const settings = { mode: 'song', pool: 'roselia' };
  for (const difficulty of [null, '', 'expert', 1, ['normal']]) {
    assert.deepEqual(await post('start', { ...settings, difficulty }), {
      status: 400, body: { error: 'invalid_settings' },
    });
  }

  const savedId = randomUUID();
  const oldPayload = { answerId: 'fire-bird', status: 'playing', guesses: [], feedback: [], songTracks: ['drums'] };
  await db.prepare('INSERT INTO solo_rounds (account_id, quiz_mode, pool, round_id, payload) VALUES (?, ?, ?, ?, ?)')
    .bind(account.id, 'song', 'all', savedId, JSON.stringify(oldPayload)).run();
  const saved = roundOf(await post('start', { ...settings, pool: 'all', difficulty: 'veteran' }));
  assert.equal(saved.id, savedId);
  assert.equal(saved.difficulty, 'veteran');

  // Legacy requests still read the original pool slot and draw uniformly.
  const legacy = roundOf(await post('start', settings));
  const normalSettings = { ...settings, difficulty: 'normal' };
  const [normal, duplicate] = (await Promise.all([
    post('start', normalSettings), post('start', normalSettings),
  ])).map(roundOf);
  assert.deepEqual(normal, duplicate);
  assert.equal(normal.difficulty, 'normal');
  assert.equal(normal.pool, settings.pool);
  assert.equal(normal.answerId, null);
  assert.equal(legacy.difficulty, 'veteran');
  assert.notEqual(normal.id, legacy.id);
  assert.deepEqual(roundOf(await post('start', { ...settings, difficulty: 'veteran' })), legacy);
  assert.equal(roundOf(await post('reveal', { roundId: normal.id })).answerId, 'fire-bird');
  assert.equal(roundOf(await post('reveal', { roundId: legacy.id })).answerId, 'fixture-plain');
  const next = roundOf(await post('start', { ...normalSettings, newRound: true, previousRoundId: normal.id }));
  assert.equal(next.difficulty, 'normal');
  assert.equal(roundOf(await post('reveal', { roundId: next.id })).answerId, 'fixture-plain');
  assert.equal(roundOf(await post('start', settings)).id, legacy.id);
});

test('guest solo song rounds exclude the last five draws separately by pool and difficulty', async t => {
  t.mock.method(crypto, 'getRandomValues', values => values.fill(0));
  const songIds = Array.from({ length: 7 }, (_, index) => 'mygo-' + (index + 1));
  const { post } = await fixture(t, {
    ...catalog,
    song: songIds.map(id => ({ id, band: 'mygo' })),
    published: Object.fromEntries(songIds.map(id => [id, { drums: './audio/catalog/' + id + '-drums.webm' }])),
  });
  const guest = { id: randomUUID(), guest: true };
  const start = settings => post('start', { ...settings, mode: 'song' }, guest).then(roundOf);
  const reveal = round => post('reveal', { roundId: round.id }, guest).then(roundOf);

  for (const difficulty of ['veteran', 'normal']) {
    const settings = { pool: 'mygo', difficulty };
    const first = await start(settings);
    assert.equal(first.answerId, null);
    let settled = await reveal(first);
    assert.equal(settled.answerId, songIds[0]);
    const answers = [settled.answerId];

    for (let index = 1; index <= 7; index += 1) {
      const advance = { ...settings, newRound: true, previousRoundId: settled.id };
      const [next, duplicate] = await Promise.all([start(advance), start(advance)]);
      assert.deepEqual(next, duplicate);
      assert.notEqual(next.id, settled.id);
      assert.equal(next.answerId, null);
      assert.deepEqual(await start(settings), next);
      settled = await reveal(next);
      assert.ok(!answers.slice(-5).includes(settled.answerId), difficulty + ' draw ' + (index + 1));
      answers.push(settled.answerId);
    }

    // With a fixed draw, the first song becomes eligible again as soon as five others pass.
    assert.equal(answers[6], answers[0]);
  }

  const otherPool = await start({ pool: 'all', difficulty: 'veteran' });
  assert.equal((await reveal(otherPool)).answerId, songIds[0]);
});

test('a small solo song pool rotates by the longest gap when five new songs are unavailable', async t => {
  t.mock.method(crypto, 'getRandomValues', values => values.fill(0));
  const songs = Array.from({ length: 5 }, (_, index) => ({ id: 'short-pool-' + index, band: 'mygo' }));
  const single = { id: 'one-song', band: 'roselia' };
  const { post } = await fixture(t, {
    ...catalog,
    song: [...songs, single],
    published: Object.fromEntries([...songs, single].map(({ id }) => [id, { drums: './audio/catalog/' + id + '-drums.webm' }])),
  });
  const settings = { mode: 'song', pool: 'mygo', difficulty: 'normal' };
  const reveal = round => post('reveal', { roundId: round.id }).then(roundOf);
  const next = (round, pool = settings.pool) => post('start', {
    ...settings, pool, newRound: true, previousRoundId: round.id,
  }).then(roundOf);

  let current = await post('start', settings).then(roundOf);
  for (let index = 0; index < 10; index += 1) {
    current = await reveal(current);
    assert.equal(current.answerId, songs[index % songs.length].id);
    if (index < 9) current = await next(current);
  }
  const one = await post('start', { ...settings, pool: 'roselia' }).then(roundOf);
  assert.equal((await reveal(one)).answerId, single.id);
  assert.equal((await reveal(await next(one, 'roselia'))).answerId, single.id);
});
