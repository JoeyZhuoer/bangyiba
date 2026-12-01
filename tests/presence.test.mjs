import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import test from 'node:test';
import { openLocalD1 } from '../scripts/dev-d1.mjs';
import worker from '../server/index.mjs';
import { testAccountMail } from './helpers/account-mail.mjs';

const origin = 'https://bangyiba.test';
const password = 'presence-test-password';

async function fixture(t) {
  const db = await openLocalD1(':memory:');
  t.after(() => db.close());
  const mail = testAccountMail();
  const env = { DB: db, ...mail.env };

  async function call(path, { body, cookie, from = origin } = {}) {
    const headers = new Headers();
    if (body !== undefined) {
      headers.set('Origin', from);
      headers.set('Content-Type', 'application/json');
    }
    if (cookie) headers.set('Cookie', cookie);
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

async function beat(call, browserId, cookie, online, canViewUsers = false) {
  const response = await call('presence/heartbeat', { body: { browserId }, cookie });
  assert.equal(response.status, 200, JSON.stringify(response.data));
  assert.deepEqual(response.data, { online, canViewUsers });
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
  assert.deepEqual(list.data.users.filter(user => user.username !== null), [owner.account]);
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
  assert.deepEqual(list.data, { online: 1, users: [admin.account] });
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
    assert.deepEqual(guest, { id: guest.id, username: null });
  }
  assert.deepEqual(list.data.users.find(user => user.id === admin.account.id), {
    id: admin.account.id, username: 'RenamedAdmin',
  });
  assert.deepEqual(list.data.users.find(user => user.id === impersonator.account.id), impersonator.account);
});
