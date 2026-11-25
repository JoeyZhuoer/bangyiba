import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { realpath } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import test from 'node:test';
import { openLocalD1 } from '../scripts/dev-d1.mjs';
import { localAssetBinding } from '../scripts/dev-server.mjs';
import online from '../server/index.mjs';

const origin = 'https://bangyiba.test';
const characterSettings = { mode: 'character', bestOf: 1 };
const assetDirectory = await realpath(fileURLToPath(new URL('../dist/', import.meta.url)));

async function fixture(t) {
  const database = await openLocalD1(':memory:');
  t.after(() => database.close());
  const assets = localAssetBinding(assetDirectory);
  const env = {
    DB: database,
    ASSETS: {
      fetch(request) {
        if (new URL(request.url).pathname === '/data/published-tracks.json') return Response.json({});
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

  return { action, count, database, env };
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
