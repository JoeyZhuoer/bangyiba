import assert from 'node:assert/strict';
import { createHash, randomUUID } from 'node:crypto';
import { realpath } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import test from 'node:test';
import { openLocalD1 } from '../scripts/dev-d1.mjs';
import { localAssetBinding } from '../scripts/dev-server.mjs';
import online from '../server/index.mjs';
import { OnlineStore } from '../server/rooms.mjs';

const origin = 'https://bangyiba.test';
const characterSettings = { mode: 'character', bestOf: 1 };
const assetDirectory = await realpath(fileURLToPath(new URL('../dist/', import.meta.url)));

async function fixture(t, { characters, songs, published = {} } = {}) {
  const database = await openLocalD1(':memory:');
  t.after(() => database.close());
  const assets = localAssetBinding(assetDirectory);
  const audioPaths = new Set(
    Object.values(published).flatMap(tracks => Object.values(tracks).map(path => new URL(path, origin).pathname)),
  );
  const env = {
    DB: database,
    ASSETS: {
      fetch(request) {
        const pathname = new URL(request.url).pathname;
        if (pathname === '/data/characters.json' && characters) return Response.json(characters);
        if (pathname === '/data/published-tracks.json') return Response.json(published);
        if (pathname === '/data/songs.json' && songs) return Response.json({ catalog: songs });
        if (audioPaths.has(pathname)) return new Response('fixture audio', { headers: { 'Content-Type': 'audio/mpeg' } });
        return assets.fetch(request);
      },
    },
  };

  async function action(name, token, body = {}) {
    const headers = new Headers({ 'Content-Type': 'application/json' });
    if (token) headers.set('Authorization', `Bearer ${token}`);
    const response = await online.fetch(new Request(`${origin}/api/online/${name}`, {
      method: 'POST', headers, body: JSON.stringify(body),
    }), env);
    return { status: response.status, body: await response.json() };
  }

  async function count(table) {
    return database.prepare(`SELECT COUNT(*) AS total FROM ${table}`).first('total');
  }

  async function audio(token, code, track, round = 1) {
    const query = new URLSearchParams({ code, round });
    if (track) query.set('track', track);
    const response = await online.fetch(new Request(`${origin}/api/online/audio?${query}`, {
      headers: { Authorization: `Bearer ${token}` },
    }), env);
    return {
      status: response.status,
      body: response.ok ? await response.text() : await response.json(),
    };
  }

  return { action, audio, count, database, env };
}

function assertError(result, status, error) {
  assert.equal(result.status, status);
  assert.deepEqual(result.body, { error });
}

function roomOf(response) {
  assert.equal(response.status, 200, JSON.stringify(response.body));
  assert.ok(response.body.room, JSON.stringify(response.body));
  return response.body.room;
}

test('simultaneous queue requests assign four browsers to two unique two-player matches', async t => {
  const { action, count } = await fixture(t);
  const clients = Array.from({ length: 4 }, () => randomUUID());
  const initial = await Promise.all([...clients, ...clients].map(token => action('queue', token, characterSettings)));
  for (const response of initial) assert.equal(response.status, 200, JSON.stringify(response.body));

  const rooms = (await Promise.all(clients.map(token => action('queue', token, characterSettings)))).map(roomOf);
  const codes = new Set(rooms.map(room => room.code));
  const playerIds = new Set(rooms.map(room => room.selfId));
  assert.equal(codes.size, 2);
  assert.equal(playerIds.size, 4);
  for (const room of rooms) {
    assert.equal(room.status, 'playing');
    assert.equal(room.players.length, 2);
    assert.equal(room.players.some(player => player.id === room.selfId), true);
    const other = rooms.find(candidate => candidate.code === room.code && candidate.selfId !== room.selfId);
    assert.deepEqual(room.players, other.players);
  }
  for (const response of initial) {
    if (!response.body.room) continue;
    const assigned = rooms.find(room => room.selfId === response.body.room.selfId);
    assert.equal(response.body.room.code, assigned.code);
  }
  assert.equal(await count('online_members'), 4);
  assert.equal(await count('online_rooms'), 2);
  assert.equal(await count('online_queue'), 0);
});

test('cancel and pair agree with the transaction order under overlapping requests', async t => {
  const { action, count, database, env } = await fixture(t);
  const alice = randomUUID();
  const bob = randomUUID();
  const carol = randomUUID();
  assert.deepEqual(await action('queue', alice, characterSettings), { status: 200, body: { queued: true } });

  const pairing = Promise.withResolvers();
  const allowCommit = Promise.withResolvers();
  env.DB = {
    ...database,
    async batch(statements) {
      pairing.resolve();
      await allowCommit.promise;
      return database.batch(statements);
    },
  };
  const candidate = action('queue', bob, characterSettings);
  try {
    await Promise.race([pairing.promise, candidate.then(() => assert.fail('Pairing did not reach its transaction'))]);
    const cancellation = await action('cancel', alice);
    assert.deepEqual(cancellation, { status: 200, body: { queued: false } });
  } finally {
    allowCommit.resolve();
  }
  assert.deepEqual(await candidate, { status: 200, body: { queued: true } });
  assert.equal(await count('online_rooms'), 0);
  assert.equal(await count('online_members'), 0);

  env.DB = database;
  const paired = roomOf(await action('queue', carol, characterSettings));
  const bobAlreadyPaired = roomOf(await action('cancel', bob));
  assert.equal(bobAlreadyPaired.code, paired.code);
  assert.equal(await count('online_members'), 2);
  assert.equal(await count('online_queue'), 0);
});

test('create is idempotent and room joining enforces codes, capacity and membership', async t => {
  const { action, count } = await fixture(t);
  const host = randomUUID();
  const guests = [randomUUID(), randomUUID()];
  const sameHost = await Promise.all(
    Array.from({ length: 5 }, () => action('create', host, characterSettings)),
  );
  const createdRooms = sameHost.map(roomOf);
  const { code, selfId } = createdRooms[0];
  assert.equal(new Set(createdRooms.map(room => room.code)).size, 1);
  assert.equal(await count('online_rooms'), 1);
  assert.equal(await count('online_members'), 1);
  assertError(await action('start', host, { code }), 409, 'waiting_for_player');

  const joined = await Promise.all(guests.map(token => action('join', token, { code: ` ${code.toLowerCase()} ` })));
  const acceptedIndex = joined.findIndex(response => response.status === 200);
  assert.notEqual(acceptedIndex, -1);
  const admitted = roomOf(joined[acceptedIndex]);
  const blocked = guests[1 - acceptedIndex];
  assert.equal(admitted.code, code);
  assert.equal(admitted.hostId, selfId);
  assert.equal(admitted.players.length, 2);
  assert.equal(await count('online_members'), 2);
  assertError(joined[1 - acceptedIndex], 409, 'room_full');
  assertError(await action('room', blocked, { code }), 403, 'not_in_room');
  assertError(await action('guess', blocked, { code, guessId: 'x', roundNumber: 1 }), 403, 'not_in_room');
  assertError(await action('room', null, { code }), 401, 'unauthorized');
  assertError(await action('start', guests[acceptedIndex], { code }), 403, 'not_host');
  assert.equal(roomOf(await action('start', host, { code })).status, 'playing');
});

test('resumed requests get private round state and a finished player can create another room', async t => {
  const { action, count, database, env } = await fixture(t);
  const host = randomUUID();
  const guest = randomUUID();
  const { code } = roomOf(await action('create', host, characterSettings));
  const joined = roomOf(await action('join', guest, { code }));
  const started = roomOf(await action('start', host, { code }));
  const { answerId } = JSON.parse(await database.prepare('SELECT payload FROM online_rooms WHERE code = ?')
    .bind(code).first('payload')).duel.round;
  assert.equal(started.round.status, 'playing');
  assert.equal(Object.hasOwn(started.round, 'answerId'), false);
  assert.equal(JSON.stringify(started).includes(JSON.stringify(answerId)), false);
  assert.equal(Object.hasOwn(started.round, 'opponentGuesses'), false);

  const path = new URL('/data/characters.json', origin);
  const characters = await (await env.ASSETS.fetch(new Request(path))).json();
  const incorrect = characters.find(character => character.id !== answerId);
  const guess = roomOf(await action('guess', host, { code, guessId: incorrect.id, roundNumber: 1 }));
  assert.deepEqual(guess.round.myGuesses.map(item => item.entryId), [incorrect.id]);
  const resumedHost = roomOf(await action('room', host, { code: code.toLowerCase() }));
  const resumedGuest = roomOf(await action('room', guest, { code }));
  assert.equal(resumedHost.selfId, started.selfId);
  assert.equal(resumedGuest.selfId, joined.selfId);
  assert.equal(resumedHost.round.deadlineAt, started.round.deadlineAt);
  assert.equal(resumedGuest.round.opponentGuessCount, 1);
  assert.deepEqual(resumedGuest.round.myGuesses, []);
  assert.equal(JSON.stringify(resumedGuest).includes(JSON.stringify(incorrect.id)), false);
  assert.equal(Object.hasOwn(resumedGuest.round, 'answerId'), false);

  const won = roomOf(await action('guess', guest, { code, guessId: answerId, roundNumber: 1 }));
  assert.equal(won.status, 'finished');
  assert.equal(won.winnerId, joined.selfId);
  assert.equal(won.round.answerId, answerId);
  assert.deepEqual(won.round.opponentGuesses.map(item => item.entryId), [incorrect.id]);
  assert.equal(await count('online_members'), 0);

  const next = roomOf(await action('create', guest, characterSettings));
  assert.notEqual(next.code, code);
  assert.equal(next.status, 'waiting');
  assert.equal(roomOf(await action('room', host, { code })).status, 'finished');
  assert.equal(await count('online_members'), 1);
});

test('a deployment without published audio disables both song room creation and matching', async t => {
  const { action, count } = await fixture(t);
  const songSettings = { mode: 'song', bestOf: 3 };
  assertError(await action('create', randomUUID(), songSettings), 409, 'no_song_tracks');
  assertError(await action('queue', randomUUID(), { ...songSettings, track: 'bass' }), 409, 'no_song_tracks');
  assert.equal(await count('online_members'), 0);
  assert.equal(await count('online_rooms'), 0);
  assert.equal(await count('online_queue'), 0);
});

const characterRoster = [
  { id: 'fixture-roselia', band: 'roselia', instruments: ['bass'], birthday: '01-17' },
  { id: 'fixture-mygo', band: 'mygo', instruments: ['guitar'], birthday: '01-27', school: 'School A', age: 16, height: 160 },
  { id: 'fixture-ave', band: 'ave-mujica', instruments: ['drums'], birthday: '02-12', school: 'School B', age: 17, height: 168 },
];

test('a character room uses its combined roster for the answer and valid guesses', async t => {
  const { action, database } = await fixture(t, { characters: characterRoster });
  const host = randomUUID();
  const guest = randomUUID();
  const { code, pool } = roomOf(await action('create', host, { ...characterSettings, pool: 'ave-mujica+mygo' }));
  assert.equal(pool, 'mygo+ave-mujica');
  assert.equal(roomOf(await action('join', guest, { code })).pool, pool);
  assert.equal(roomOf(await action('start', host, { code })).pool, pool);
  const { answerId } = JSON.parse(await database.prepare('SELECT payload FROM online_rooms WHERE code = ?')
    .bind(code).first('payload')).duel.round;
  assert.ok(['fixture-mygo', 'fixture-ave'].includes(answerId));
  const incorrectId = answerId === 'fixture-mygo' ? 'fixture-ave' : 'fixture-mygo';
  const makeGuess = (token, guessId) => action('guess', token, { code, roundNumber: 1, guessId });
  assertError(await makeGuess(host, 'fixture-roselia'), 400, 'invalid_guess');
  assert.deepEqual(roomOf(await action('room', host, { code })).round.myGuesses, []);
  const activeRound = roomOf(await makeGuess(host, incorrectId)).round;
  const direction = answerId === 'fixture-ave' ? 'higher' : 'lower';
  assert.equal(activeRound.answerId, undefined);
  assert.deepEqual(activeRound.myGuesses, [{
    entryId: incorrectId,
    feedback: {
      band: 'miss', instrument: 'miss', birthday: direction === 'higher' ? 'later' : 'earlier',
      school: 'miss', age: direction, height: direction,
    },
  }]);
  assert.equal(roomOf(await makeGuess(guest, answerId)).round.answerId, answerId);
});

test('character matchmaking keeps chosen pools separate even when their rosters overlap', async t => {
  const { action, count } = await fixture(t, { characters: characterRoster });
  const mygo = randomUUID();
  const ourNotes = randomUUID();
  const queued = { status: 200, body: { queued: true } };
  assertError(await action('create', mygo, { ...characterSettings, pool: 'missing' }), 400, 'invalid_settings');
  assertError(await action('queue', mygo, { ...characterSettings, pool: 'millsage' }), 409, 'no_characters');
  assertError(await action('create', mygo, { ...characterSettings, pool: 'millsage' }), 409, 'no_characters');
  assert.deepEqual(await action('queue', mygo, { ...characterSettings, pool: 'mygo' }), queued);
  assert.deepEqual(await action('queue', ourNotes, { ...characterSettings, pool: 'our-notes' }), queued);
  assert.equal(await count('online_rooms'), 0);

  const mygoMatch = roomOf(await action('queue', randomUUID(), { ...characterSettings, pool: 'mygo' }));
  const ourNotesMatch = roomOf(await action('queue', randomUUID(), { ...characterSettings, pool: 'our-notes' }));
  assert.equal(mygoMatch.pool, 'mygo');
  assert.equal(ourNotesMatch.pool, 'our-notes');
  assert.notEqual(mygoMatch.code, ourNotesMatch.code);
  assert.equal(roomOf(await action('queue', mygo, { ...characterSettings, pool: 'mygo' })).code, mygoMatch.code);
  assert.equal(roomOf(await action('queue', ourNotes, { ...characterSettings, pool: 'our-notes' })).code, ourNotesMatch.code);
});

test('character matchmaking canonicalizes order and exact presets while keeping different selections separate', async t => {
  const { action, count } = await fixture(t, { characters: characterRoster });
  const combined = randomUUID();
  const ourNotes = randomUUID();
  const queue = (token, pool) => action('queue', token, { ...characterSettings, pool });
  const queued = { status: 200, body: { queued: true } };
  for (const pool of ['', '+mygo', 'mygo+', 'mygo++roselia', 'mygo+mygo', 'mygo+unknown', 'all+mygo', ['mygo']]) {
    assertError(await queue(randomUUID(), pool), 400, 'invalid_settings');
  }
  assertError(await queue(randomUUID(), 'millsage+yumemita'), 409, 'no_characters');
  assertError(await action('create', randomUUID(), { ...characterSettings, pool: 'millsage+yumemita' }), 409, 'no_characters');
  assert.equal(await count('online_queue'), 0);

  assert.deepEqual(await queue(combined, 'mygo+roselia'), queued);
  assert.deepEqual(await queue(ourNotes, 'our-notes'), queued);
  assert.equal(await count('online_rooms'), 0);

  const combinedMatch = roomOf(await queue(randomUUID(), 'roselia+mygo'));
  const presetMatch = roomOf(await queue(randomUUID(), 'ikka-dumb-rock+ave-mujica+mygo+millsage+yumemita'));
  assert.equal(combinedMatch.pool, 'roselia+mygo');
  assert.equal(presetMatch.pool, 'our-notes');
  assert.notEqual(combinedMatch.code, presetMatch.code);
  assert.equal(roomOf(await queue(combined, 'roselia+mygo')).code, combinedMatch.code);
  assert.equal(roomOf(await queue(ourNotes, 'our-notes')).code, presetMatch.code);
});

test('saved character rooms and older queue records retain the full roster by default', async t => {
  const { action, database } = await fixture(t, { characters: characterRoster });
  const store = new OnlineStore(database);
  const host = randomUUID();
  const guest = randomUUID();
  const oldQueued = randomUUID();
  const hostId = createHash('sha256').update(host).digest('hex');
  const oldQueuedId = createHash('sha256').update(oldQueued).digest('hex');
  const code = 'ABCDE3';
  await store.create({
    code, hostId, ...characterSettings, track: 'random',
    duel: null, players: [{ id: hostId, name: '玩家 1' }],
  }, hostId, Date.now());
  assert.equal(roomOf(await action('join', guest, { code })).pool, 'all');
  assert.equal(roomOf(await action('start', host, { code })).pool, 'all');
  const guessed = roomOf(await action('guess', host, { code, roundNumber: 1, guessId: 'fixture-roselia' }));
  assert.deepEqual(guessed.round.myGuesses.map(guess => guess.entryId), ['fixture-roselia']);

  await store.enqueue(oldQueuedId, 'character/1/random', Date.now());
  const matched = roomOf(await action('queue', randomUUID(), characterSettings));
  assert.equal(matched.pool, 'all');
  assert.ok(matched.players.some(player => player.id === oldQueuedId));
});

test('a saved character room exposes a stable pool ID when joined and read', async t => {
  const { action, database } = await fixture(t, { characters: characterRoster });
  const host = randomUUID();
  const guest = randomUUID();
  const hostId = createHash('sha256').update(host).digest('hex');
  const code = 'ABCDE3';
  await new OnlineStore(database).create({
    code, hostId, ...characterSettings, pool: 'mygo+roselia', track: 'random',
    duel: null, players: [{ id: hostId, name: '玩家 1' }],
  }, hostId, Date.now());

  assert.equal(roomOf(await action('join', guest, { code })).pool, 'roselia+mygo');
  assert.equal(roomOf(await action('room', host, { code })).pool, 'roselia+mygo');
  assert.equal(roomOf(await action('start', host, { code })).pool, 'roselia+mygo');
  assertError(await action('guess', host, { code, roundNumber: 1, guessId: 'fixture-ave' }), 400, 'invalid_guess');
});

const songs = [
  { id: 'mygo-partial', band: 'mygo', albums: ['Fixture album'], releaseYear: 2023 },
  { id: 'mygo-complete', band: 'mygo', albums: ['Fixture album'], releaseYear: 2024 },
  { id: 'mygo-other', band: 'mygo' },
  { id: 'mygo-another', band: 'mygo' },
  { id: 'mygo-last', band: 'mygo' },
  { id: 'roselia-complete', band: 'roselia' },
];

function stems(song, tracks = ['drums', 'bass', 'guitar']) {
  return Object.fromEntries(tracks.map(track => [track, `./audio/catalog/${song}-${track}.mp3`]));
}

const published = {
  'mygo-partial': stems('mygo-partial', ['bass']),
  'mygo-complete': stems('mygo-complete', ['drums', 'bass', 'keys', 'guitar', 'vocals']),
  'roselia-complete': stems('roselia-complete'),
};

test('audio access follows only the requesting player’s valid in-pool guesses', async t => {
  const { action, audio } = await fixture(t, { songs, published });
  const host = randomUUID();
  const guest = randomUUID();
  const outsider = randomUUID();
  const code = roomOf(await action('create', host, { mode: 'song', bestOf: 1, pool: 'mygo', track: 'bass' })).code;
  await action('join', guest, { code });
  const started = roomOf(await action('start', host, { code }));
  assert.equal(started.pool, 'mygo');
  assert.equal(started.track, null);
  assert.equal(started.round.clipLength, 15);
  assert.equal(started.round.guessLimit, 5);
  assert.deepEqual(started.round.tracks, ['drums']);
  assert.equal(Object.hasOwn(started.round, 'answerId'), false);
  assert.equal(Object.hasOwn(started.round, 'availableTracks'), false);
  assert.deepEqual(await audio(host, code), { status: 200, body: 'fixture audio' });
  assertError(await audio(outsider, code, 'drums'), 403, 'not_in_room');
  assertError(await audio(host, code, 'drums', 2), 404, 'audio_unavailable');
  assertError(await audio(host, code, 'bass'), 404, 'audio_unavailable');

  const guess = (token, guessId) => action('guess', token, { code, roundNumber: 1, guessId });
  assertError(await guess(host, 'roselia-complete'), 400, 'invalid_guess');
  assertError(await audio(host, code, 'bass'), 404, 'audio_unavailable');
  assert.deepEqual(roomOf(await guess(host, 'mygo-partial')).round.tracks, ['drums', 'bass']);
  assert.equal((await audio(host, code, 'bass')).status, 200);
  assertError(await audio(guest, code, 'bass'), 404, 'audio_unavailable');
  assert.deepEqual(roomOf(await guess(host, 'mygo-partial')).round.tracks, ['drums', 'bass']);
  assertError(await audio(host, code, 'guitar'), 404, 'audio_unavailable');
  assertError(await audio(host, code, 'keys'), 404, 'audio_unavailable');
  assert.deepEqual(roomOf(await guess(host, 'mygo-other')).round.tracks, ['drums', 'bass', 'keys']);
  assert.equal((await audio(host, code, 'keys')).status, 200);
  assertError(await audio(host, code, 'guitar'), 404, 'audio_unavailable');
  assert.deepEqual(roomOf(await guess(host, 'mygo-another')).round.tracks, ['drums', 'bass', 'keys', 'guitar']);
  assert.equal((await audio(host, code, 'guitar')).status, 200);
  assertError(await audio(guest, code, 'guitar'), 404, 'audio_unavailable');
  assertError(await audio(host, code, 'vocals'), 404, 'audio_unavailable');
  assert.deepEqual(roomOf(await guess(host, 'mygo-last')).round.tracks, ['drums', 'bass', 'keys', 'guitar', 'vocals']);
  assert.equal((await audio(host, code, 'vocals')).status, 200);
  assertError(await audio(guest, code, 'vocals'), 404, 'audio_unavailable');

  const finished = roomOf(await guess(guest, 'mygo-complete'));
  assert.equal(finished.status, 'finished');
  assert.deepEqual(finished.round.tracks, ['drums']);
  assertError(await audio(guest, code, 'drums'), 404, 'audio_unavailable');
});

test('skipping spends only one song attempt and does not reveal an album clue', async t => {
  const { action } = await fixture(t, { songs, published });
  const host = randomUUID();
  const guest = randomUUID();
  const code = roomOf(await action('create', host, { mode: 'song', bestOf: 1, pool: 'mygo' })).code;
  await action('join', guest, { code });
  await action('start', host, { code });
  const skipped = roomOf(await action('skip', host, { code, roundNumber: 1 })).round;
  assert.deepEqual(skipped.tracks, ['drums', 'bass']);
  assert.deepEqual(skipped.myGuesses, [{ entryId: null, feedback: { correct: false } }]);
  const stale = roomOf(await action('skip', host, { code, roundNumber: 2 })).round;
  assert.equal(stale.myGuesses.length, 1);
  const opponent = roomOf(await action('room', guest, { code })).round;
  assert.deepEqual(opponent.tracks, ['drums']);
  assert.equal(opponent.opponentGuessCount, 1);
  const guessed = roomOf(await action('guess', host, { code, roundNumber: 1, guessId: 'mygo-partial' })).round;
  assert.deepEqual(guessed.tracks, ['drums', 'bass', 'keys']);
  assert.deepEqual(guessed.myGuesses[1].feedback, { correct: false, band: 'match', album: 'match', year: 'later' });
  assert.equal(Object.hasOwn(guessed, 'answerId'), false);
});

test('song queue pairs only the same pool and refuses pools without a drum clip', async t => {
  const { action } = await fixture(t, { songs, published });
  const options = { mode: 'song', bestOf: 3 };
  const mygo = randomUUID();
  const roselia = randomUUID();
  assertError(await action('create', mygo, { ...options, pool: 'morfonica' }), 409, 'no_song_tracks');
  assertError(await action('create', mygo, { ...options, pool: 'missing' }), 400, 'invalid_settings');
  assert.deepEqual(await action('queue', mygo, { ...options, pool: 'mygo' }), { status: 200, body: { queued: true } });
  assert.deepEqual(await action('queue', roselia, { ...options, pool: 'roselia' }), { status: 200, body: { queued: true } });
  const paired = roomOf(await action('queue', randomUUID(), { ...options, pool: 'mygo' }));
  assert.equal(paired.pool, 'mygo');
  assert.equal(roomOf(await action('queue', mygo, { ...options, pool: 'mygo' })).code, paired.code);
  assert.deepEqual(await action('queue', roselia, { ...options, pool: 'roselia' }), { status: 200, body: { queued: true } });
});

test('song combinations match independent of their order and remain separate from other pools and modes', async t => {
  const { action, count } = await fixture(t, {
    characters: characterRoster,
    songs: [...songs, { id: 'ave-outside', band: 'ave-mujica' }],
    published,
  });
  const settings = { mode: 'song', bestOf: 1 };
  const pairedFirst = randomUUID();
  const pairedSecond = randomUUID();
  const otherSongPool = randomUUID();
  const otherMode = randomUUID();
  const presetPlayer = randomUUID();
  const queue = (token, pool) => action('queue', token, { ...settings, pool });
  const waiting = { status: 200, body: { queued: true } };

  assertError(await action('create', randomUUID(), { ...settings, pool: 'all+mygo' }), 400, 'invalid_settings');
  assertError(await action('create', randomUUID(), { ...settings, pool: 'millsage+yumemita' }), 409, 'no_song_tracks');
  assert.deepEqual(await action('queue', otherMode, { ...characterSettings, pool: 'roselia+mygo' }), waiting);
  assert.deepEqual(await queue(otherSongPool, 'roselia'), waiting);
  assert.deepEqual(await queue(pairedFirst, 'mygo+roselia'), waiting);
  assert.equal(await count('online_rooms'), 0);

  const paired = roomOf(await queue(pairedSecond, 'roselia+mygo'));
  assert.equal(paired.mode, 'song');
  assert.equal(paired.pool, 'roselia+mygo');
  assert.equal(roomOf(await action('room', pairedFirst, { code: paired.code })).pool, paired.pool);
  assertError(await action('guess', pairedFirst, { code: paired.code, roundNumber: 1, guessId: 'ave-outside' }), 400, 'invalid_guess');
  const accepted = roomOf(await action('guess', pairedFirst, { code: paired.code, roundNumber: 1, guessId: 'mygo-complete' }));
  assert.equal(accepted.round.myGuesses[0].entryId, 'mygo-complete');

  assert.deepEqual(await queue(presetPlayer, 'our-notes'), waiting);
  const preset = roomOf(await queue(randomUUID(), 'millsage+ikka-dumb-rock+ave-mujica+yumemita+mygo'));
  assert.equal(preset.pool, 'our-notes');
  assert.notEqual(preset.code, paired.code);
  assert.equal(await count('online_queue'), 2);
});

test('a saved legacy song room starts with its existing stem and defaults to all songs', async t => {
  const { action, audio, database } = await fixture(t, {
    songs,
    published: { 'mygo-partial': published['mygo-partial'] },
  });
  const host = randomUUID();
  const guest = randomUUID();
  const hostId = createHash('sha256').update(host).digest('hex');
  const code = 'ABCDE2';
  await new OnlineStore(database).create({
    code, hostId, mode: 'song', bestOf: 1, track: 'bass',
    duel: null, players: [{ id: hostId, name: '玩家 1' }],
  }, hostId, Date.now());

  const joined = roomOf(await action('join', guest, { code }));
  assert.equal(joined.pool, 'all');
  assert.equal(joined.track, 'bass');
  const started = roomOf(await action('start', host, { code }));
  assert.equal(started.round.guessLimit, 4);
  assert.equal(started.round.clipLength, 2);
  assert.deepEqual(started.round.tracks, ['bass']);
  assert.equal((await audio(host, code)).status, 200);
  assertError(await audio(host, code, 'drums'), 404, 'audio_unavailable');
  const next = roomOf(await action('guess', host, { code, roundNumber: 1, guessId: 'roselia-complete' }));
  assert.equal(next.round.clipLength, 4);
  assert.deepEqual(next.round.tracks, ['bass']);
});
