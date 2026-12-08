import assert from 'node:assert/strict';
import { pbkdf2Sync, randomUUID } from 'node:crypto';
import test from 'node:test';
import { openLocalD1 } from '../scripts/dev-d1.mjs';
import { accountFor } from '../server/accounts.mjs';
import worker from '../server/index.mjs';
import { OnlineStore } from '../server/rooms.mjs';
import { testAccountMail } from './helpers/account-mail.mjs';

const origin = 'https://bangyiba.test';
const password = 'My-unique-time-2026';

async function fixture(t, options) {
  const db = await openLocalD1(':memory:');
  t.after(() => db.close());
  const mail = testAccountMail(options);
  const env = { DB: db, ...mail.env };

  async function call(path, { body, cookie, from = origin, ctx } = {}) {
    const method = body === undefined ? 'GET' : 'POST';
    const headers = new Headers();
    if (method === 'POST') {
      headers.set('Origin', from);
      headers.set('Content-Type', 'application/json');
    }
    if (cookie) headers.set('Cookie', cookie);
    const request = new Request(origin + '/api/' + path, {
      method, headers, body: body === undefined ? undefined : JSON.stringify(body),
    });
    const response = await worker.fetch(request, env, ctx);
    const setCookie = response.headers.get('Set-Cookie');
    assert.equal(response.headers.get('cache-control'), 'no-store');
    return { status: response.status, data: await response.json(), setCookie, cookie: setCookie?.split(';')[0] };
  }

  async function register(username, email = `${username.toLowerCase()}@example.test`) {
    const sent = await call('account/send-code', { body: { purpose: 'register', email } });
    assert.deepEqual(sent.data, { sent: true });
    const result = await call('account/register', { body: { username, email, password, code: mail.codeFor(email) } });
    assert.equal(result.status, 201, JSON.stringify(result.data));
    return result;
  }

  async function legacyAccount(username) {
    const account = { id: randomUUID(), username };
    const salt = 'a'.repeat(32);
    const hex = pbkdf2Sync(password, Buffer.from(salt, 'hex'), 100_000, 32, 'sha512').toString('hex');
    const digest = `pbkdf2-sha512-100000$${salt}$${hex}`;
    await db.prepare('INSERT INTO accounts (id, username, username_key, password_digest, created_at) VALUES (?, ?, ?, ?, ?)')
      .bind(account.id, username, username.toLowerCase(), digest, Date.now()).run();
    const login = await call('account/login', { body: { username, password } });
    assert.deepEqual(login.data, { account });
    return { account, cookie: login.cookie };
  }

  return { db, env, mail, call, register, legacyAccount };
}

function moveTime(t) {
  let now = Date.now();
  t.mock.method(Date, 'now', () => now);
  return elapsed => { now += elapsed; };
}

function differentCode(code) {
  return (String((Number(code[0]) + 1) % 10) + code.slice(1));
}

function assertError(response, status, error) {
  assert.equal(response.status, status, JSON.stringify(response.data));
  if (error) assert.deepEqual(response.data, { error });
}

test('verified registration is one-time, canonicalizes account details, and allows secure username or email login', async t => {
  const { db, mail, call } = await fixture(t);
  const email = 'band@example.test';
  const input = { username: '  Ｂａｎｄ  ', email: '  BAND@Example.Test  ', password };
  const codeRequest = { purpose: 'register', email: input.email, language: 'en' };
  const crossSite = await call('account/send-code', { body: codeRequest, from: 'https://elsewhere.test' });
  assert.equal(crossSite.status, 403);
  assert.deepEqual(crossSite.data, { error: 'forbidden_origin' });
  assert.equal(mail.messages.length, 0);
  assertError(await call('account/register', { body: input }), 400, 'invalid_code');
  const sent = await call('account/send-code', { body: codeRequest });
  assert.equal(sent.status, 200);
  assert.deepEqual(sent.data, { sent: true });
  assert.equal(mail.messages[0].to, email);
  assert.equal(mail.messages[0].subject, 'Your Bangyiba sign-up code');
  const code = mail.codeFor(email);
  assertError(await call('account/register', { body: { ...input, code }, from: 'https://elsewhere.test' }), 403, 'forbidden_origin');
  assertError(await call('account/register', { body: { ...input, code: differentCode(code) } }), 400, 'invalid_code');
  const attempts = await Promise.all(['  Ｂａｎｄ  ', 'other'].map(username => call('account/register', {
    body: { ...input, username, code },
  })));
  assert.equal(attempts.filter(attempt => attempt.status === 201).length, 1);
  const registered = attempts.find(attempt => attempt.status === 201);
  assert.ok([400, 409].includes(attempts.find(attempt => attempt !== registered).status));
  assert.equal(await db.prepare('SELECT COUNT(*) AS n FROM accounts').first('n'), 1);
  assert.match(registered.setCookie, /^__Host-bangyiba_session=[a-f0-9]{64}; Path=\//);
  assert.match(registered.setCookie, /; HttpOnly; SameSite=Lax; Secure$/);
  const { account } = registered.data;
  assert.deepEqual(Object.keys(account).sort(), ['id', 'username']);
  assert.equal(account.username, registered === attempts[0] ? 'Band' : 'other');
  const stored = await db.prepare('SELECT password_digest, email FROM accounts WHERE id = ?').bind(account.id).first();
  assert.equal(stored.email, email);
  assert.match(stored.password_digest, /^pbkdf2-sha512-100000\$[a-f0-9]{32}\$[a-f0-9]{64}$/);
  const token = await db.prepare('SELECT token_hash FROM account_sessions').first('token_hash');
  assert.notEqual(token, registered.cookie.split('=')[1]);
  assert.deepEqual(await accountFor(new Request(origin, { headers: { Cookie: registered.cookie } }), db), account);
  assert.deepEqual((await call('account/login-options')).data, { emailEnabled: true, email: null });
  assert.deepEqual((await call('account/login-options', { cookie: registered.cookie })).data, { emailEnabled: true, email });

  const wrong = await call('account/login', { body: { identifier: email, password: 'not-the-password' } });
  assert.equal(wrong.status, 401);
  assert.deepEqual(wrong.data, { error: 'invalid_credentials' });
  const signedIn = await call('account/login', { body: { identifier: input.email, password }, cookie: registered.cookie });
  assert.deepEqual(signedIn.data, { account });
  assert.notEqual(signedIn.cookie, registered.cookie);
  assert.deepEqual((await call('account/session', { cookie: registered.cookie })).data, { account: null });
  const logout = await call('account/logout', { body: {}, cookie: signedIn.cookie });
  assert.deepEqual(logout.data, { account: null });
  assert.match(logout.setCookie, /Max-Age=0/);
  assert.equal((await call('account/stats', { cookie: signedIn.cookie })).status, 401);
  const byUsername = await call('account/login', { body: { username: account.username.toUpperCase(), password } });
  assert.deepEqual(byUsername.data, { account });
});

test('login attempts are bounded and expire', async t => {
  const { db, call, register } = await fixture(t);
  const username = 'Kit';
  await register(username);
  const wrong = await Promise.all(Array.from({ length: 9 }, () => call('account/login', {
    body: { username, password: 'not-the-password' },
  })));
  assert.equal(wrong.filter(result => result.status === 401).length, 8);
  assert.equal(wrong.filter(result => result.status === 429).length, 1);
  assert.deepEqual((await call('account/login', { body: { username, password } })).data, { error: 'rate_limited' });
  await db.prepare('UPDATE account_attempts SET reset_at = ?').bind(Date.now() - 1).run();
  assert.equal((await call('account/login', { body: { username, password } })).status, 200);
});

test('verification codes are address and purpose bound, rate-limited, expire, and stop accepting guesses', async t => {
  const advance = moveTime(t);
  const { db, mail, call } = await fixture(t);
  const email = 'code@example.test';
  const input = { username: 'CodeUser', email, password };
  assertError(await call('account/send-code', { body: { purpose: 'register', email: 'not-an-email' } }), 400, 'invalid_email');
  assertError(await call('account/send-code', { body: { purpose: 'anything', email } }), 400, 'invalid_purpose');
  const send = () => call('account/send-code', { body: { purpose: 'register', email } });
  assert.equal((await send()).status, 200);
  const code = mail.codeFor(email);
  assertError(await send(), 429, 'rate_limited');
  assert.equal(mail.messages.length, 1);
  assertError(await call('account/register', { body: { ...input, email: 'other@example.test', code } }), 400, 'invalid_code');
  assertError(await call('account/reset-password', { body: { email, code, password } }), 400, 'invalid_code');
  for (let attempt = 0; attempt < 5; attempt += 1) {
    assertError(await call('account/register', { body: { ...input, code: differentCode(code) } }), 400, 'invalid_code');
  }
  assertError(await call('account/register', { body: { ...input, code } }), 400, 'invalid_code');
  advance(60_001);
  assert.equal((await send()).status, 200);
  const fresh = mail.codeFor(email);
  advance(10 * 60_000 + 1);
  assertError(await call('account/register', { body: { ...input, code: fresh } }), 400, 'invalid_code');
  assert.equal(await db.prepare('SELECT COUNT(*) AS n FROM accounts').first('n'), 0);
});

test('password recovery is private and revokes every prior session after the one-time reset', async t => {
  const advance = moveTime(t);
  const { call, register, mail } = await fixture(t);
  const email = 'recover@example.test';
  const first = await register('Recover', email);
  const second = await call('account/login', { body: { identifier: email, password } });
  assert.equal(second.status, 200);
  assert.notEqual(second.cookie, first.cookie);
  for (const cookie of [first.cookie, second.cookie]) {
    assert.deepEqual((await call('account/session', { cookie })).data, first.data);
  }

  advance(60_001);
  const jobs = [];
  const ctx = { waitUntil(job) { jobs.push(job); } };
  const unknown = await call('account/send-code', { body: { email: 'unknown@example.test', purpose: 'reset' }, ctx });
  await Promise.all(jobs);
  assert.equal(mail.messages.length, 1);
  const known = await call('account/send-code', { body: { email, purpose: 'reset' }, ctx });
  assert.deepEqual(known.data, { sent: true });
  assert.deepEqual(unknown, known);
  await Promise.all(jobs);
  assert.equal(mail.messages.length, 2);
  const newPassword = 'my-new-fixture-password';
  const resetInput = { email, code: mail.codeFor(email), password: newPassword };
  const reset = await call('account/reset-password', { body: resetInput, cookie: first.cookie });
  assert.equal(reset.status, 200);
  assert.deepEqual(reset.data, { reset: true });
  assert.match(reset.setCookie, /Max-Age=0/);
  assertError(await call('account/reset-password', { body: resetInput }), 400, 'invalid_code');
  for (const cookie of [first.cookie, second.cookie]) {
    assert.deepEqual((await call('account/session', { cookie })).data, { account: null });
  }
  assertError(await call('account/login', { body: { identifier: email, password } }), 401, 'invalid_credentials');
  assert.deepEqual((await call('account/login', { body: { identifier: email, password: newPassword } })).data, first.data);
});

test('a signed-in legacy account can verify a new email without replacing its identity or scores', async t => {
  const { db, call, legacyAccount, mail } = await fixture(t);
  const owner = await legacyAccount('SavedPlayer');
  const other = await legacyAccount('OtherPlayer');
  assert.deepEqual((await call('account/login-options', { cookie: owner.cookie })).data, { emailEnabled: true, email: null });
  await db.prepare(`
    INSERT INTO game_results (account_id, match_id, play_type, quiz_mode, outcome, guesses, correct, completed_at)
    VALUES (?, 'past-win', 'solo', 'character', 'win', 2, 1, 1)
  `).bind(owner.account.id).run();

  const email = 'legacy@example.test';
  const send = { purpose: 'link', email };
  assertError(await call('account/send-code', { body: send }), 401, 'unauthorized');
  assert.equal((await call('account/send-code', { body: send, cookie: owner.cookie })).status, 200);
  const link = { email, code: mail.codeFor(email), password };
  assertError(await call('account/link-email', { body: link, cookie: other.cookie }), 400, 'invalid_code');
  assertError(await call('account/link-email', { body: { ...link, password: 'wrong-password' }, cookie: owner.cookie }), 401, 'invalid_credentials');
  const linked = await call('account/link-email', { body: link, cookie: owner.cookie });
  assert.equal(linked.status, 200);
  assert.deepEqual(linked.data, { email });
  assert.deepEqual((await call('account/login-options', { cookie: owner.cookie })).data, { emailEnabled: true, email });
  assert.deepEqual((await call('account/login-options', { cookie: other.cookie })).data, { emailEnabled: true, email: null });
  const login = await call('account/login', { body: { identifier: email, password } });
  assert.deepEqual(login.data, { account: owner.account });
  const { categories } = (await call('account/stats', { cookie: login.cookie })).data;
  assert.equal(categories.find(category => category.play === 'solo' && category.mode === 'character').accuracy, 0.5);
  const { leaders } = (await call('leaderboard')).data;
  assert.deepEqual(leaders.map(leader => leader.username), ['SavedPlayer']);
  assert.equal(JSON.stringify(leaders).includes(email), false);
});

test('missing email credentials and bounced provider responses cannot activate registration', async t => {
  const { env, call, mail } = await fixture(t, { successful: false });
  const email = 'bounce@example.test';
  const body = { email, purpose: 'register' };
  const originalSecret = env.ACCOUNT_EMAIL_CODE_SECRET;
  delete env.ACCOUNT_EMAIL_CODE_SECRET;
  assert.deepEqual((await call('account/login-options')).data, { emailEnabled: false, email: null });
  assertError(await call('account/send-code', { body }), 503, 'email_unavailable');
  assertError(await call('account/oauth/google/start'), 404, 'not_found');
  assertError(await call('account/oauth/qq/start'), 404, 'not_found');
  assert.equal(mail.messages.length, 0);
  env.ACCOUNT_EMAIL_CODE_SECRET = originalSecret;
  assertError(await call('account/send-code', { body }), 502, 'email_delivery_failed');
  assertError(await call('account/register', { body: { email, username: 'BouncedUser', code: mail.codeFor(email), password } }), 400, 'invalid_code');
});

test('a redirect from the email provider cannot activate registration', async t => {
  const { call, mail } = await fixture(t, { redirectReply: true });
  const email = 'redirect@example.test';
  assertError(await call('account/send-code', { body: { email, purpose: 'register' } }), 502, 'email_delivery_failed');
  assertError(await call('account/register', { body: { email, username: 'RedirectUser', code: mail.codeFor(email), password } }), 400, 'invalid_code');
});

test('result totals distinguish categories and rank wins before accuracy', async t => {
  const { db, call, register } = await fixture(t);
  const signedIn = await register('Faye');
  const faye = signedIn.data.account.id;
  const rows = [
    [faye, 'solo-a', 'solo', 'song', 'win', 3, 1],
    [faye, 'solo-b', 'solo', 'song', 'win', 2, 1],
    [faye, 'online-a', 'online', 'character', 'draw', 0, 0],
    [faye, 'voice-a', 'solo', 'voice', 'loss', 6, 0],
    ['amber', 'solo-a', 'solo', 'song', 'win', 1, 1],
    ['amber', 'solo-b', 'solo', 'song', 'win', 1, 1],
    ['birch', 'solo-a', 'solo', 'song', 'win', 1, 1],
    ['birch', 'solo-b', 'solo', 'song', 'win', 1, 1],
    ['cedar', 'solo-a', 'solo', 'song', 'win', 1, 1],
  ];
  await db.batch(['amber', 'birch', 'cedar'].map(name => db.prepare(
    'INSERT INTO accounts (id, username, username_key, password_digest, created_at) VALUES (?, ?, ?, ?, 0)',
  ).bind(name, name, name, 'fixture')));
  await db.batch(rows.map(row => db.prepare(`
    INSERT INTO game_results (account_id, match_id, play_type, quiz_mode, outcome, guesses, correct, completed_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, 1)
  `).bind(...row)));

  const { categories } = (await call('account/stats', { cookie: signedIn.cookie })).data;
  assert.equal(categories.length, 6);
  const category = (play, mode) => categories.find(entry => entry.play === play && entry.mode === mode);
  assert.deepEqual(category('solo', 'song'), { play: 'solo', mode: 'song', games: 2, wins: 2, losses: 0, draws: 0,
    guesses: 5, correct: 2, accuracy: 0.4, winRate: 1 });
  assert.equal(category('online', 'character').draws, 1);
  assert.equal(category('online', 'character').accuracy, null);
  assert.equal(category('online', 'character').winRate, 0);
  assert.equal(category('online', 'song').winRate, null);
  assert.equal(category('solo', 'voice').losses, 1);
  const { leaders } = (await call('leaderboard?play=solo&mode=song')).data;
  assert.deepEqual(leaders.map(row => row.username), ['amber', 'birch', 'Faye', 'cedar']);
  assert.deepEqual((await call('leaderboard?play=online&mode=character')).data.leaders.map(row => row.username), ['Faye']);
  assert.deepEqual((await call('leaderboard?play=solo&mode=voice')).data.leaders.map(row => row.username), ['Faye']);
  assert.equal((await call('leaderboard?play=other')).status, 400);
});

test('private history returns the latest completed results only for the signed-in account', async t => {
  const { db, call, legacyAccount, register } = await fixture(t);
  const signedIn = await register('HistoryOwner');
  const { account: owner } = signedIn.data;
  const other = await legacyAccount('HistoryGuest');
  assertError(await call('account/history'), 401, 'unauthorized');
  assertError(await call('account/history', { cookie: signedIn.cookie, body: {} }), 405, 'invalid_method');
  assert.deepEqual((await call('account/history', { cookie: other.cookie })).data, { records: [] });

  const records = Array.from({ length: 52 }, (_, index) => ({
    id: `game-${index}`,
    play: index % 2 === 0 ? 'solo' : 'online',
    mode: index % 4 < 2 ? 'song' : 'character',
    outcome: ['win', 'loss', 'draw'][index % 3],
    guesses: index % 5 + 1,
    correct: Number(index % 3 === 0),
    completedAt: 1_704_000_000_000 + index,
  }));
  const otherRecord = { id: 'other-game', play: 'online', mode: 'song', outcome: 'draw', guesses: 0, correct: 0,
    completedAt: records.at(-1).completedAt + 1 };
  const insert = (accountId, { id, play, mode, outcome, guesses, correct, completedAt }) => db.prepare(`
    INSERT INTO game_results (account_id, match_id, play_type, quiz_mode, outcome, guesses, correct, completed_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?)
  `).bind(accountId, id, play, mode, outcome, guesses, correct, completedAt);
  await db.batch([...records.map(record => insert(owner.id, record)), insert(other.account.id, otherRecord)]);

  const recent = await call(`account/history?accountId=${other.account.id}`, { cookie: signedIn.cookie });
  assert.equal(recent.status, 200);
  assert.deepEqual(recent.data, { records: records.slice(-50).reverse() });
  assert.deepEqual((await call('account/history', { cookie: other.cookie })).data, { records: [otherRecord] });

  await call('account/logout', { cookie: signedIn.cookie, body: {} });
  assertError(await call('account/history', { cookie: signedIn.cookie }), 401, 'unauthorized');
});

test('online series store signed-in results atomically once and omit skips', async t => {
  const { db, register } = await fixture(t);
  const { account } = (await register('Quin')).data;
  const now = Date.now();
  const store = new OnlineStore(db);
  const player = { id: 'account:' + account.id };
  const guest = { id: 'anonymous-guest' };
  const players = [player, guest];
  const room = { code: 'R28ZJ3', resultId: crypto.randomUUID(), mode: 'song', players,
    duel: { status: 'playing', players, history: [] } };
  await store.create(room, player.id, now);
  const previous = await store.read(room.code, now);
  const history = [
    { answerId: 'unresolved', guesses: { [player.id]: [{ entryId: 'miss' }, { entryId: null }] } },
    { answerId: 'answer', guesses: { [player.id]: [{ entryId: 'answer' }] } },
  ];
  const completed = { ...room, duel: { status: 'finished', winnerId: player.id, players, history } };
  const updates = await Promise.all([store.save(previous, completed, now + 1), store.save(previous, completed, now + 2)]);
  assert.deepEqual(updates, [true, false]);
  const { results } = await db.prepare(`
    SELECT account_id, match_id, play_type, quiz_mode, outcome, guesses, correct, completed_at FROM game_results
  `).all();
  assert.deepEqual(results, [{ account_id: account.id, match_id: room.resultId, play_type: 'online', quiz_mode: 'song',
    outcome: 'win', guesses: 2, correct: 1, completed_at: now + 1 }]);
  assert.equal(await db.prepare('SELECT COUNT(*) AS n FROM online_members').first('n'), 0);
});
