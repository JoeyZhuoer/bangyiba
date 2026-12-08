import assert from 'node:assert/strict';
import { createHash, randomUUID } from 'node:crypto';
import test from 'node:test';
import { openLocalD1 } from '../scripts/dev-d1.mjs';
import { backfillGuestResults } from '../server/guest-history.mjs';
import worker from '../server/index.mjs';
import { OnlineStore } from '../server/rooms.mjs';
import { testAccountMail } from './helpers/account-mail.mjs';

const origin = 'https://bangyiba.test';
const catalog = {
  '/data/characters.json': [{ id: 'character', band: 'mygo', instruments: ['guitar'], birthday: '01-01' }],
  '/data/songs.json': { catalog: [{ id: 'song', band: 'mygo' }] },
  '/data/published-tracks.json': {
    song: { drums: './audio/catalog/song-drums.webm', bass: './audio/catalog/song-bass.webm' },
  },
};

async function fixture(t) {
  const database = await openLocalD1(':memory:');
  t.after(() => database.close());
  const mail = testAccountMail();
  const env = {
    ...mail.env,
    DB: database,
    ASSETS: {
      fetch(request) {
        const data = catalog[new URL(request.url).pathname];
        return data ? Response.json(data) : new Response(null, { status: 404 });
      },
    },
  };

  async function call(path, { token, cookie, body, requestOrigin = origin } = {}) {
    const headers = new Headers();
    if (token) headers.set('Authorization', `Bearer ${token}`);
    if (cookie) headers.set('Cookie', cookie);
    const options = { headers };
    if (body) {
      headers.set('Content-Type', 'application/json');
      headers.set('Origin', requestOrigin);
      options.method = 'POST';
      options.body = JSON.stringify(body);
    }
    const response = await worker.fetch(new Request(`${origin}/api/${path}`, options), env);
    assert.equal(response.headers.get('cache-control'), 'no-store');
    return {
      status: response.status,
      data: await response.json(),
      cookie: response.headers.get('set-cookie')?.split(';')[0],
    };
  }

  async function verifiedRegistration(username) {
    const email = `${username.toLowerCase()}@example.test`;
    success(await call('account/send-code', { body: { email, purpose: 'register' } }));
    return { email, code: mail.codeFor(email), username, password: 'guest-test-password' };
  }

  return { database, call, verifiedRegistration };
}

function success(result, status = 200) {
  assert.equal(result.status, status, JSON.stringify(result.data));
  return result.data;
}

test('guest games become private account history and leaderboard results after registration exactly once', async t => {
  let now = 1700000000000;
  t.mock.method(Date, 'now', () => now);
  const { database, call, verifiedRegistration } = await fixture(t);
  const token = randomUUID();
  const otherGuest = randomUUID();
  const visitorId = createHash('sha256').update(token).digest('hex');
  const store = new OnlineStore(database);

  const settings = { mode: 'song', pool: 'mygo', difficulty: 'normal' };
  const noSession = await call('solo/start', { body: settings });
  assert.equal(noSession.status, 401);
  const invalidToken = await call('solo/start', { token: 'invalid', body: settings });
  assert.equal(invalidToken.status, 401);
  const foreignOrigin = await call('solo/start', { token, requestOrigin: 'https://other.example.test', body: settings });
  assert.equal(foreignOrigin.status, 403);

  async function solo(action, body) {
    return success(await call('solo/' + action, { token, body })).round;
  }
  const soloRound = await solo('start', settings);
  assert.equal(soloRound.answerId, null);
  await solo('guess', { roundId: soloRound.id, guessId: null, expectedGuesses: 0 });
  const soloWon = await solo('guess', { roundId: soloRound.id, guessId: 'song', expectedGuesses: 1 });
  assert.equal(soloWon.status, 'won');
  const pending = await solo('start', { ...settings, newRound: true, previousRoundId: soloRound.id });
  assert.notEqual(pending.id, soloRound.id);
  assert.equal(pending.status, 'playing');

  async function startOnline() {
    const { room: { code } } = success(await call('online/create', {
      token, body: { mode: 'character', bestOf: 1, pool: 'mygo' },
    }));
    success(await call('online/join', { token: otherGuest, body: { code } }));
    success(await call('online/start', { token, body: { code } }));
    const { room } = await store.read(code, now);
    return { code, id: room.resultId };
  }
  async function winOnline({ code }) {
    const { room } = success(await call('online/guess', {
      token, body: { code, roundNumber: 1, guessId: 'character' },
    }));
    assert.equal(room.status, 'finished');
    assert.equal(room.winnerId, room.selfId);
  }
  const settled = await startOnline();
  await winOnline(settled);
  const otherGuestId = createHash('sha256').update(otherGuest).digest('hex');
  const settledOpponent = () => database.prepare(`
    SELECT outcome, guesses, correct, detail FROM guest_game_results
    WHERE guest_id = ? AND play_type = 'online' AND match_id = ?
  `).bind(otherGuestId, settled.id).first();
  const originalOpponent = await settledOpponent();
  assert.equal(originalOpponent.outcome, 'loss');
  await database.prepare("DELETE FROM guest_game_results WHERE guest_id = ? AND play_type = 'online' AND match_id = ?")
    .bind(otherGuestId, settled.id).run();
  assert.equal(await settledOpponent(), null);
  assert.equal(await backfillGuestResults(database), 1);
  assert.equal(await backfillGuestResults(database), 0);
  assert.equal((await database.prepare('SELECT COUNT(*) AS total FROM game_results').first()).total, 0);
  now += 46 * 60_000;
  await store.cleanup(now);
  assert.equal(await database.prepare('SELECT code FROM online_rooms WHERE code = ?').bind(settled.code).first(), null);
  assert.deepEqual(await settledOpponent(), originalOpponent);
  const retained = await startOnline();
  await winOnline(retained);
  // Earlier versions have a finished room but no separate guest result row.
  const legacy = await database.prepare("DELETE FROM guest_game_results WHERE guest_id = ? AND play_type = 'online' AND match_id = ?")
    .bind(visitorId, retained.id).run();
  assert.equal(legacy.meta.changes, 1);
  const active = await startOnline();

  assert.equal((await call('account/history', { token })).status, 401);
  assert.deepEqual(success(await call('leaderboard')), { leaders: [] });
  const registration = await verifiedRegistration('GuestHistoryOwner');
  const wrongCode = registration.code === '000000' ? '000001' : '000000';
  const wrong = await call('account/register', { token, body: { ...registration, code: wrongCode } });
  assert.equal(wrong.status, 400);
  assert.equal(wrong.data.error, 'invalid_code');
  const blocked = await call('account/register', { token, body: registration, requestOrigin: 'https://other.example.test' });
  assert.equal(blocked.status, 403);
  assert.deepEqual(success(await call('leaderboard')), { leaders: [] });

  const concurrent = await verifiedRegistration('GuestHistoryConcurrent');
  const attempts = await Promise.all([registration, registration, concurrent]
    .map(body => call('account/register', { token, body })));
  const accepted = attempts.filter(result => result.status === 201);
  assert.equal(accepted.length, 2);
  assert.ok([400, 409].includes(attempts.find(result => result.status !== 201).status));
  const credited = accepted.find(result => result.data.importedGames === 3);
  const uncredited = accepted.find(result => result.data.importedGames === 0);
  assert.ok(credited && uncredited, JSON.stringify(accepted.map(result => result.data)));
  assert.deepEqual(success(await call('account/history', { cookie: uncredited.cookie })), { records: [] });
  const { cookie, data: { account } } = credited;
  assert.ok(cookie);
  assert.deepEqual(success(await call('account/session', { cookie })), { account });

  const { records } = success(await call('account/history', { cookie }));
  assert.deepEqual(new Set(records.map(record => record.id)), new Set([soloRound.id, settled.id, retained.id]));
  for (const { id, play } of records) {
    const { record, detail } = success(await call(`account/history-detail?play=${play}&id=${id}`, { cookie }));
    assert.deepEqual([record.outcome, record.guesses, record.correct], ['win', 1, 1]);
    assert.deepEqual(detail.rounds[0].guesses[0], play === 'solo' ? [null, 'song'] : ['character']);
  }
  const { categories } = success(await call('account/stats', { cookie }));
  const games = Object.fromEntries(categories.map(category => [category.play + '/' + category.mode, category.games]));
  assert.deepEqual(games, { 'solo/character': 0, 'solo/song': 1, 'solo/voice': 0,
    'online/character': 2, 'online/song': 0, 'online/voice': 0 });
  const { leaders } = success(await call('leaderboard'));
  assert.deepEqual(leaders.map(({ username, games, wins, guesses }) => [username, games, wins, guesses]),
    [[account.username, 3, 3, 3]]);

  const fresh = await verifiedRegistration('GuestHistorySecond');
  const second = await call('account/register', { token, body: fresh });
  assert.equal(success(second, 201).importedGames, 0);
  assert.deepEqual(success(await call('account/history', { cookie: second.cookie })), { records: [] });

  await winOnline(active);
  const late = success(await call(`account/history-detail?play=online&id=${active.id}`, { cookie }));
  assert.deepEqual([late.record.outcome, late.record.guesses, late.record.correct], ['win', 1, 1]);
  assert.deepEqual(late.detail.rounds[0].guesses[0], ['character']);
  assert.equal((await call('account/history', { token })).status, 401);
  assert.deepEqual(success(await call('account/history', { cookie: second.cookie })), { records: [] });
  assert.equal((await database.prepare('SELECT COUNT(*) AS total FROM game_results').first()).total, 4);
});

test('a signed-in player can claim their older guest games and correct both sides’ saved names', async t => {
  let now = 1700000000000;
  t.mock.method(Date, 'now', () => now);
  const { database, call, verifiedRegistration } = await fixture(t);
  async function existingAccount(username) {
    const body = await verifiedRegistration(username);
    const result = await call('account/register', { body });
    assert.deepEqual(success(result, 201), { account: { id: result.data.account.id, username } });
    return result;
  }
  const owner = await existingAccount('ExistingGuestOwner');
  const opponent = await existingAccount('ExistingGuestOpponent');
  const token = randomUUID();
  const guestId = createHash('sha256').update(token).digest('hex');
  const store = new OnlineStore(database);
  const { room: { code } } = success(await call('online/create', {
    token, body: { mode: 'character', bestOf: 1, pool: 'mygo' },
  }));
  success(await call('online/join', { cookie: opponent.cookie, body: { code } }));
  success(await call('online/start', { token, body: { code } }));
  const { room: final } = success(await call('online/guess', {
    token, body: { code, roundNumber: 1, guessId: 'character' },
  }));
  assert.equal(final.winnerId, final.selfId);
  const { room: { resultId } } = await store.read(code, now);
  const detailPath = `account/history-detail?play=online&id=${resultId}`;
  assert.deepEqual(success(await call('account/history', { cookie: owner.cookie })), { records: [] });
  const before = success(await call(detailPath, { cookie: opponent.cookie }));
  assert.deepEqual(before.detail.players.map(player => player.name), [null, opponent.data.account.username]);

  now += 46 * 60_000;
  await store.cleanup(now);
  assert.equal(await database.prepare('SELECT code FROM online_rooms WHERE code = ?').bind(code).first(), null);
  const claimPath = 'account/claim-guest';
  const unauthorized = await call(claimPath, { token, body: {} });
  assert.equal(unauthorized.status, 401);
  assert.equal(unauthorized.data.error, 'unauthorized');
  const foreignOrigin = await call(claimPath, { token, cookie: owner.cookie, body: {}, requestOrigin: 'https://other.example.test' });
  assert.equal(foreignOrigin.status, 403);
  const invalid = await call(claimPath, { token: 'invalid', cookie: owner.cookie, body: {} });
  assert.equal(invalid.status, 400);
  assert.equal(invalid.data.error, 'invalid_guest_token');

  const calls = await Promise.all([true, true].map(() => call(claimPath, { token, cookie: owner.cookie, body: {} })));
  const claimed = calls.map(result => success(result));
  assert.ok(claimed.every(result => result.claimed));
  assert.deepEqual(claimed.map(result => result.importedGames).sort(), [0, 1]);
  assert.deepEqual(success(await call(claimPath, { token, cookie: opponent.cookie, body: {} })), { claimed: false, importedGames: 0 });

  const winner = success(await call(detailPath, { cookie: owner.cookie }));
  const losing = success(await call(detailPath, { cookie: opponent.cookie }));
  assert.equal(winner.record.outcome, 'win');
  assert.deepEqual(losing.record, before.record);
  const names = [owner.data.account.username, opponent.data.account.username];
  assert.deepEqual(winner.detail.players.map(player => player.name), names);
  assert.deepEqual(losing.detail.players.map(player => player.name), names);
  assert.deepEqual(winner.detail.players.map(player => player.self), [true, false]);
  assert.deepEqual(losing.detail.players.map(player => player.self), [false, true]);
  assert.deepEqual(winner.detail.rounds, losing.detail.rounds);
  const publicDetail = JSON.stringify([winner, losing]);
  for (const privateValue of [token, guestId, owner.data.account.id, opponent.data.account.id]) {
    assert.equal(publicDetail.includes(privateValue), false);
  }
  assert.equal((await database.prepare('SELECT COUNT(*) AS total FROM game_results').first()).total, 2);
});
