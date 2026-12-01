import assert from 'node:assert/strict';
import { createHash, randomUUID } from 'node:crypto';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { openLocalD1 } from '../scripts/dev-d1.mjs';
import { localAssetBinding } from '../scripts/dev-server.mjs';
import worker from '../server/index.mjs';
import { testAccountMail } from './helpers/account-mail.mjs';

const origin = 'https://bangyiba.test';
const password = 'presence-test-password';

async function fixture(t) {
  const db = await openLocalD1(':memory:');
  t.after(() => db.close());
  const mail = testAccountMail();
  const assets = localAssetBinding(fileURLToPath(new URL('../dist/', import.meta.url)));
  const env = { DB: db, ...mail.env, ASSETS: {
    fetch(request) {
      if (new URL(request.url).pathname === '/data/published-tracks.json') {
        return Response.json({ mayoiuta: { drums: './audio/catalog/mayoiuta-drums.webm' } });
      }
      return assets.fetch(request);
    },
  } };

  async function call(path, { body, cookie, from = origin, guestToken } = {}) {
    const headers = new Headers();
    if (body !== undefined) {
      headers.set('Origin', from);
      headers.set('Content-Type', 'application/json');
    }
    if (cookie) headers.set('Cookie', cookie);
    if (guestToken) headers.set('Authorization', `Bearer ${guestToken}`);
    const request = new Request(`${origin}/api/${path}`, {
      method: body === undefined ? 'GET' : 'POST',
      headers,
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    const response = await worker.fetch(request, env);
    assert.ok(response.headers.get('cache-control')?.split(',').some(value => value.trim() === 'no-store'));
    const setCookie = response.headers.get('set-cookie');
    return { status: response.status, data: await response.json(), cookie: setCookie?.split(';')[0] };
  }

  async function register(username, email) {
    const sent = await call('account/send-code', { body: { purpose: 'register', email } });
    assert.equal(sent.status, 200);
    const result = await call('account/register', { body: { username, email, password, code: mail.codeFor(email) } });
    assert.equal(result.status, 201, JSON.stringify(result.data));
    assert.ok(result.cookie);
    return { ...result.data, cookie: result.cookie };
  }

  async function bindAdmin(account) {
    await db.prepare('INSERT INTO presence_admin (singleton, account_id) VALUES (1, ?)').bind(account.id).run();
  }

  return { db, call, register, bindAdmin };
}

async function beat(call, browserId, cookie, online, canViewUsers = false, guestToken, solo) {
  const response = await call('presence/heartbeat', { body: { browserId, solo }, cookie, guestToken });
  assert.equal(response.status, 200, JSON.stringify(response.data));
  assert.deepEqual(response.data, { online, canViewUsers });
}

function browsing(user) {
  return { ...user, status: 'browsing', settings: null };
}

test('presence counts distinct guest browsers and validates heartbeat input and origin', async t => {
  const { call } = await fixture(t);
  const first = randomUUID();
  await beat(call, first, undefined, 1);
  await beat(call, first.toUpperCase(), undefined, 1);
  await beat(call, randomUUID(), undefined, 2);

  const invalid = await call('presence/heartbeat', { body: { browserId: 'not-a-uuid' } });
  assert.equal(invalid.status, 400);
  assert.deepEqual(invalid.data, { error: 'invalid_browser_id' });
  const crossSite = await call('presence/heartbeat', {
    body: { browserId: randomUUID() }, from: 'https://other.example.test',
  });
  assert.equal(crossSite.status, 403);
  await beat(call, first, undefined, 2);
});

test('signing in replaces guest presence and separate sessions of one account count once', async t => {
  const { call, register, bindAdmin } = await fixture(t);
  const first = randomUUID();
  await beat(call, first, undefined, 1);
  await beat(call, randomUUID(), undefined, 2);

  const owner = await register('PresencePlayer', 'presence-player@example.test');
  await beat(call, first, owner.cookie, 2);
  const second = randomUUID();
  await beat(call, second, undefined, 3);
  const secondSession = await call('account/login', { body: { identifier: owner.account.username, password } });
  assert.equal(secondSession.status, 200);
  assert.deepEqual(secondSession.data.account, owner.account);
  assert.ok(secondSession.cookie);
  assert.notEqual(secondSession.cookie, owner.cookie);
  await beat(call, second, secondSession.cookie, 2);

  await bindAdmin(owner.account);
  const list = await call('presence/users', { cookie: owner.cookie });
  assert.equal(list.status, 200);
  assert.equal(list.data.online, 2);
  assert.deepEqual(list.data.users.filter(user => user.username !== null), [browsing(owner.account)]);
});

test('presence excludes heartbeats older than two minutes', async t => {
  let now = Date.now();
  t.mock.method(Date, 'now', () => now);
  const { call, register, bindAdmin } = await fixture(t);
  const admin = await register('木头', 'presence-admin@example.test');
  await bindAdmin(admin.account);
  await beat(call, randomUUID(), undefined, 1);
  now += 60_000;
  await beat(call, randomUUID(), admin.cookie, 2, true);
  now += 60_001;

  const list = await call('presence/users', { cookie: admin.cookie });
  assert.equal(list.status, 200);
  assert.deepEqual(list.data, { online: 1, users: [browsing(admin.account)] });
  await beat(call, randomUUID(), undefined, 2);
});

test('only the bound account can list online identities and the list contains no credentials', async t => {
  const { db, call, register, bindAdmin } = await fixture(t);
  const admin = await register('木头', 'presence-original@example.test');
  const adminBrowser = randomUUID();

  await beat(call, adminBrowser, admin.cookie, 1);
  assert.equal((await call('presence/users', { cookie: admin.cookie })).status, 403);
  await bindAdmin(admin.account);
  await db.prepare('UPDATE accounts SET username = ?, username_key = ? WHERE id = ?')
    .bind('RenamedAdmin', 'renamedadmin', admin.account.id).run();

  const impersonator = await register('木头', 'presence-impersonator@example.test');
  await beat(call, adminBrowser, admin.cookie, 1, true);
  await beat(call, randomUUID(), impersonator.cookie, 2);
  await beat(call, randomUUID(), undefined, 3);
  await beat(call, randomUUID(), undefined, 4);

  const spoofPath = `presence/users?accountId=${admin.account.id}&username=${encodeURIComponent('木头')}`;
  assert.equal((await call(spoofPath)).status, 401);
  assert.equal((await call(spoofPath, { cookie: impersonator.cookie })).status, 403);

  const list = await call('presence/users', { cookie: admin.cookie });
  assert.equal(list.status, 200);
  assert.equal(list.cookie, undefined);
  assert.deepEqual(Object.keys(list.data).sort(), ['online', 'users']);
  assert.equal(list.data.online, 4);
  assert.equal(list.data.users.length, 4);
  const guests = list.data.users.filter(user => user.username === null);
  assert.equal(new Set(guests.map(user => user.id)).size, 2);
  for (const guest of guests) {
    assert.match(guest.id, /^guest:[a-f0-9]{64}$/);
    assert.deepEqual(guest, browsing({ id: guest.id, username: null }));
  }
  assert.deepEqual(list.data.users.find(user => user.id === admin.account.id),
    browsing({ id: admin.account.id, username: 'RenamedAdmin' }));
  assert.deepEqual(list.data.users.find(user => user.id === impersonator.account.id), browsing(impersonator.account));
});

test('admin presence reads live room and matching settings for guests and accounts', async t => {
  let now = Date.now();
  t.mock.method(Date, 'now', () => now);
  const { db, call, register, bindAdmin } = await fixture(t);
  const admin = await register('木头', 'activity-admin@example.test');
  const host = await register('ActivityHost', 'activity-host@example.test');
  await bindAdmin(admin.account);
  await beat(call, randomUUID(), admin.cookie, 1, true);
  await beat(call, randomUUID(), host.cookie, 2);
  const guestBrowser = randomUUID();
  const guestToken = randomUUID();
  const guestPlayerId = createHash('sha256').update(guestToken).digest('hex');
  await beat(call, guestBrowser, undefined, 3, false, guestToken);

  async function roster() {
    const list = await call('presence/users', { cookie: admin.cookie });
    assert.equal(list.status, 200);
    assert.equal(list.data.online, 3);
    const { users } = list.data;
    return { hostRow: users.find(user => user.id === host.account.id), guestRow: users.find(user => user.username === null) };
  }

  const songSettings = { mode: 'song', bestOf: 5, pool: 'roselia+mygo', playerCount: 4, difficulty: 'normal' };
  const queued = await call('online/queue', { guestToken, body: songSettings });
  assert.deepEqual(queued.data, { queued: true });
  const matching = (await roster()).guestRow;
  const guestIdentity = { id: matching.id, username: null };
  assert.notEqual(matching.id, 'guest:' + guestPlayerId);
  assert.deepEqual(matching, { ...guestIdentity, status: 'matching', settings: songSettings });

  now += 25_001;
  assert.deepEqual((await roster()).guestRow, browsing(guestIdentity));
  const legacySettings = { mode: 'character', bestOf: 1, pool: 'all', playerCount: 2 };
  const legacyQueue = await call('online/queue', { guestToken, body: { mode: 'character', bestOf: 1 } });
  assert.deepEqual(legacyQueue.data, { queued: true });
  assert.deepEqual((await roster()).guestRow, { ...guestIdentity, status: 'matching', settings: legacySettings });

  const roomSettings = { mode: 'character', bestOf: 1, pool: 'roselia+mygo', playerCount: 2 };
  const created = await call('online/create', { cookie: host.cookie, body: roomSettings });
  assert.equal(created.status, 200, JSON.stringify(created.data));
  const { code } = created.data.room;
  assert.deepEqual((await roster()).hostRow, { ...host.account, status: 'waiting', settings: { ...roomSettings, joined: 1 } });
  assert.equal((await call('online/join', { guestToken, body: { code } })).status, 200);
  assert.deepEqual((await roster()).guestRow, { ...guestIdentity, status: 'waiting', settings: { ...roomSettings, joined: 2 } });
  assert.equal((await call('online/start', { cookie: host.cookie, body: { code } })).status, 200);
  const playing = await roster();
  assert.deepEqual(playing, {
    hostRow: { ...host.account, status: 'playing', settings: roomSettings },
    guestRow: { ...guestIdentity, status: 'playing', settings: roomSettings },
  });
  const forbidden = await call('presence/users', { cookie: host.cookie });
  assert.deepEqual(forbidden.data, { error: 'forbidden' });
  const serialized = JSON.stringify(playing);
  for (const secret of [code, guestToken, guestPlayerId, 'answerId', 'activity-host@example.test']) {
    assert.ok(!serialized.includes(secret));
  }

  assert.equal((await call('online/leave', { guestToken, body: { code } })).status, 200);
  assert.deepEqual(await roster(), { hostRow: browsing(host.account), guestRow: browsing(guestIdentity) });

  assert.equal((await call('online/create', { guestToken, body: roomSettings })).status, 200);
  assert.equal((await roster()).guestRow.status, 'waiting');
  await db.prepare('UPDATE online_rooms SET expires_at = ? WHERE code IN (SELECT room_code FROM online_members WHERE player_id = ?)')
    .bind(now, guestPlayerId).run();
  assert.deepEqual((await roster()).guestRow, browsing(guestIdentity));
  await beat(call, guestBrowser, host.cookie, 2, false, guestToken);
  assert.equal(await db.prepare('SELECT COUNT(*) AS linked FROM online_presence WHERE guest_id = ?')
    .bind(guestPlayerId).first('linked'), 0);
});

test('admin presence reports current solo play for accounts and guests and prioritizes online activity', async t => {
  const { call, register, bindAdmin } = await fixture(t);
  const admin = await register('木头', 'solo-presence-admin@example.test');
  const player = await register('SoloPlayer', 'solo-presence-player@example.test');
  await bindAdmin(admin.account);
  await beat(call, randomUUID(), admin.cookie, 1, true);
  const browser = randomUUID();
  const guestBrowser = randomUUID();
  const guestToken = randomUUID();
  const song = { mode: 'song', pool: 'roselia+mygo', difficulty: 'normal' };
  const character = { mode: 'character', pool: 'all' };
  await beat(call, browser, player.cookie, 2, false, undefined, {
    ...song, pool: 'mygo+roselia', answerId: 'never-include-the-answer',
  });
  await beat(call, randomUUID(), player.cookie, 2);
  await beat(call, guestBrowser, undefined, 3, false, guestToken, character);

  async function roster() {
    const response = await call('presence/users', { cookie: admin.cookie });
    assert.equal(response.status, 200);
    assert.equal(response.data.online, 3);
    return {
      account: response.data.users.find(user => user.id === player.account.id),
      guest: response.data.users.find(user => user.username === null),
    };
  }

  const initial = await roster();
  const guest = { id: initial.guest.id, username: null };
  assert.deepEqual(initial, {
    account: { ...player.account, status: 'solo', settings: song },
    guest: { ...guest, status: 'solo', settings: character },
  });
  const invalid = await call('presence/heartbeat', { cookie: player.cookie, body: {
    browserId: browser, solo: { ...song, difficulty: 'expert' },
  } });
  assert.deepEqual(invalid.data, { error: 'invalid_activity' });
  assert.equal(invalid.status, 400);
  assert.deepEqual(await roster(), initial);

  const settings = { mode: 'character', bestOf: 1, pool: 'all', playerCount: 2 };
  const queue = await call('online/queue', { guestToken, body: settings });
  assert.deepEqual(queue.data, { queued: true });
  assert.deepEqual((await roster()).guest, { ...guest, status: 'matching', settings });
  const created = await call('online/create', { cookie: player.cookie, body: settings });
  assert.equal(created.status, 200);
  const { code } = created.data.room;
  assert.deepEqual((await roster()).account, {
    ...player.account, status: 'waiting', settings: { ...settings, joined: 1 },
  });
  assert.equal((await call('online/join', { guestToken, body: { code } })).status, 200);
  assert.equal((await call('online/start', { cookie: player.cookie, body: { code } })).status, 200);
  assert.deepEqual(await roster(), {
    account: { ...player.account, status: 'playing', settings },
    guest: { ...guest, status: 'playing', settings },
  });

  assert.equal((await call('online/leave', { guestToken, body: { code } })).status, 200);
  assert.deepEqual(await roster(), initial);
  await beat(call, browser, player.cookie, 3, false, undefined, null);
  await beat(call, guestBrowser, undefined, 3, false, guestToken);
  assert.deepEqual(await roster(), { account: browsing(player.account), guest: browsing(guest) });
});
