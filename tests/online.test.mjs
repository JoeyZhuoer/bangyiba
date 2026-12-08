import assert from 'node:assert/strict';
import { createHash, randomUUID } from 'node:crypto';
import { realpath } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import test from 'node:test';
import { STAMP_COOLDOWN_MS, STAMP_LIMIT, STAMP_TTL_MS } from '../dist/stamps.mjs';
import { openLocalD1 } from '../scripts/dev-d1.mjs';
import { localAssetBinding } from '../scripts/dev-server.mjs';
import { backfillHistoryDetails } from '../server/game-history.mjs';
import online from '../server/index.mjs';
import { OnlineStore } from '../server/rooms.mjs';
import { testAccountMail } from './helpers/account-mail.mjs';

const origin = 'https://bangyiba.test';
const characterSettings = { mode: 'character', bestOf: 1 };
const assetDirectory = await realpath(fileURLToPath(new URL('../dist/', import.meta.url)));
const testStart = 1700000000000;

function controlClock(t) {
  let current = testStart;
  t.mock.method(Date, 'now', () => current);
  return time => { current = time; };
}

async function fixture(t, { characters, songs, published = {}, fever = {} } = {}) {
  const database = await openLocalD1(':memory:');
  t.after(() => database.close());
  const assets = localAssetBinding(assetDirectory);
  const audioPaths = new Set(
    Object.values(published).flatMap(tracks => Object.values(tracks).map(path => new URL(path, origin).pathname)),
  );
  const feverPaths = new Set(Object.values(fever).map(clip => clip.src));
  const mail = testAccountMail();
  const env = {
    ...mail.env,
    DB: database,
    ASSETS: {
      fetch(request) {
        const pathname = new URL(request.url).pathname;
        if (pathname === '/data/characters.json' && characters) return Response.json(characters);
        if (pathname === '/data/published-tracks.json') return Response.json(published);
        if (pathname === '/data/fever-clips.json') return Response.json(fever);
        if (pathname === '/data/songs.json' && songs) return Response.json({ catalog: songs });
        if (feverPaths.has(pathname)) return new Response('fixture original mix', { headers: { 'Content-Type': 'audio/webm' } });
        if (audioPaths.has(pathname)) return new Response('fixture audio', { headers: { 'Content-Type': 'audio/mpeg' } });
        return assets.fetch(request);
      },
    },
  };

  async function action(name, token, body = {}, cookie) {
    const headers = new Headers({ 'Content-Type': 'application/json', Origin: origin });
    if (token) headers.set('Authorization', `Bearer ${token}`);
    if (cookie) headers.set('Cookie', cookie);
    const response = await online.fetch(new Request(`${origin}/api/online/${name}`, {
      method: 'POST', headers, body: JSON.stringify(body),
    }), env);
    return { status: response.status, body: await response.json() };
  }

  async function offers(token, cookie) {
    const headers = new Headers();
    if (token) headers.set('Authorization', `Bearer ${token}`);
    if (cookie) headers.set('Cookie', cookie);
    const response = await online.fetch(new Request(`${origin}/api/online/queue-offers`, { headers }), env);
    assert.equal(response.headers.get('cache-control'), 'no-store');
    return { status: response.status, body: await response.json() };
  }

  async function register(username) {
    const email = `${username.toLowerCase()}@example.test`;
    const mailResponse = await online.fetch(new Request(`${origin}/api/account/send-code`, {
      method: 'POST', headers: { 'Content-Type': 'application/json', Origin: origin },
      body: JSON.stringify({ email, purpose: 'register' }),
    }), env);
    assert.equal(mailResponse.status, 200);
    const response = await online.fetch(new Request(`${origin}/api/account/register`, {
      method: 'POST', headers: { 'Content-Type': 'application/json', Origin: origin },
      body: JSON.stringify({ email, code: mail.codeFor(email), username, password: 'online-test-password' }),
    }), env);
    const cookie = response.headers.get('set-cookie')?.split(';')[0];
    const { account } = await response.json();
    assert.equal(response.status, 201);
    assert.ok(cookie);
    return { account, cookie, action: (name, body) => action(name, null, body, cookie) };
  }

  async function count(table) {
    return database.prepare(`SELECT COUNT(*) AS total FROM ${table}`).first('total');
  }

  async function audio(token, code, track, round = 1, stage, cookie) {
    const query = new URLSearchParams({ code, round });
    if (track) query.set('track', track);
    if (stage !== undefined) query.set('stage', stage);
    const headers = new Headers();
    if (token) headers.set('Authorization', `Bearer ${token}`);
    if (cookie) headers.set('Cookie', cookie);
    const response = await online.fetch(new Request(`${origin}/api/online/audio?${query}`, { headers }), env);
    return {
      status: response.status,
      body: response.ok ? await response.text() : await response.json(),
    };
  }

  return { action, audio, offers, count, database, env, register };
}

function assertError(result, status, error) {
  assert.equal(result.status, status);
  assert.deepEqual(result.body, { error });
}

function queuePlayer(seat, isSelf, username = null) {
  return { seat, isSelf, username, soloAccuracy: null, soloWinRate: null, onlineWinRate: null, soloGames: 0, onlineGames: 0 };
}

function roomOf(response) {
  assert.equal(response.status, 200, JSON.stringify(response.body));
  assert.ok(response.body.room, JSON.stringify(response.body));
  return response.body.room;
}

async function historyDetail(env, play, id, cookie) {
  const query = new URLSearchParams({ play });
  if (id != null) query.set('id', id);
  const headers = new Headers();
  if (cookie) headers.set('Cookie', cookie);
  const response = await online.fetch(new Request(`${origin}/api/account/history-detail?${query}`, { headers }), env);
  assert.equal(response.headers.get('cache-control'), 'no-store');
  return { status: response.status, body: await response.json() };
}

async function simulateLegacyResult(database, play, id, players) {
  const original = await database.prepare('SELECT account_id, detail FROM game_results WHERE play_type = ? AND match_id = ?')
    .bind(play, id).all();
  assert.equal(original.results.length, players);
  const details = new Map(original.results.map(row => [row.account_id, JSON.parse(row.detail)]));
  assert.ok([...details.values()].every(detail => detail?.rounds?.length > 0));
  await database.prepare('UPDATE game_results SET detail = NULL WHERE play_type = ? AND match_id = ?')
    .bind(play, id).run();
  return details;
}

test('simultaneous queue requests assign four browsers to two unique two-player matches', async t => {
  const setTime = controlClock(t);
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
    assert.equal(room.status, 'waiting');
    assert.equal(room.round, null);
    assert.equal(room.playerCount, 2);
    assert.equal(room.players.length, 2);
    assert.equal(room.players.some(player => player.id === room.selfId), true);
    const other = rooms.find(candidate => candidate.code === room.code && candidate.selfId !== room.selfId);
    assert.deepEqual(room.players, other.players);
    assert.deepEqual(room.intro, {
      autoStartAt: testStart + 8000,
      players: room.players.map(player => ({ id: player.id, username: null, soloAccuracy: null,
        soloWinRate: null, onlineWinRate: null, soloGames: 0, onlineGames: 0 })),
    });
  }
  for (const response of initial) {
    if (!response.body.room) continue;
    const assigned = rooms.find(room => room.selfId === response.body.room.selfId);
    assert.equal(response.body.room.code, assigned.code);
  }
  assert.equal(await count('online_members'), 4);
  assert.equal(await count('online_rooms'), 2);
  assert.equal(await count('online_queue'), 0);

  const hostIndex = rooms.findIndex(room => room.selfId === room.hostId);
  const hostCode = rooms[hostIndex].code;
  assertError(await action('start', clients[hostIndex], { code: hostCode }), 409, 'room_waiting');
  assertError(await action('guess', clients[hostIndex], { code: hostCode, guessId: 'ran', roundNumber: 1 }), 409, 'room_waiting');
  const readRooms = () => Promise.all(clients.map((token, index) => action('room', token, { code: rooms[index].code })));
  setTime(testStart + 7999);
  const almost = (await readRooms()).map(roomOf);
  assert.ok(almost.every((room, index) => room.status === 'waiting' && room.round === null && room.intro.autoStartAt === rooms[index].intro.autoStartAt));
  setTime(testStart + 8000);
  const started = (await readRooms()).map(roomOf);
  for (const [index, room] of started.entries()) {
    assert.equal(room.status, 'playing');
    assert.equal(room.code, rooms[index].code);
    assert.equal(room.round.startedAt, testStart + 8000);
    assert.equal(room.round.number, 1);
    assert.equal(Object.hasOwn(room.round, 'answerId'), false);
    assert.equal(room.intro ?? null, null);
  }
});

test('voice matchmaking starts a private round and records the result for both players', async t => {
  const setTime = controlClock(t);
  const { action, database, offers } = await fixture(t);
  const host = randomUUID();
  const guest = randomUUID();
  const settings = { mode: 'voice', bestOf: 1, pool: 'mygo' };
  assert.deepEqual((await action('queue', host, settings)).body, { queued: true });
  const { offers: openRooms } = (await offers(guest)).body;
  assert.ok(openRooms.some(offer => offer.settings.mode === 'voice'));
  const room = roomOf(await action('queue', guest, settings));
  const { code } = room;
  assert.equal(room.mode, 'voice');
  setTime(testStart + 9_000);
  const started = roomOf(await action('room', host, { code }));
  assert.equal(started.round.guessLimit, 6);
  assert.equal(Object.hasOwn(started.round, 'answerId'), false);
  const { answerId } = JSON.parse(await database.prepare('SELECT payload FROM online_rooms WHERE code = ?')
    .bind(code).first('payload')).duel.round;
  assert.match(answerId, /^voice-(tomori|anon|rana|soyo|taki)$/);
  const wrongId = answerId === 'voice-tomori' ? 'voice-anon' : 'voice-tomori';
  const missed = roomOf(await action('guess', host, { code, roundNumber: 1, guessId: wrongId }));
  assert.equal(missed.round.myGuesses[0].feedback.correct, false);
  assert.equal(missed.round.myGuesses[0].feedback.band, 'match');
  assert.equal(missed.round.myGuesses[0].feedback.instrument, 'miss');
  const won = roomOf(await action('guess', guest, { code, roundNumber: 1, guessId: answerId }));
  assert.equal(won.status, 'finished');
  assert.equal(won.round.answerId, answerId);
  assert.equal(won.round.myGuesses[0].feedback.correct, true);
  assert.equal(won.round.myGuesses[0].feedback.instrument, 'match');
  const { results } = await database.prepare('SELECT outcome FROM guest_game_results WHERE quiz_mode = ? ORDER BY outcome')
    .bind('voice').all();
  assert.deepEqual(results, [{ outcome: 'loss' }, { outcome: 'win' }]);
});

test('concurrent queues claim full groups independently for each player count', async t => {
  const setTime = controlClock(t);
  const { action, count } = await fixture(t);
  const groupSizes = [2, 3, 4, 4];
  const clients = groupSizes.flatMap(playerCount => Array.from({ length: playerCount }, () => ({
    token: randomUUID(), playerCount, settings: { ...characterSettings, playerCount },
  })));
  const send = ({ token, settings }) => action('queue', token, settings);
  const initial = await Promise.all([...clients, ...clients].map(send));
  for (const response of initial) assert.equal(response.status, 200, JSON.stringify(response.body));

  const responses = (await Promise.all(clients.map(send))).map(roomOf);
  const rooms = new Map();
  for (const [index, room] of responses.entries()) {
    assert.equal(room.playerCount, clients[index].playerCount);
    assert.equal(room.players.length, room.playerCount);
    assert.equal(room.intro.players.length, room.playerCount);
    assert.equal(room.status, 'waiting');
    assert.ok(room.players.some(player => player.id === room.selfId));
    const members = rooms.get(room.code) ?? [];
    members.push(room);
    rooms.set(room.code, members);
  }
  assert.deepEqual([...rooms.values()].map(members => members.length).sort(), groupSizes);
  assert.equal(await count('online_members'), clients.length);
  assert.equal(await count('online_rooms'), groupSizes.length);
  assert.equal(await count('online_queue'), 0);

  setTime(testStart + 8_000);
  const started = (await Promise.all(clients.map(({ token }, index) =>
    action('room', token, { code: responses[index].code })))).map(roomOf);
  for (const room of started) {
    assert.equal(room.status, 'playing');
    assert.equal(room.round.number, 1);
    assert.equal(room.players.length, room.playerCount);
  }
});

test('matching notices group public settings and let accounts and guests share one three-player queue', async t => {
  const setTime = controlClock(t);
  const { action, offers, count, register } = await fixture(t);
  const owner = await register('OfferHost');
  const visitor = randomUUID();
  const observer = randomUUID();
  const third = await register('OfferThird');
  const options = { mode: 'character', bestOf: 3, pool: 'mygo+roselia', playerCount: 3 };
  const queueSettings = { ...options, pool: 'roselia+mygo' };
  const matchKey = 'character/3/roselia+mygo/3';
  const candidate = { matchKey, openedAt: testStart, waiting: 1, settings: queueSettings };

  assertError(await offers(), 401, 'unauthorized');
  assert.deepEqual(await offers(visitor), { status: 200, body: { offers: [] } });
  assert.deepEqual(await owner.action('queue', options), { status: 200, body: { queued: true } });
  assert.deepEqual(await offers(visitor), { status: 200, body: { offers: [candidate] } });
  assert.deepEqual(await offers(null, owner.cookie), { status: 200, body: { offers: [] } });

  setTime(testStart + 300);
  assert.deepEqual(await action('queue-offer', visitor, { matchKey }), {
    status: 200, body: { queued: true, settings: queueSettings },
  });
  assert.deepEqual(await offers(visitor), { status: 200, body: { offers: [] } });
  assert.deepEqual(await offers(null, third.cookie), {
    status: 200, body: { offers: [{ ...candidate, waiting: 2 }] },
  });

  const room = roomOf(await third.action('queue-offer', { matchKey }));
  assert.equal(room.playerCount, options.playerCount);
  assert.equal(room.bestOf, options.bestOf);
  assert.equal(room.pool, queueSettings.pool);
  assert.equal(room.players.length, options.playerCount);
  assert.equal(roomOf(await action('queue', visitor, queueSettings)).code, room.code);
  assert.equal(roomOf(await owner.action('queue', queueSettings)).code, room.code);
  assert.equal(await count('online_queue'), 0);

  assert.deepEqual(await action('queue', observer, characterSettings), { status: 200, body: { queued: true } });
  const newOffer = 'character/1/random';
  assert.deepEqual(await offers(visitor), { status: 200, body: { offers: [] } });
  assertError(await action('queue-offer', visitor, { matchKey: newOffer }), 409, 'active_room');
  const privateRoom = roomOf(await action('create', randomUUID(), characterSettings));
  const privateMember = randomUUID();
  roomOf(await action('join', privateMember, { code: privateRoom.code }));
  assert.deepEqual(await offers(privateMember), { status: 200, body: { offers: [] } });
  assertError(await action('queue-offer', privateMember, { matchKey: newOffer }), 409, 'active_room');

  // A player finishing a series can receive and accept another notice immediately.
  setTime(room.intro.autoStartAt + 1);
  const activeRoom = roomOf(await third.action('room', { code: room.code }));
  assert.equal(activeRoom.status, 'playing');
  await action('leave', visitor, { code: room.code });
  await owner.action('leave', { code: room.code });
  assert.equal(roomOf(await third.action('room', { code: room.code })).status, 'finished');
  assert.deepEqual((await offers(null, third.cookie)).body.offers.map(({ matchKey }) => matchKey), [newOffer]);
  const next = roomOf(await third.action('queue-offer', { matchKey: newOffer }));
  assert.equal(next.playerCount, 2);
  assert.notEqual(next.code, room.code);
});

test('matching notice preserves four-player song settings and drops canceled, expired or claimed groups', async t => {
  const setTime = controlClock(t);
  const { action, count, database, env, offers, register } = await fixture(t, { songs, published });
  const waiting = randomUUID();
  const visitor = randomUUID();
  const options = { mode: 'song', bestOf: 5, pool: 'mygo', difficulty: 'normal', playerCount: 4 };
  const matchKey = 'song/5/mygo/normal/4';
  const display = { matchKey, openedAt: testStart, waiting: 1, settings: options };

  assert.deepEqual(await action('queue', waiting, options), { status: 200, body: { queued: true } });
  assert.deepEqual(await action('queue', visitor, characterSettings), { status: 200, body: { queued: true } });
  const cachedAssets = env.ASSETS;
  env.ASSETS = { fetch() { assert.fail('Queue notices must not load catalog assets'); } };
  assert.deepEqual(await offers(visitor), { status: 200, body: { offers: [display] } });
  env.ASSETS = cachedAssets;

  const crossSite = await online.fetch(new Request(`${origin}/api/online/queue-offer`, {
    method: 'POST', headers: { Origin: 'https://other.test', 'Content-Type': 'application/json', Authorization: `Bearer ${visitor}` },
    body: JSON.stringify({ matchKey }),
  }), env);
  assertError({ status: crossSite.status, body: await crossSite.json() }, 403, 'invalid_origin');
  assertError(await action('queue-offer', visitor, { matchKey: 'song/5/mygo/4/extra' }), 409, 'queue_offer_unavailable');

  await action('cancel', waiting);
  assert.deepEqual(await offers(visitor), { status: 200, body: { offers: [] } });
  assertError(await action('queue-offer', visitor, { matchKey }), 409, 'queue_offer_unavailable');
  assert.equal(await count('online_queue'), 1);
  assert.equal((await offers(randomUUID())).body.offers[0].matchKey, 'character/1/random');

  await action('queue', waiting, options);
  setTime(testStart + 25_001);
  assert.deepEqual(await offers(visitor), { status: 200, body: { offers: [] } });
  assertError(await action('queue-offer', visitor, { matchKey }), 409, 'queue_offer_unavailable');

  await action('queue', waiting, options);
  const { account } = await register('GuestOwner');
  const guestId = createHash('sha256').update(waiting).digest('hex');
  await database.prepare('INSERT INTO guest_claims (guest_id, account_id, claimed_at) VALUES (?, ?, ?)')
    .bind(guestId, account.id, testStart + 25_001).run();
  assert.deepEqual(await offers(visitor), { status: 200, body: { offers: [] } });
  assertError(await action('queue-offer', visitor, { matchKey }), 409, 'queue_offer_unavailable');

  const liveHost = randomUUID();
  assert.deepEqual(await action('queue', liveHost, options), { status: 200, body: { queued: true } });
  const applicants = [visitor, randomUUID(), randomUUID()];
  for (const applicant of applicants.slice(0, 2)) {
    assert.deepEqual(await action('queue-offer', applicant, { matchKey }), {
      status: 200, body: { queued: true, settings: options },
    });
  }
  const room = roomOf(await action('queue-offer', applicants[2], { matchKey }));
  for (const [key, value] of Object.entries(options)) assert.equal(room[key], value);
  assert.equal(room.players.length, options.playerCount);
  assert.equal(roomOf(await action('queue', liveHost, options)).code, room.code);

});

test('queue progress lets a four-player queue leader start with two players', async t => {
  const setTime = controlClock(t);
  const { action, count, env, register } = await fixture(t);
  const host = await register('EarlyHost');
  const guest = randomUUID();
  const options = { mode: 'character', bestOf: 3, pool: 'roselia+mygo', playerCount: 4 };
  const matchKey = 'character/3/roselia+mygo/4';
  const progress = (waiting, isHost, canStart, players) => ({ waiting, playerCount: 4, isHost, canStart, players });
  const enqueue = () => host.action('queue', { ...options, includeProgress: true });
  assertError(await action('start-queue', null), 401, 'unauthorized');
  assertError(await action('start-queue', guest), 409, 'queue_not_found');
  assert.deepEqual((await enqueue()).body, { queued: true, progress: progress(1, true, false, [queuePlayer(1, true, 'EarlyHost')]) });
  assertError(await host.action('start-queue'), 409, 'queue_not_ready');
  assert.equal(await count('online_queue'), 1);

  setTime(testStart + 1);
  assert.deepEqual((await action('queue-offer', guest, { matchKey, includeProgress: true })).body, {
    queued: true, settings: options, progress: progress(2, false, false, [queuePlayer(1, false, 'EarlyHost'), queuePlayer(2, true)]),
  });
  assert.deepEqual((await enqueue()).body, { queued: true, progress: progress(2, true, true, [queuePlayer(1, true, 'EarlyHost'), queuePlayer(2, false)]) });
  assertError(await action('start-queue', guest), 403, 'queue_not_host');
  const crossSite = await online.fetch(new Request(`${origin}/api/online/start-queue`, {
    method: 'POST', headers: { Origin: 'https://other.test', 'Content-Type': 'application/json', Authorization: `Bearer ${guest}` },
    body: '{}',
  }), env);
  assertError({ status: crossSite.status, body: await crossSite.json() }, 403, 'invalid_origin');
  assert.equal(await count('online_queue'), 2);

  const early = roomOf(await host.action('start-queue'));
  assert.equal(early.status, 'waiting');
  assert.equal(early.hostId, early.selfId);
  assert.equal(early.playerCount, 2);
  assert.equal(early.intro.players.length, 2);
  assert.equal(early.intro.players[0].username, 'EarlyHost');
  assert.equal(early.bestOf, options.bestOf);
  assert.equal(early.pool, options.pool);
  assert.equal(roomOf(await action('queue', guest, options)).code, early.code);
  assert.equal(roomOf(await host.action('start-queue')).code, early.code);
  assert.equal(await count('online_rooms'), 1);
  assert.equal(await count('online_members'), 2);
  assert.equal(await count('online_queue'), 0);

  setTime(early.intro.autoStartAt);
  assert.equal(roomOf(await action('room', guest, { code: early.code })).status, 'playing');
});

test('early starting rechecks queue order atomically and retains song settings with three players', async t => {
  const setTime = controlClock(t);
  const { action, count } = await fixture(t, { songs, published });
  const [first, second, third] = Array.from({ length: 3 }, () => randomUUID());
  const options = { mode: 'song', bestOf: 5, pool: 'mygo', difficulty: 'normal', playerCount: 4 };
  for (const [index, token] of [first, second, third].entries()) {
    setTime(testStart + index);
    assert.deepEqual(await action('queue', token, options), { status: 200, body: { queued: true } });
  }
  const claim = OnlineStore.prototype.claimGroup;
  const guard = t.mock.method(OnlineStore.prototype, 'claimGroup', async function(...args) {
    guard.mock.restore();
    assert.deepEqual((await action('cancel', first)).body, { queued: false });
    setTime(testStart + 3);
    assert.deepEqual((await action('queue', first, options)).body, { queued: true });
    return claim.apply(this, args);
  });

  assertError(await action('start-queue', first), 409, 'please_retry');
  assert.equal(await count('online_queue'), 3);
  assert.equal(await count('online_rooms'), 0);
  assert.deepEqual((await action('queue', second, { ...options, includeProgress: true })).body, {
    queued: true, progress: {
      waiting: 3, playerCount: 4, isHost: true, canStart: true,
      players: [queuePlayer(1, true), queuePlayer(2, false), queuePlayer(3, false)],
    },
  });
  const early = roomOf(await action('start-queue', second));
  assert.equal(early.hostId, early.selfId);
  assert.equal(early.playerCount, 3);
  assert.equal(early.intro.players.length, 3);
  const { playerCount, ...expected } = options;
  for (const [key, value] of Object.entries(expected)) assert.equal(early[key], value);
  assert.equal(roomOf(await action('queue', first, options)).code, early.code);
  assert.equal(roomOf(await action('queue', third, options)).code, early.code);
  assert.equal(await count('online_queue'), 0);
});

test('live queue members receive only the current roster and mode-specific account and guest metrics', async t => {
  const setTime = controlClock(t);
  const { action, offers, database, register } = await fixture(t);
  const host = await register('RosterHost');
  const guest = randomUUID();
  const outsider = randomUUID();
  const guestId = createHash('sha256').update(guest).digest('hex');
  const options = { mode: 'character', bestOf: 3, playerCount: 4, includeProgress: true };
  const accountResults = [
    ['solo', 'character', 'win', 4, 2], ['solo', 'character', 'loss', 4, 0],
    ['online', 'character', 'win', 2, 1], ['solo', 'song', 'win', 1, 1],
  ];
  const guestResults = [
    ['solo', 'character', 'win', 4, 3], ['online', 'character', 'loss', 2, 0], ['online', 'song', 'win', 1, 1],
  ];
  for (const [table, subject, id, results] of [
    ['game_results', 'account_id', host.account.id, accountResults],
    ['guest_game_results', 'guest_id', guestId, guestResults],
  ]) {
    const insert = database.prepare(`INSERT INTO ${table}
      (${subject}, match_id, play_type, quiz_mode, outcome, guesses, correct, completed_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?)`);
    for (const [index, result] of results.entries()) await insert.bind(id, `roster-${index}`, ...result, testStart).run();
  }

  const hostPlayer = {
    ...queuePlayer(1, true, 'RosterHost'), soloAccuracy: 0.25, soloWinRate: 0.5, onlineWinRate: 1, soloGames: 2, onlineGames: 1,
  };
  const guestPlayer = {
    ...queuePlayer(2, false), soloAccuracy: 0.75, soloWinRate: 1, onlineWinRate: 0, soloGames: 1, onlineGames: 1,
  };
  assert.deepEqual((await host.action('queue', options)).body.progress.players, [hostPlayer]);

  setTime(testStart + 1);
  const matchKey = 'character/3/random/4';
  const publicOffers = await offers(outsider);
  assert.deepEqual(publicOffers.body, {
    offers: [{ matchKey, openedAt: testStart, waiting: 1, settings: { mode: 'character', bestOf: 3, pool: 'all', playerCount: 4 } }],
  });
  assert.deepEqual((await action('queue', outsider, { ...options, bestOf: 5 })).body.progress.players, [queuePlayer(1, true)]);
  const joined = await action('queue-offer', guest, { matchKey, includeProgress: true });
  assert.deepEqual(joined.body.progress.players, [{ ...hostPlayer, isSelf: false }, { ...guestPlayer, isSelf: true }]);
  assert.deepEqual((await host.action('queue', options)).body.progress.players, [hostPlayer, guestPlayer]);

  const queueGroup = OnlineStore.prototype.queueGroup;
  const retireViewer = t.mock.method(OnlineStore.prototype, 'queueGroup', async function(...args) {
    retireViewer.mock.restore();
    await action('cancel', guest);
    return queueGroup.apply(this, args);
  });
  assert.deepEqual((await action('queue', guest, options)).body, {
    queued: true, progress: { waiting: 1, playerCount: 4, isHost: false, canStart: false },
  });
  assert.deepEqual((await host.action('queue', options)).body.progress.players, [hostPlayer]);

  await action('queue', guest, options);
  const paired = roomOf(await host.action('start-queue'));
  const replayRoster = paired.intro.players.map(({ id, ...metrics }, index) => ({ seat: index + 1, isSelf: id === paired.selfId, ...metrics }));
  assert.deepEqual(replayRoster, [hostPlayer, guestPlayer]);
});

test('a player leaving a matched group during introductions closes the waiting room', async t => {
  const { action, count } = await fixture(t);
  const clients = Array.from({ length: 3 }, () => randomUUID());
  const settings = { ...characterSettings, playerCount: 3 };
  for (const token of clients.slice(0, 2)) {
    assert.deepEqual(await action('queue', token, settings), { status: 200, body: { queued: true } });
  }
  const room = roomOf(await action('queue', clients[2], settings));
  assert.equal(room.intro.players.length, 3);
  assert.deepEqual(await action('leave', clients[2], { code: room.code }), { status: 200, body: { left: true } });
  assertError(await action('room', clients[0], { code: room.code }), 404, 'room_not_found');
  assert.equal(await count('online_rooms'), 0);
  assert.equal(await count('online_members'), 0);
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

test('private group rooms reserve every seat and transfer the host while waiting', async t => {
  const { action, count } = await fixture(t);
  const [host, first, second, third, replacement] = Array.from({ length: 5 }, () => randomUUID());
  for (const playerCount of [1, 5, 3.5, '3', null]) {
    const settings = { ...characterSettings, playerCount };
    assertError(await action('create', host, settings), 400, 'invalid_settings');
    assertError(await action('queue', host, settings), 400, 'invalid_settings');
  }

  const created = roomOf(await action('create', host, { ...characterSettings, playerCount: 4 }));
  const { code } = created;
  assert.equal(created.playerCount, 4);
  const firstJoined = roomOf(await action('join', first, { code }));
  const secondJoined = roomOf(await action('join', second, { code }));
  assert.equal(firstJoined.intro, undefined);
  assert.equal(secondJoined.intro, undefined);
  assertError(await action('start', host, { code }), 409, 'waiting_for_player');
  assert.equal(roomOf(await action('join', third, { code })).intro.players.length, 4);
  assertError(await action('join', replacement, { code }), 409, 'room_full');

  assert.deepEqual(await action('leave', host, { code }), { status: 200, body: { left: true } });
  const reopened = roomOf(await action('room', first, { code }));
  assert.equal(reopened.hostId, firstJoined.selfId);
  assert.equal(reopened.players.length, 3);
  assert.equal(reopened.intro, undefined);
  assert.equal(await count('online_members'), 3);
  assertError(await action('room', host, { code }), 403, 'not_in_room');
  assertError(await action('start', first, { code }), 409, 'waiting_for_player');

  const refilled = roomOf(await action('join', replacement, { code }));
  assert.equal(refilled.intro.players.length, 4);
  assert.equal(new Set(refilled.players.map(player => player.name)).size, 4);
  assertError(await action('start', replacement, { code }), 403, 'not_host');
  assert.equal(roomOf(await action('start', first, { code })).status, 'playing');
});

test('private room introductions expose only mode-specific comparison data and await the host', async t => {
  const setTime = controlClock(t);
  const { register, database } = await fixture(t);
  const host = await register('IntroHost');
  const guest = await register('IntroGuest');
  const history = [
    ['solo-char-win', 'solo', 'character', 'win', 3, 1],
    ['solo-char-loss', 'solo', 'character', 'loss', 2, 0],
    ['online-char-win', 'online', 'character', 'win', 1, 1],
    ['online-char-loss', 'online', 'character', 'loss', 2, 0],
    ['online-char-draw', 'online', 'character', 'draw', 0, 0],
    ['solo-song-win', 'solo', 'song', 'win', 1, 1],
    ['online-song-win', 'online', 'song', 'win', 1, 1],
  ];
  await database.batch(history.map(row => database.prepare(`
    INSERT INTO game_results (account_id, match_id, play_type, quiz_mode, outcome, guesses, correct, completed_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?)
  `).bind(host.account.id, ...row, testStart)));

  const created = roomOf(await host.action('create', characterSettings));
  const { code } = created;
  assert.equal(created.intro ?? null, null);
  const joined = roomOf(await guest.action('join', { code }));
  assert.equal(joined.status, 'waiting');
  assert.equal(joined.round, null);
  const intro = {
    autoStartAt: null,
    players: [
      { id: created.selfId, username: 'IntroHost', soloAccuracy: 0.2, soloWinRate: 0.5,
        onlineWinRate: 1 / 3, soloGames: 2, onlineGames: 3 },
      { id: joined.selfId, username: 'IntroGuest', soloAccuracy: null, soloWinRate: null,
        onlineWinRate: null, soloGames: 0, onlineGames: 0 },
    ],
  };
  assert.deepEqual(joined.intro, intro);
  assert.equal(JSON.stringify(joined).includes(host.cookie), false);
  assert.equal(JSON.stringify(joined).includes(guest.cookie), false);
  assertError(await guest.action('start', { code }), 403, 'not_host');
  setTime(testStart + 9000);
  const waiting = roomOf(await host.action('room', { code }));
  assert.equal(waiting.status, 'waiting');
  assert.equal(waiting.round, null);
  assert.deepEqual(waiting.intro, intro);
  const started = roomOf(await host.action('start', { code }));
  assert.equal(started.status, 'playing');
  assert.equal(started.round.startedAt, testStart + 9000);
  assert.equal(started.intro ?? null, null);
  assert.equal(Object.hasOwn(started.round, 'answerId'), false);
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

test('finished rooms show current usernames to their players while guests keep their seat labels', async t => {
  const { action, database, register } = await fixture(t);
  const host = await register('LunaHost');
  const opponent = await register('MygoFan');
  const guest = randomUUID();
  const { code } = roomOf(await host.action('create', { ...characterSettings, playerCount: 3 }));
  const joined = roomOf(await action('join', guest, { code }));
  const rival = roomOf(await opponent.action('join', { code }));
  const started = roomOf(await host.action('start', { code }));
  assert.ok(started.players.every(player => !Object.hasOwn(player, 'username')));

  const snapshot = () => database.prepare('SELECT payload FROM online_rooms WHERE code = ?').bind(code).first('payload');
  const { answerId } = JSON.parse(await snapshot()).duel.round;
  const result = roomOf(await opponent.action('guess', { code, guessId: answerId, roundNumber: 1 }));
  assert.equal(result.status, 'finished');
  assert.equal(result.winnerId, rival.selfId);
  const names = result.players.map(({ id, name, username }) => ({ id, name, username }));
  assert.deepEqual(names, [
    { id: started.selfId, name: '玩家 1', username: host.account.username },
    { id: joined.selfId, name: '玩家 2', username: undefined },
    { id: rival.selfId, name: '玩家 3', username: opponent.account.username },
  ]);
  assert.ok(JSON.parse(await snapshot()).duel.players.every(player => !Object.hasOwn(player, 'username')));
  assert.deepEqual(roomOf(await action('room', guest, { code })).players, result.players);
  assert.deepEqual(roomOf(await host.action('join', { code })).players, result.players);
  assertError(await action('room', randomUUID(), { code }), 403, 'not_in_room');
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

test('a running character room ignores its old cooldown and accepts distinct guesses immediately', async t => {
  controlClock(t);
  const { action, database } = await fixture(t, { characters: characterRoster });
  const store = new OnlineStore(database);
  const host = randomUUID();
  const guest = randomUUID();
  const { code, selfId } = roomOf(await action('create', host, characterSettings));
  roomOf(await action('join', guest, { code }));
  roomOf(await action('start', host, { code }));

  const stored = await store.read(code, testStart);
  const { room } = stored;
  const oldRound = { ...room.duel.round, cooldownUntil: { [selfId]: testStart + 2000 } };
  assert.equal(await store.save(stored, { ...room, duel: { ...room.duel, round: oldRound } }, testStart), true);

  const resumed = roomOf(await action('room', host, { code }));
  assert.equal(Object.hasOwn(resumed.round, 'cooldownUntil'), false);
  const { answerId } = oldRound;
  const misses = characterRoster.filter(entry => entry.id !== answerId).map(entry => entry.id);
  const guess = async guessId => roomOf(await action('guess', host, { code, roundNumber: 1, guessId }));
  const first = await guess(misses[0]);
  assert.deepEqual(first.round.myGuesses.map(guess => guess.entryId), misses.slice(0, 1));
  const duplicate = await guess(misses[0]);
  assert.deepEqual(duplicate.round.myGuesses, first.round.myGuesses);
  const second = await guess(misses[1]);
  assert.equal(second.serverNow, testStart);
  assert.deepEqual(second.round.myGuesses.map(guess => guess.entryId), misses);
  const won = await guess(answerId);
  assert.equal(won.status, 'finished');
  assert.equal(won.winnerId, selfId);
  assert.equal(won.players.find(player => player.id === selfId).score, 1);
  assert.deepEqual(won.round.myGuesses.map(guess => guess.entryId), [...misses, answerId]);
});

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

test('signed-in solo history keeps the original answer, skips and guesses after starting another game', async t => {
  const setTime = controlClock(t);
  const { database, env, register } = await fixture(t, { songs, published });
  const owner = await register('SoloHistoryOwner');
  const other = await register('SoloHistoryOther');
  const settings = { mode: 'song', pool: 'mygo', difficulty: 'normal' };
  async function solo(action, body) {
    const response = await online.fetch(new Request(`${origin}/api/solo/${action}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Origin: origin, Cookie: owner.cookie },
      body: JSON.stringify(body),
    }), env);
    const payload = await response.json();
    assert.equal(response.status, 200, JSON.stringify(payload));
    return payload.round;
  }

  const first = await solo('start', settings);
  assertError(await historyDetail(env, 'solo', first.id), 401, 'unauthorized');
  assertError(await historyDetail(env, 'daily', first.id, owner.cookie), 400, 'invalid_history_record');
  assertError(await historyDetail(env, 'solo', null, owner.cookie), 400, 'invalid_history_record');
  assertError(await historyDetail(env, 'solo', first.id, owner.cookie), 404, 'history_not_found');

  await solo('guess', { roundId: first.id, guessId: null, expectedGuesses: 0 });
  await solo('guess', { roundId: first.id, guessId: 'mygo-other', expectedGuesses: 1 });
  const completedAt = testStart + 1000;
  setTime(completedAt);
  const finished = await solo('guess', { roundId: first.id, guessId: 'mygo-complete', expectedGuesses: 2 });
  assert.equal(finished.status, 'won');
  const next = await solo('start', { ...settings, newRound: true, previousRoundId: first.id });
  assert.notEqual(next.id, first.id);
  assert.equal(await database.prepare('SELECT round_id FROM solo_rounds WHERE round_id = ?').bind(first.id).first(), null);

  const result = await historyDetail(env, 'solo', first.id, owner.cookie);
  assert.equal(result.status, 200, JSON.stringify(result.body));
  const { record, detail } = result.body;
  assert.deepEqual(record, {
    id: first.id, play: 'solo', mode: 'song', outcome: 'win', guesses: 2, correct: 1, completedAt,
  });
  assert.deepEqual(detail, {
    players: [{ name: null, self: true, score: null }],
    rounds: [{ number: 1, answerId: 'mygo-complete', winner: 0, guesses: [[null, 'mygo-other', 'mygo-complete']] }],
  });
  assertError(await historyDetail(env, 'solo', first.id, other.cookie), 404, 'history_not_found');
  assertError(await historyDetail(env, 'solo', next.id, owner.cookie), 404, 'history_not_found');

  await solo('guess', { roundId: next.id, guessId: null });
  assert.equal((await solo('reveal', { roundId: next.id })).status, 'revealed');
  const missingId = randomUUID();
  await database.prepare(`
    INSERT INTO game_results (account_id, match_id, play_type, quiz_mode, outcome, guesses, correct, completed_at)
    VALUES (?, ?, 'solo', 'song', 'loss', 1, 0, ?)
  `).bind(owner.account.id, missingId, testStart - 1000).run();

  const original = await simulateLegacyResult(database, 'solo', next.id, 1);
  const recoverable = await historyDetail(env, 'solo', next.id, owner.cookie);
  assert.equal(recoverable.status, 200);
  assert.equal(recoverable.body.record.outcome, 'loss');
  assert.deepEqual(recoverable.body.detail, original.get(owner.account.id));
  assert.deepEqual(recoverable.body.detail, {
    players: [{ name: null, self: true, score: null }],
    rounds: [{ number: 1, answerId: 'mygo-complete', winner: null, guesses: [[null]] }],
  });
  assert.equal(await backfillHistoryDetails(database), 1);
  assert.equal(await backfillHistoryDetails(database), 0);
  await solo('start', { ...settings, newRound: true, previousRoundId: next.id });
  assert.deepEqual(await historyDetail(env, 'solo', next.id, owner.cookie), recoverable);
  const aggregateOnly = await historyDetail(env, 'solo', missingId, owner.cookie);
  assert.equal(aggregateOnly.status, 200);
  assert.equal(aggregateOnly.body.record.guesses, 1);
  assert.equal(aggregateOnly.body.detail, null);
});

test('four-player history keeps the roster, score and ordered per-round guesses after room cleanup', async t => {
  const setTime = controlClock(t);
  const getRandomValues = crypto.getRandomValues.bind(crypto);
  t.mock.method(crypto, 'getRandomValues', values => values instanceof Uint32Array ? values.fill(0) : getRandomValues(values));
  const { database, env, register } = await fixture(t, {
    songs: ['title-first', 'title-second', 'title-other'].map(id => ({ id, band: 'mygo' })),
    published: {
      'title-first': stems('title-first', ['drums']),
      'title-second': stems('title-second', ['drums']),
    },
  });
  const names = ['HistoryHost', 'HistoryGuest', 'HistoryWinner', 'HistoryLeaver'];
  const roster = [];
  for (const name of names) roster.push(await register(name));
  const [host, guest, winner, leaver] = roster;
  const outsider = await register('HistoryOutsider');
  const { code } = roomOf(await host.action('create', { mode: 'song', pool: 'mygo', playerCount: 4, bestOf: 3 }));
  for (const player of roster.slice(1)) roomOf(await player.action('join', { code }));
  roomOf(await host.action('start', { code }));
  const store = new OnlineStore(database);
  const matchId = (await store.read(code, Date.now())).room.resultId;
  assertError(await historyDetail(env, 'online', matchId, host.cookie), 404, 'history_not_found');

  function choice(player, roundNumber, guessId) {
    const action = guessId === null ? 'skip' : 'guess';
    return player.action(action, { code, roundNumber, songStage: 1, guessId }).then(roomOf);
  }
  async function openAnswer() {
    const room = roomOf(await host.action('room', { code }));
    setTime(room.round.songTiming.answerAt);
  }
  async function readyForNext(roundNumber) {
    for (const player of [host, guest, winner]) roomOf(await player.action('ready', { code, roundNumber }));
    await openAnswer();
  }
  for (const player of roster) roomOf(await player.action('audio-ready', { code, roundNumber: 1 }));
  await openAnswer();
  await choice(host, 1, null);
  await choice(guest, 1, 'title-other');
  await choice(leaver, 1, 'title-other');
  assert.equal((await choice(winner, 1, 'title-first')).status, 'between');
  assert.deepEqual(await leaver.action('leave', { code }), { status: 200, body: { left: true } });

  await readyForNext(1);
  await choice(winner, 2, null);
  assert.equal((await choice(host, 2, 'title-second')).status, 'between');
  await readyForNext(2);
  await choice(host, 3, 'title-other');
  await choice(guest, 3, null);
  assert.equal((await choice(winner, 3, 'title-first')).status, 'finished');
  const completedAt = Date.now();

  const original = await simulateLegacyResult(database, 'online', matchId, roster.length);
  const fromRoom = await historyDetail(env, 'online', matchId, host.cookie);
  assert.equal(fromRoom.status, 200);
  assert.deepEqual(fromRoom.body.detail, original.get(host.account.id));
  assert.equal(await backfillHistoryDetails(database), roster.length);
  assert.equal(await backfillHistoryDetails(database), 0);
  await database.prepare('UPDATE accounts SET username = ? WHERE id = ?')
    .bind('UpdatedHistoryGuest', guest.account.id).run();
  setTime(completedAt + 46 * 60_000);
  await store.cleanup(Date.now());
  assert.equal(await database.prepare('SELECT code FROM online_rooms WHERE code = ?').bind(code).first(), null);

  const result = await historyDetail(env, 'online', matchId, host.cookie);
  assert.equal(result.status, 200, JSON.stringify(result.body));
  assert.deepEqual(result, fromRoom);
  assert.deepEqual(result.body.record, {
    id: matchId, play: 'online', mode: 'song', outcome: 'loss', guesses: 2, correct: 1, completedAt,
  });
  assert.deepEqual(result.body.detail, {
    bestOf: 3,
    players: [
      { name: names[0], self: true, score: 1 },
      { name: names[1], self: false, score: 0 },
      { name: names[2], self: false, score: 2 },
      { name: names[3], self: false, score: 0, forfeited: true },
    ],
    rounds: [
      { number: 1, answerId: 'title-first', winner: 2, guesses: [[null], ['title-other'], ['title-first'], ['title-other']] },
      { number: 2, answerId: 'title-second', winner: 0, guesses: [['title-second'], [], [null], []] },
      { number: 3, answerId: 'title-first', winner: 2, guesses: [['title-other'], [null], ['title-first'], []] },
    ],
  });
  const leaverView = await historyDetail(env, 'online', matchId, leaver.cookie);
  assert.equal(leaverView.status, 200);
  assert.equal(leaverView.body.record.outcome, 'loss');
  assert.equal(leaverView.body.record.guesses, 1);
  assert.deepEqual(leaverView.body.detail.players.map(player => player.self), [false, false, false, true]);
  const exposed = JSON.stringify(result.body);
  for (const { account } of roster) assert.equal(exposed.includes(account.id), false);
  assertError(await historyDetail(env, 'online', matchId, outsider.cookie), 404, 'history_not_found');
  assertError(await historyDetail(env, 'solo', matchId, host.cookie), 404, 'history_not_found');
});

test('an opted-in drumless song starts on keys and adds vocals on the shared timeline', async t => {
  const setTime = controlClock(t);
  const { action, audio } = await fixture(t, {
    songs: [{ id: 'piano', band: 'ave-mujica', openingTrack: 'keys' }, { id: 'partial', band: 'ave-mujica' }],
    published: { piano: stems('piano', ['vocals', 'keys']), partial: stems('partial', ['keys']) },
  });
  const host = randomUUID();
  const guest = randomUUID();
  const code = roomOf(await action('create', host, { mode: 'song', bestOf: 1, pool: 'ave-mujica' })).code;
  await action('join', guest, { code });
  const waiting = roomOf(await action('start', host, { code })).round;
  assert.deepEqual(waiting.tracks, []);
  assert.equal(waiting.songTiming.playAt, null);
  await action('audio-ready', host, { code, roundNumber: 1 });
  const opening = roomOf(await action('audio-ready', guest, { code, roundNumber: 1 })).round;
  assert.deepEqual(opening.tracks, ['keys']);
  assert.equal(opening.guessLimit, 2);
  assert.equal((await audio(host, code, 'keys', 1, 1)).status, 200);
  assertError(await audio(host, code, 'vocals', 1, 1), 404, 'audio_unavailable');
  setTime(opening.songTiming.deadlineAt);
  const after = roomOf(await action('room', host, { code })).round;
  assert.deepEqual(after.tracks, ['keys', 'vocals']);
  assert.equal(after.songTiming.stage, 2);
  assert.equal((await audio(host, code, 'vocals', 1, 2)).status, 200);
  assert.equal((await audio(guest, code, 'vocals', 1, 2)).status, 200);
  setTime(after.songTiming.deadlineAt);
  const result = roomOf(await action('room', guest, { code }));
  assert.equal(result.status, 'finished');
  assert.equal(result.reason, 'draw');
  assert.equal(result.winnerId, null);
  assert.equal(result.round.reason, 'timeout');
  assert.equal(result.round.answerId, 'piano');
  assertError(await audio(guest, code, 'vocals', 1, 2), 404, 'audio_unavailable');
});

test('both players can answer each shared song stage from the start of playback', async t => {
  const setTime = controlClock(t);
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
  assert.deepEqual(started.round.tracks, []);
  assert.equal(started.round.songTiming.playAt, null);
  assert.equal(Object.hasOwn(started.round, 'answerId'), false);
  assert.equal(Object.hasOwn(started.round, 'availableTracks'), false);
  assertError(await audio(outsider, code, 'drums', 1, 1), 403, 'not_in_room');

  const audioReady = token => action('audio-ready', token, { code, roundNumber: 1 });
  assertError(await audioReady(outsider), 403, 'not_in_room');
  const waiting = roomOf(await audioReady(host)).round;
  assert.deepEqual(waiting.songTiming.readyPlayerIds, [started.selfId]);
  assertError(await audio(host, code, 'drums', 1, 1), 404, 'audio_unavailable');
  assert.deepEqual(roomOf(await audioReady(host)).round, waiting);
  setTime(testStart + 1000);
  const opening = roomOf(await audioReady(guest)).round;
  assert.deepEqual(opening.tracks, ['drums']);
  assert.equal(opening.songTiming.playAt, testStart + 4000);
  assert.equal(opening.songTiming.answerAt - opening.songTiming.playAt, 15000);
  assert.equal(opening.songTiming.deadlineAt - opening.songTiming.answerAt, 30000);
  assert.deepEqual(roomOf(await audioReady(host)).round.songTiming, opening.songTiming);
  assert.equal(roomOf(await action('room', host, { code })).round.songTiming.playAt, opening.songTiming.playAt);
  assert.deepEqual(await audio(host, code, 'drums', 1, 1), { status: 200, body: 'fixture audio' });
  assert.equal((await audio(guest, code, 'drums', 1, 1)).status, 200);
  assertError(await audio(host, code, 'drums'), 404, 'audio_unavailable');
  assertError(await audio(host, code, 'drums', 2, 1), 404, 'audio_unavailable');
  assertError(await audio(host, code, 'drums', 1, 2), 404, 'audio_unavailable');
  assertError(await audio(host, code, 'bass', 1, 1), 404, 'audio_unavailable');

  const guess = (token, guessId, songStage = 1) => action('guess', token, { code, roundNumber: 1, guessId, songStage });
  const skip = (token, songStage = 1) => action('skip', token, { code, roundNumber: 1, songStage });
  setTime(opening.songTiming.playAt - 1);
  assert.deepEqual(roomOf(await guess(guest, 'mygo-complete')).round.myGuesses, []);
  assert.deepEqual(roomOf(await skip(guest)).round.myGuesses, []);
  setTime(opening.songTiming.playAt);
  assertError(await guess(host, 'roselia-complete'), 400, 'invalid_guess');
  const missed = roomOf(await guess(host, 'mygo-partial')).round;
  assert.deepEqual(missed.tracks, ['drums']);
  assert.equal(missed.songTiming.answered, true);
  assert.equal(missed.songTiming.stage, 1);
  assert.equal(missed.songTiming.deadlineAt, opening.songTiming.deadlineAt);
  assert.deepEqual(missed.myGuesses, [{ entryId: 'mygo-partial', feedback: {
    correct: false, band: 'match', album: 'match', year: 'later',
  } }]);
  assert.deepEqual(roomOf(await guess(host, 'mygo-complete')).round.myGuesses, missed.myGuesses);
  assert.deepEqual(roomOf(await skip(guest, 2)).round.myGuesses, []);
  const bothAnsweredAt = opening.songTiming.answerAt - 100;
  setTime(bothAnsweredAt);
  const skipped = roomOf(await skip(guest)).round;
  const skipRecord = [{ entryId: null, feedback: { correct: false } }];
  assert.deepEqual(skipped.myGuesses, skipRecord);
  assert.equal(skipped.songTiming.stage, 2);
  assert.equal(skipped.songTiming.playAt, bothAnsweredAt + 3000);
  assert.deepEqual(roomOf(await skip(guest)).round.myGuesses, skipRecord);
  const other = roomOf(await action('room', guest, { code })).round;
  assert.equal(other.songTiming.answered, false);
  assert.equal(other.opponentGuessCount, 1);
  assert.equal(Object.hasOwn(other, 'opponentGuesses'), false);
  assert.equal(Object.hasOwn(missed, 'answerId'), false);
  assertError(await audio(host, code, 'bass', 1, 1), 404, 'audio_unavailable');

  const order = ['drums', 'bass', 'keys', 'guitar', 'vocals'];
  let nextStageAt = bothAnsweredAt;
  let timing;
  for (let stage = 2; stage <= order.length; stage++) {
    setTime(nextStageAt);
    const responses = await Promise.all([host, guest].map(token => action('room', token, { code })));
    const [hostRound, guestRound] = responses.map(response => roomOf(response).round);
    assert.equal(hostRound.songTiming.playAt, nextStageAt + 3000);
    assert.deepEqual(hostRound.songTiming, guestRound.songTiming);
    assert.equal(hostRound.songTiming.stage, stage);
    assert.deepEqual(hostRound.tracks, order.slice(0, stage));
    assert.deepEqual(guestRound.tracks, hostRound.tracks);
    assertError(await audio(host, code, 'drums', 1, stage - 1), 404, 'audio_unavailable');
    for (const token of [host, guest]) assert.equal((await audio(token, code, order[stage - 1], 1, stage)).status, 200);
    timing = hostRound.songTiming;
    nextStageAt = timing.deadlineAt;
  }

  setTime(timing.playAt + 100);
  assert.deepEqual(roomOf(await guess(guest, 'mygo-complete', 4)).round.myGuesses, skipRecord);
  const results = (await Promise.all([host, guest].map(token => guess(token, 'mygo-complete', 5)))).map(roomOf);
  assert.equal(results.filter(room => room.winnerId === room.selfId).length, 1);
  for (const finished of results) {
    assert.equal(finished.status, 'finished');
    assert.equal(finished.winnerId, results[0].winnerId);
    assert.equal(finished.round.answerId, 'mygo-complete');
    assert.equal(finished.history.length, 1);
  }
  assertError(await audio(guest, code, 'drums', 1, 5), 404, 'audio_unavailable');
});

const feverSong = 'fever-song';
const feverFixture = {
  songs: [{ id: feverSong, band: 'mygo' }],
  published: { [feverSong]: stems(feverSong, ['drums']) },
  fever: { [feverSong]: { src: '/audio/fever/fever-song-a1b2c3.webm', duration: 12 } },
};

async function startFeverSong(t, bestOf) {
  const setTime = controlClock(t);
  const fixtureData = await fixture(t, feverFixture);
  const { action } = fixtureData;
  const host = randomUUID();
  const guest = randomUUID();
  const code = roomOf(await action('create', host, { mode: 'song', bestOf, pool: 'mygo' })).code;
  await action('join', guest, { code });
  await action('start', host, { code });
  const hostState = roomOf(await action('audio-ready', host, { code, roundNumber: 1 }));
  const guestState = roomOf(await action('audio-ready', guest, { code, roundNumber: 1 }));
  return { ...fixtureData, setTime, host, guest, code, hostState, guestState };
}

test('song fever starts on the shared result clock and waits for every skip vote', async t => {
  const { action, audio, code, env, guest, guestState, host, hostState, setTime } = await startFeverSong(t, 3);
  const outsider = randomUUID();
  assert.equal(guestState.round.fever, undefined);
  assertError(await audio(host, code, 'fever'), 404, 'audio_unavailable');
  const src = feverFixture.fever[feverSong].src;
  for (const path of ['/data/fever-clips.json', '/data//fever-clips.json', src, src.replace('/fever/', '/%66ever/')]) {
    const response = await online.fetch(new Request(origin + path), env);
    assert.equal(response.status, 404);
    assert.equal(response.headers.get('cache-control'), 'no-store');
  }

  const endedAt = guestState.round.songTiming.playAt + 100;
  setTime(endedAt);
  const result = roomOf(await action('guess', host, { code, roundNumber: 1, songStage: 1, guessId: feverSong }));
  assert.equal(result.status, 'between');
  assert.equal(result.round.answerId, feverSong);
  assert.deepEqual(result.round.fever, { startAt: endedAt, endAt: endedAt + 12_000, duration: 12 });
  assert.equal(result.round.nextRoundAt, result.round.fever.endAt);
  assert.deepEqual(roomOf(await action('room', guest, { code })).round.fever, result.round.fever);
  assertError(await audio(outsider, code, 'fever'), 403, 'not_in_room');
  assert.deepEqual(await audio(guest, code, 'fever'), { status: 200, body: 'fixture original mix' });

  const ready = token => action('ready', token, { code, roundNumber: 1 }).then(roomOf);
  const oneVote = await ready(host);
  assert.deepEqual(oneVote.round.readyPlayerIds, [hostState.selfId]);
  assert.deepEqual((await ready(host)).round, oneVote.round);
  assert.deepEqual((await action('room', guest, { code }).then(roomOf)).round.readyPlayerIds, [hostState.selfId]);
  const next = await ready(guest);
  assert.equal(next.status, 'playing');
  assert.equal(next.round.number, 2);
  assert.equal(next.round.fever, undefined);
  assert.deepEqual((await ready(host)).round, (await action('room', host, { code }).then(roomOf)).round);
  assertError(await audio(host, code, 'fever'), 404, 'audio_unavailable');
});

test('song fever expires automatically and keeps the final answer and match record', async t => {
  const { action, audio, code, count, guest, guestState, host, setTime } = await startFeverSong(t, 1);
  setTime(guestState.round.songTiming.deadlineAt);
  const reveal = roomOf(await action('room', guest, { code }));
  assert.equal(reveal.status, 'finished');
  assert.equal(reveal.reason, 'draw');
  assert.equal(reveal.round.answerId, feverSong);
  assert.equal(reveal.round.fever.startAt, guestState.round.songTiming.deadlineAt);
  assert.equal(await count('guest_game_results'), 2);
  assert.deepEqual(await audio(host, code, 'fever'), { status: 200, body: 'fixture original mix' });

  const once = roomOf(await action('ready', guest, { code, roundNumber: 1 }));
  assert.deepEqual(once.round.readyPlayerIds, [guestState.selfId]);
  setTime(reveal.round.fever.endAt);
  assertError(await audio(host, code, 'fever'), 404, 'audio_unavailable');
  const after = roomOf(await action('room', guest, { code }));
  assert.equal(after.status, reveal.status);
  assert.equal(after.round.answerId, reveal.round.answerId);
  assert.equal(after.round.fever, undefined);
  assert.deepEqual(after.history, reveal.history);
  assert.equal(await count('guest_game_results'), 2);
});

test('four-player fever waits for the fourth confirmation without changing the final score', async t => {
  const setTime = controlClock(t);
  const { action } = await fixture(t, feverFixture);
  const players = Array.from({ length: 4 }, () => randomUUID());
  const [host, ...guests] = players;
  const { code } = roomOf(await action('create', host, { mode: 'song', bestOf: 1, pool: 'mygo', playerCount: 4 }));
  for (const guest of guests) roomOf(await action('join', guest, { code }));
  roomOf(await action('start', host, { code }));
  let room;
  for (const player of players) room = roomOf(await action('audio-ready', player, { code, roundNumber: 1 }));
  setTime(room.round.songTiming.answerAt);
  const result = roomOf(await action('guess', host, { code, roundNumber: 1, songStage: 1, guessId: feverSong }));
  assert.equal(result.status, 'finished');
  assert.ok(result.round.fever);

  for (const [index, player] of players.entries()) {
    room = roomOf(await action('ready', player, { code, roundNumber: 1 }));
    assert.equal(room.round.readyPlayerIds.length, index + 1);
    assert.equal(Boolean(room.round.fever), index !== players.length - 1);
  }
  assert.equal(room.winnerId, result.winnerId);
  const fromHost = roomOf(await action('room', host, { code }));
  assert.deepEqual(fromHost.history, result.history);
  assert.deepEqual(fromHost.players, result.players);
});

test('simultaneous skips on the last song stage settle the round as a draw', async t => {
  const setTime = controlClock(t);
  const { action } = await fixture(t, {
    songs: [{ id: 'one-track', band: 'mygo' }],
    published: { 'one-track': stems('one-track', ['drums']) },
  });
  const host = randomUUID();
  const guest = randomUUID();
  const code = roomOf(await action('create', host, { mode: 'song', bestOf: 1, pool: 'mygo' })).code;
  await action('join', guest, { code });
  await action('start', host, { code });
  await action('audio-ready', host, { code, roundNumber: 1 });
  const started = roomOf(await action('audio-ready', guest, { code, roundNumber: 1 })).round;
  setTime(started.songTiming.answerAt);

  const responses = await Promise.all([host, guest].map(token => action('skip', token, {
    code, roundNumber: 1, songStage: 1,
  })));
  const result = roomOf(await action('room', host, { code }));
  assert.ok(responses.every(response => response.status === 200));
  assert.equal(result.status, 'finished');
  assert.equal(result.reason, 'draw');
  assert.equal(result.round.reason, 'exhausted');
  assert.equal(result.round.answerId, 'one-track');
  assert.deepEqual(result.round.myGuesses, [{ entryId: null, feedback: { correct: false } }]);
  assert.deepEqual(result.round.opponentGuesses, result.round.myGuesses);
  assert.equal(result.history.length, 1);
});

test('a forfeiter cannot access their old song room, and a draw records them a loss', async t => {
  const setTime = controlClock(t);
  const { audio, count, database, register } = await fixture(t, {
    songs: [{ id: 'one-track', band: 'mygo' }],
    published: { 'one-track': stems('one-track', ['drums']) },
  });
  const host = await register('GroupHost');
  const other = await register('GroupOther');
  const leaver = await register('GroupLeaver');
  const settings = { mode: 'song', bestOf: 1, pool: 'mygo', playerCount: 3 };
  const { code } = roomOf(await host.action('create', settings));
  await other.action('join', { code });
  const joined = roomOf(await leaver.action('join', { code }));
  assert.deepEqual(joined.intro.players.map(player => player.username), ['GroupHost', 'GroupOther', 'GroupLeaver']);
  assert.equal(roomOf(await host.action('start', { code })).status, 'playing');

  const ready = account => account.action('audio-ready', { code, roundNumber: 1 });
  await ready(host);
  const pending = roomOf(await ready(other));
  assert.equal(pending.round.songTiming.playAt, null);
  assert.deepEqual(await leaver.action('leave', { code }), { status: 200, body: { left: true } });
  const reduced = roomOf(await host.action('room', { code }));
  assert.equal(reduced.status, 'playing');
  assert.equal(reduced.playerCount, 3);
  assert.equal(reduced.players.find(player => player.id === joined.selfId).forfeited, true);
  assert.equal(await count('online_members'), 2);
  assertError(await leaver.action('room', { code }), 403, 'not_in_room');
  assertError(await ready(leaver), 403, 'not_in_room');
  assertError(await leaver.action('join', { code }), 409, 'room_full');
  assertError(await audio(null, code, 'drums', 1, 1, leaver.cookie), 403, 'not_in_room');
  assert.equal((await audio(null, code, 'drums', 1, 1, host.cookie)).status, 200);

  const newRoom = roomOf(await leaver.action('create', characterSettings));
  assert.notEqual(newRoom.code, code);
  setTime(reduced.round.songTiming.answerAt);
  const choices = await Promise.all([host, other].map(account => account.action('skip', {
    code, roundNumber: 1, songStage: 1,
  })));
  for (const choice of choices) assert.equal(choice.status, 200, JSON.stringify(choice.body));
  const result = roomOf(await host.action('room', { code }));
  assert.equal(result.status, 'finished');
  assert.equal(result.winnerId, null);
  assert.equal(await count('online_members'), 1);
  assert.equal(roomOf(await leaver.action('room', { code: newRoom.code })).status, 'waiting');
  assertError(await leaver.action('room', { code }), 403, 'not_in_room');

  const { results } = await database.prepare('SELECT account_id, outcome FROM game_results WHERE play_type = ?').bind('online').all();
  assert.deepEqual(Object.fromEntries(results.map(row => [row.account_id, row.outcome])), {
    [host.account.id]: 'draw', [other.account.id]: 'draw', [leaver.account.id]: 'loss',
  });
});

test('a saved song round without a timeline retains private skip and clue behavior', async t => {
  const { action, database } = await fixture(t, { songs, published });
  const store = new OnlineStore(database);
  const host = randomUUID();
  const guest = randomUUID();
  const code = roomOf(await action('create', host, { mode: 'song', bestOf: 1, pool: 'mygo' })).code;
  await action('join', guest, { code });
  await action('start', host, { code });
  const saved = await store.read(code, Date.now());
  const round = saved.room.duel.round;
  delete round.songTiming;
  round.deadlineAt = round.startedAt + 120000;
  assert.ok(await store.save(saved, saved.room, Date.now()));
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

test('song matchmaking separates difficulties, honors old queue records, and draws the requested difficulty', async t => {
  const setTime = controlClock(t);
  const getRandomValues = crypto.getRandomValues.bind(crypto);
  t.mock.method(crypto, 'getRandomValues', values =>
    values instanceof Uint32Array ? values.fill(2 ** 31) : getRandomValues(values));
  const { action, database } = await fixture(t, {
    songs: [
      { id: 'fire-bird', band: 'roselia' },
      { id: 'not-playable', band: 'roselia' },
      { id: 'fixture-plain', band: 'roselia' },
    ],
    published: {
      'fire-bird': stems('fire-bird', ['drums']),
      'not-playable': stems('not-playable', ['bass']),
      'fixture-plain': stems('fixture-plain', ['drums']),
    },
  });
  const settings = { mode: 'song', pool: 'roselia', bestOf: 1 };
  const oldClient = randomUUID();
  const oldId = createHash('sha256').update(oldClient).digest('hex');
  const [normalFirst, normalSecond, veteran] = Array.from({ length: 3 }, () => randomUUID());
  const store = new OnlineStore(database);
  await store.enqueue(oldId, 'song/1/roselia', testStart);
  assertError(await action('create', normalFirst, { ...settings, difficulty: null }), 400, 'invalid_settings');
  assertError(await action('queue', normalFirst, { ...settings, difficulty: 'expert' }), 400, 'invalid_settings');
  const normalSettings = { ...settings, difficulty: 'normal' };
  assert.deepEqual(await action('queue', normalFirst, normalSettings), { status: 200, body: { queued: true } });
  const weighted = roomOf(await action('queue', normalSecond, normalSettings));
  const uniform = roomOf(await action('queue', veteran, { ...settings, difficulty: 'veteran' }));
  assert.notEqual(weighted.code, uniform.code);
  assert.equal(weighted.difficulty, 'normal');
  assert.equal(uniform.difficulty, 'veteran');
  assert.ok(uniform.players.some(player => player.id === oldId));
  assert.equal(roomOf(await action('queue', normalFirst, settings)).difficulty, 'normal');
  assertError(await action('queue', normalFirst, { ...settings, difficulty: 1 }), 400, 'invalid_settings');

  setTime(weighted.intro.autoStartAt);
  for (const [room, token, answerId] of [[weighted, normalFirst, 'fire-bird'], [uniform, oldClient, 'fixture-plain']]) {
    const started = roomOf(await action('room', token, { code: room.code }));
    assert.equal(started.difficulty, room.difficulty);
    assert.equal(started.status, 'playing');
    assert.equal(Object.hasOwn(started.round, 'answerId'), false);
    const persisted = await store.read(room.code, Date.now());
    assert.equal(persisted.room.duel.round.answerId, answerId);
  }
});

test('song combinations match independent of their order and remain separate from other pools and modes', async t => {
  const setTime = controlClock(t);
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
  assert.deepEqual(await queue(presetPlayer, 'our-notes'), waiting);
  const preset = roomOf(await queue(randomUUID(), 'millsage+ikka-dumb-rock+ave-mujica+yumemita+mygo'));
  assert.equal(preset.pool, 'our-notes');
  assert.notEqual(preset.code, paired.code);
  assert.equal(await count('online_queue'), 2);

  setTime(paired.intro.autoStartAt);
  assert.equal(roomOf(await action('room', pairedFirst, { code: paired.code })).pool, paired.pool);
  const round = { code: paired.code, roundNumber: 1 };
  await action('audio-ready', pairedFirst, round);
  const timed = roomOf(await action('audio-ready', pairedSecond, round));
  setTime(timed.round.songTiming.answerAt);
  assertError(await action('guess', pairedFirst, { ...round, songStage: 1, guessId: 'ave-outside' }), 400, 'invalid_guess');
  const accepted = roomOf(await action('guess', pairedFirst, { ...round, songStage: 1, guessId: 'mygo-complete' }));
  assert.equal(accepted.round.myGuesses[0].entryId, 'mygo-complete');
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
  assert.equal(joined.difficulty, 'veteran');
  assert.equal(joined.track, 'bass');
  const started = roomOf(await action('start', host, { code }));
  assert.equal(started.difficulty, 'veteran');
  assert.equal(started.round.guessLimit, 4);
  assert.equal(started.round.clipLength, 2);
  assert.deepEqual(started.round.tracks, ['bass']);
  assert.equal((await audio(host, code)).status, 200);
  assertError(await audio(host, code, 'drums'), 404, 'audio_unavailable');
  const next = roomOf(await action('guess', host, { code, roundNumber: 1, guessId: 'roselia-complete' }));
  assert.equal(next.round.clipLength, 4);
  assert.deepEqual(next.round.tracks, ['bass']);
});

test('stamps reach both players without changing the match and respect validation and cooldown', async t => {
  const setTime = controlClock(t);
  const { action, env, database } = await fixture(t);
  const store = new OnlineStore(database);
  const alice = randomUUID();
  const bob = randomUUID();
  const carol = randomUUID();
  const waiting = roomOf(await action('create', alice, characterSettings));
  const { code } = waiting;
  const send = (token, stampId) => action('stamp', token, { code, stampId });
  assertError(await send(alice, 'yay'), 409, 'waiting_for_player');
  assertError(await send(null, 'yay'), 401, 'unauthorized');

  roomOf(await action('join', bob, { code }));
  const assets = env.ASSETS;
  env.ASSETS = { fetch: () => assert.fail('Stamps must not load the song catalog') };
  const sent = await action('stamp', alice, { code, stampId: 'yay', username: 'SpoofedName' });
  assert.deepEqual(sent, {
    status: 200, body: { stamp: { id: 1, from: waiting.selfId, stampId: 'yay', at: testStart } },
  });
  assertError(await send(alice, 'gg'), 429, 'stamp_cooldown');
  assertError(await send(bob, 'not-a-stamp'), 400, 'invalid_stamp');
  assertError(await send(carol, 'gg'), 403, 'not_in_room');
  env.ASSETS = assets;

  const seen = roomOf(await action('room', bob, { code }));
  assert.deepEqual(seen.stamps, [sent.body.stamp]);
  assert.equal(seen.status, 'waiting');

  const started = roomOf(await action('start', alice, { code }));
  const burst = await Promise.all([send(bob, 'gg'), send(bob, 'go')]);
  assert.deepEqual(burst.map(reply => reply.status).sort(), [200, 429]);
  const after = roomOf(await action('room', alice, { code }));
  assert.deepEqual(after.round, started.round);
  assert.deepEqual(after.stamps.map(stamp => stamp.id), [1, 2]);

  for (let interval = 1; interval <= STAMP_LIMIT / 2; interval += 1) {
    setTime(testStart + STAMP_COOLDOWN_MS * interval);
    assert.equal((await send(alice, 'gg')).status, 200);
    assert.equal((await send(bob, 'gg')).status, 200);
  }
  const bounded = await store.read(code, Date.now());
  assert.equal(bounded.room.stamps.length, STAMP_LIMIT);
  assert.equal(bounded.room.stamps[0].id, 3);
  setTime(Date.now() + STAMP_TTL_MS);
  assert.deepEqual(roomOf(await action('room', bob, { code })).stamps, []);
});

test('four-player stamps survive concurrent gameplay and preserve expiry, accounts, and finished results', async t => {
  const setTime = controlClock(t);
  const { action, database, env, register } = await fixture(t, { characters: characterRoster });
  const store = new OnlineStore(database);
  const host = await register('StickerHost');
  const [second, third, departing] = Array.from({ length: 3 }, () => randomUUID());
  const { code } = roomOf(await host.action('create', { ...characterSettings, playerCount: 4 }));
  for (const token of [second, third, departing]) roomOf(await action('join', token, { code }));
  roomOf(await host.action('start', { code }));
  const initial = await store.read(code, Date.now());

  const foreign = await online.fetch(new Request(origin + '/api/online/stamp', {
    method: 'POST', headers: { Cookie: host.cookie, Origin: 'https://elsewhere.test', 'Content-Type': 'application/json' },
    body: JSON.stringify({ code, stampId: 'yay' }),
  }), env);
  assert.equal(foreign.status, 403);
  assert.deepEqual(await foreign.json(), { error: 'invalid_origin' });
  assert.equal((await action('stamp', departing, { code, stampId: 'yay' })).status, 200);
  assert.equal((await store.read(code, Date.now())).expiresAt, initial.expiresAt);

  const target = initial.room.duel.round.answerId;
  const miss = characterRoster.find(entry => entry.id !== target).id;
  const round = { code, roundNumber: 1 };
  const [stamp, guess, left] = await Promise.all([
    host.action('stamp', { code, stampId: 'go', username: 'SpoofedName' }),
    action('guess', second, { ...round, guessId: miss }),
    action('leave', departing, { code }),
  ]);
  assert.equal(stamp.status, 200);
  assert.equal(stamp.body.stamp.username, host.account.username);
  assert.equal(guess.status, 200);
  assert.deepEqual(left, { status: 200, body: { left: true } });
  const active = roomOf(await action('room', second, { code }));
  assert.equal(active.playerCount, 4);
  assert.equal(active.round.myGuesses[0].entryId, miss);
  assert.deepEqual(active.stamps, [stamp.body.stamp]);
  assertError(await action('stamp', departing, { code, stampId: 'yay' }), 403, 'not_in_room');

  setTime(testStart + STAMP_COOLDOWN_MS);
  const finished = roomOf(await host.action('guess', { ...round, guessId: target }));
  assert.equal(finished.status, 'finished');
  assert.equal(finished.stampUntil, Date.now() + STAMP_TTL_MS);
  const settled = await store.read(code, Date.now());
  const { results: gameResults } = await database.prepare('SELECT * FROM game_results').all();
  const { results: guestResults } = await database.prepare('SELECT * FROM guest_game_results ORDER BY guest_id').all();
  assert.equal(gameResults.length, 1);
  assert.equal(guestResults.length, 3);
  assert.equal(gameResults[0].completed_at, Date.now());
  setTime(Date.now() + 3000);
  const postMatch = await action('stamp', third, { code, stampId: 'gg' });
  assert.equal(postMatch.status, 200);
  const after = await store.read(code, Date.now());
  assert.equal(after.expiresAt, settled.expiresAt);
  assert.deepEqual(after.room.duel, settled.room.duel);
  assert.deepEqual((await database.prepare('SELECT * FROM game_results').all()).results, gameResults);
  assert.deepEqual((await database.prepare('SELECT * FROM guest_game_results ORDER BY guest_id').all()).results, guestResults);
  assert.equal(roomOf(await host.action('room', { code })).stampUntil, finished.stampUntil);
  setTime(finished.stampUntil);
  assertError(await host.action('stamp', { code, stampId: 'gg' }), 409, 'stamp_closed');
});
