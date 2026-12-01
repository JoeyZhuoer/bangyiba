import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { openLocalD1 } from '../scripts/dev-d1.mjs';
import { localAssetBinding } from '../scripts/dev-server.mjs';
import worker from '../server/index.mjs';
import { testAccountMail } from './helpers/account-mail.mjs';

const origin = 'https://bangyiba.test';
const assetDirectory = fileURLToPath(new URL('../dist/', import.meta.url));
const roomSettings = { mode: 'character', bestOf: 1, playerCount: 2 };

async function fixture(t) {
  const db = await openLocalD1();
  t.after(() => db.close());
  const mail = testAccountMail();
  const env = { DB: db, ASSETS: localAssetBinding(assetDirectory), ...mail.env };

  async function call(path, { cookie, body, from = origin } = {}) {
    const headers = new Headers();
    if (cookie) headers.set('Cookie', cookie);
    if (body !== undefined) {
      headers.set('Origin', from);
      headers.set('Content-Type', 'application/json');
    }
    const response = await worker.fetch(new Request(`${origin}/api/${path}`, {
      headers, method: body === undefined ? 'GET' : 'POST',
      body: body === undefined ? undefined : JSON.stringify(body),
    }), env);
    assert.ok(response.headers.get('cache-control')?.split(',').some(value => value.trim() === 'no-store'));
    return { status: response.status, data: await response.json(), cookie: response.headers.get('set-cookie')?.split(';')[0] };
  }

  async function register(username) {
    const email = `${username.toLowerCase()}@example.test`;
    const password = 'social-test-password';
    success(await call('account/send-code', { body: { email, purpose: 'register' } }));
    const response = await call('account/register', { body: { username, email, password, code: mail.codeFor(email) } });
    const { account } = success(response, 201);
    const { cookie } = response;
    assert.ok(cookie);
    return { account, call: (path, body, options) => call(path, { cookie, body, ...options }) };
  }

  return { call, register };
}

function success(result, status = 200) {
  assert.equal(result.status, status, JSON.stringify(result.data));
  return result.data;
}

function failure(result, status, error) {
  assert.equal(result.status, status, JSON.stringify(result.data));
  assert.deepEqual(result.data, { error });
}

async function befriend(sender, recipient) {
  const requested = await sender.call('social/request', { accountId: recipient.account.id });
  assert.deepEqual(success(requested), { relationship: 'outgoing' });
  const accepted = await recipient.call('social/respond', { accountId: sender.account.id, accept: true });
  assert.deepEqual(success(accepted), { relationship: 'friend' });
}

test('signed-in players search usernames, manage targeted requests and see friend activity', async t => {
  let now = Date.now();
  t.mock.method(Date, 'now', () => now);
  const { call, register } = await fixture(t);
  const sender = await register('SocialSender');
  const recipient = await register('SocialTarget');
  const stranger = await register('SocialStranger');
  failure(await call('social/search?q=SocialTarget'), 401, 'unauthorized');
  failure(await call('social/friends'), 401, 'unauthorized');
  failure(await sender.call('social/request', { accountId: recipient.account.id }, { from: 'https://other.example.test' }),
    403, 'invalid_origin');

  assert.deepEqual(success(await sender.call('social/search?q=%20sOcIaLtArGeT%20')), {
    users: [{ ...recipient.account, relationship: 'none' }],
  });
  assert.deepEqual(success(await sender.call('social/search?q=SocialSender')), { users: [] });
  failure(await sender.call('social/request', { accountId: sender.account.id }), 400, 'invalid_account_id');
  const request = { accountId: recipient.account.id };
  assert.deepEqual(success(await sender.call('social/request', request)), { relationship: 'outgoing' });
  assert.deepEqual(success(await sender.call('social/request', request)), { relationship: 'outgoing' });
  failure(await stranger.call('social/respond', { accountId: sender.account.id, accept: true }), 404, 'friend_request_not_found');
  assert.deepEqual(success(await recipient.call('social/friends')), {
    friends: [], incoming: [sender.account], outgoing: [],
  });
  assert.deepEqual(success(await sender.call('social/search?q=SocialTarget')), {
    users: [{ ...recipient.account, relationship: 'outgoing' }],
  });
  assert.deepEqual(success(await recipient.call('social/respond', { accountId: sender.account.id, accept: false })), {
    relationship: 'none',
  });
  await befriend(sender, recipient);

  const state = async online => assert.deepEqual(success(await sender.call('social/friends')), {
    friends: [{ ...recipient.account, online }], incoming: [], outgoing: [],
  });
  await state(false);
  success(await recipient.call('presence/heartbeat', { browserId: randomUUID() }));
  await state(true);
  now += 120_001;
  await state(false);
});

test('an invitation is private and accepting it joins the original online room once', async t => {
  const { register } = await fixture(t);
  const host = await register('InviteHost');
  const guest = await register('InviteGuest');
  const outsider = await register('InviteOutsider');
  await befriend(host, guest);
  const { room: { code } } = success(await host.call('online/create', roomSettings));
  failure(await host.call('social/invite', { friendId: outsider.account.id, roomCode: code }), 403, 'not_friends');

  const request = { friendId: guest.account.id, roomCode: code };
  const invitation = success(await host.call('social/invite', request));
  assert.deepEqual(success(await host.call('social/invite', request)), invitation);
  assert.deepEqual(success(await guest.call('social/invitations')), {
    invitations: [{ ...invitation, from: host.account, roomCode: code }],
  });
  assert.deepEqual(success(await outsider.call('social/invitations')), { invitations: [] });
  const accept = { inviteId: invitation.id, accept: true };
  failure(await outsider.call('social/invitation-response', accept), 404, 'invite_not_found');

  const attempts = await Promise.all([guest.call('social/invitation-response', accept), guest.call('social/invitation-response', accept)]);
  const admitted = attempts.filter(attempt => attempt.status === 200);
  assert.equal(admitted.length, 1, JSON.stringify(attempts));
  assert.deepEqual(admitted[0].data, { roomCode: code });
  const { room } = success(await guest.call('online/room', { code }));
  assert.equal(room.selfId, 'account:' + guest.account.id);
  assert.deepEqual(room.players.map(player => player.id), ['account:' + host.account.id, room.selfId]);
  assert.deepEqual(success(await guest.call('social/invitations')), { invitations: [] });
});

test('expired and declined room invitations cannot be accepted', async t => {
  let now = Date.now();
  t.mock.method(Date, 'now', () => now);
  const { register } = await fixture(t);
  const host = await register('StaleHost');
  const guest = await register('StaleGuest');
  await befriend(host, guest);
  const { room: { code } } = success(await host.call('online/create', roomSettings));
  const invite = { friendId: guest.account.id, roomCode: code };
  const first = success(await host.call('social/invite', invite));
  assert.deepEqual(success(await guest.call('social/invitation-response', { inviteId: first.id, accept: false })), {
    roomCode: null,
  });
  failure(await guest.call('social/invitation-response', { inviteId: first.id, accept: true }), 404, 'invite_not_found');
  const stale = success(await host.call('social/invite', invite));
  now = stale.expiresAt + 1;
  assert.deepEqual(success(await guest.call('social/invitations')), { invitations: [] });
  failure(await guest.call('social/invitation-response', { inviteId: stale.id, accept: true }), 404, 'invite_not_found');
});

test('accepting an invitation cannot overfill a room that has gained another player', async t => {
  const { register } = await fixture(t);
  const host = await register('CapacityHost');
  const guest = await register('CapacityGuest');
  const other = await register('CapacityOther');
  await befriend(host, guest);
  const { room: { code } } = success(await host.call('online/create', roomSettings));
  const { id } = success(await host.call('social/invite', { friendId: guest.account.id, roomCode: code }));
  success(await other.call('online/join', { code }));
  failure(await guest.call('social/invitation-response', { inviteId: id, accept: true }), 409, 'room_full');
  const { room } = success(await host.call('online/room', { code }));
  assert.deepEqual(room.players.map(player => player.id), ['account:' + host.account.id, 'account:' + other.account.id]);
});
