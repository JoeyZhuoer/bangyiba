import { mailConfigured, sendAccountCode } from './account-mail.mjs';
import { legacyHistoryDetail } from './game-history.mjs';
import { legacyGuestResults, resolveClaimedGuestNames } from './guest-history.mjs';
import { guestIdFor } from './guest-results.mjs';

const COOKIE = 'bangyiba_session';
const SESSION_SECONDS = 30 * 24 * 60 * 60;
const ATTEMPT_WINDOW_MS = 10 * 60_000;
const EMAIL_CODE_MS = 10 * 60_000;
const EMAIL_COOLDOWN_MS = 60_000;
const MAX_CODE_ATTEMPTS = 5;
const EMAIL_PURPOSES = ['register', 'reset', 'link'];
const ACTIVE_CODE = `challenge_id = ? AND consumed_by IS NULL AND expires_at > ? AND attempts < ${MAX_CODE_ATTEMPTS}`;
const USERNAME = /^[\p{L}\p{N}_-]{2,24}$/u;
const encoder = new TextEncoder();
const playTypes = ['solo', 'online'];
const quizModes = ['character', 'song', 'voice'];

// The production Workers runtime caps native PBKDF2 at 100,000 iterations.
const PASSWORD_ITERATIONS = 100_000;
const PASSWORD_DIGEST = /^pbkdf2-sha512-100000\$([a-f0-9]{32})\$([a-f0-9]{64})$/;
const DUMMY_SALT = '5ad8c2536bb94b0263ed830d28cbd85d';

class AccountError extends Error {
  constructor(code, status = 400, retryAfter = undefined) {
    super(code);
    this.status = status;
    this.retryAfter = retryAfter;
  }
}

function json(data, status = 200, headers = {}) {
  return Response.json(data, { status, headers: { 'Cache-Control': 'no-store', ...headers } });
}

export function isSameOriginMutation(request) {
  const origin = request.headers.get('Origin');
  const fetchSite = request.headers.get('Sec-Fetch-Site');
  return origin === new URL(request.url).origin && (!fetchSite || fetchSite === 'same-origin');
}

function hex(data) {
  return Array.from(data, byte => byte.toString(16).padStart(2, '0')).join('');
}

async function sha256(value) {
  return hex(new Uint8Array(await crypto.subtle.digest('SHA-256', encoder.encode(value))));
}

async function derivePassword(password, saltHex) {
  const salt = Uint8Array.from(saltHex.match(/../g), byte => Number.parseInt(byte, 16));
  const key = await crypto.subtle.importKey('raw', encoder.encode(password), 'PBKDF2', false, ['deriveBits']);
  const bits = await crypto.subtle.deriveBits({
    name: 'PBKDF2', hash: 'SHA-512', salt, iterations: PASSWORD_ITERATIONS,
  }, key, 256);
  return hex(new Uint8Array(bits));
}

function equalDigest(left, right) {
  let difference = 0;
  for (let index = 0; index < 64; index += 1) {
    difference |= left.charCodeAt(index) ^ right.charCodeAt(index);
  }
  return difference === 0;
}

function usernameInput(value) {
  const username = typeof value === 'string' ? value.trim().normalize('NFKC') : '';
  if (!USERNAME.test(username)) throw new AccountError('invalid_username');
  return { username, key: username.toLowerCase().normalize('NFKC') };
}

function passwordInput(value) {
  const length = typeof value === 'string' ? [...value].length : 0;
  if (length < 8 || length > 128) throw new AccountError('invalid_password');
  return value;
}

function emailInput(value) {
  const address = typeof value === 'string' ? value.trim().toLowerCase() : '';
  const [local, domain, extra] = address.split('@');
  const label = /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/;
  if (address.length > 254 || !local || local.length > 64 || !domain || extra !== undefined
    || !/^[a-z0-9.!#$%&'*+/=?^_`{|}~-]+$/.test(local) || local.startsWith('.') || local.endsWith('.') || local.includes('..')
    || !domain.includes('.') || !domain.split('.').every(part => label.test(part))) throw new AccountError('invalid_email');
  return address;
}

function cookieName(request) {
  return new URL(request.url).protocol === 'https:' ? '__Host-' + COOKIE : COOKIE;
}

async function sessionHash(request) {
  const name = cookieName(request);
  const cookie = request.headers.get('Cookie')?.split(';')
    .map(value => value.trim())
    .find(value => value.startsWith(name + '='));
  const token = cookie?.slice(name.length + 1);
  return /^[a-f0-9]{64}$/.test(token ?? '') ? sha256(token) : null;
}

function sessionCookie(request, token, lifetime) {
  const name = cookieName(request);
  const secure = name === COOKIE ? '' : '; Secure';
  return `${name}=${token}; Path=/; Max-Age=${lifetime}; HttpOnly; SameSite=Lax${secure}`;
}

export async function accountFor(request, db) {
  const hash = await sessionHash(request);
  if (!hash) return null;
  return db.prepare(`
    SELECT a.id, a.username
    FROM account_sessions s JOIN accounts a ON a.id = s.account_id
    WHERE s.token_hash = ? AND s.expires_at > ?
  `).bind(hash, Date.now()).first();
}

async function useAttempt(db, bucket, limit, now, window = ATTEMPT_WINDOW_MS) {
  const { meta } = await db.prepare(`
    INSERT INTO account_attempts (bucket, attempts, reset_at) VALUES (?, 1, ?)
    ON CONFLICT (bucket) DO UPDATE SET
      attempts = CASE WHEN reset_at <= ? THEN 1 ELSE attempts + 1 END,
      reset_at = CASE WHEN reset_at <= ? THEN excluded.reset_at ELSE reset_at END
    WHERE reset_at <= ? OR attempts < ?
  `).bind(bucket, now + window, now, now, now, limit).run();
  if (meta.changes !== 1) throw new AccountError('rate_limited', 429, window / 1000);
}

function sourceAddress(request) {
  // Cloudflare supplies this header. Local preview shares a loopback bucket.
  if (new URL(request.url).protocol !== 'https:') return 'local';
  const client = request.headers.get('CF-Connecting-IP');
  return client && /^[0-9a-f.:]{2,45}$/i.test(client) ? client.toLowerCase() : 'local';
}

function cleanAttempts(db, now) {
  return db.prepare(`
    DELETE FROM account_attempts WHERE bucket IN (
      SELECT bucket FROM account_attempts WHERE reset_at <= ? LIMIT 40
    )
  `).bind(now).run();
}

async function checkAttempts(request, db, now, identifier) {
  await useAttempt(db, 'source:' + await sha256(sourceAddress(request)), 40, now);
  if (identifier) await useAttempt(db, 'name:' + await sha256(identifier), 8, now);
  await cleanAttempts(db, now);
}

const CLAIM_SESSION = 'EXISTS (SELECT 1 FROM account_sessions WHERE token_hash = ? AND account_id = ? AND expires_at > ?)';

function guestClaimStatements(db, guestId, accountId, session, now, legacy) {
  const sessionParams = [session, accountId, now];
  const statements = [db.prepare(`
    INSERT INTO guest_claims (guest_id, account_id, claimed_at)
    SELECT ?, ?, ? WHERE ${CLAIM_SESSION}
    ON CONFLICT (guest_id) DO NOTHING
  `).bind(guestId, accountId, now, ...sessionParams)];
  if (legacy.length) {
    statements.push(db.prepare(`
      INSERT INTO guest_game_results (guest_id, match_id, play_type, quiz_mode, outcome, guesses, correct, completed_at, detail)
      SELECT ?, json_extract(r.value, '$.matchId'), 'online', json_extract(r.value, '$.mode'),
        json_extract(r.value, '$.outcome'), json_extract(r.value, '$.guesses'), json_extract(r.value, '$.correct'),
        json_extract(r.value, '$.completedAt'), json_extract(r.value, '$.detail')
      FROM json_each(?) r WHERE EXISTS (SELECT 1 FROM guest_claims WHERE guest_id = ? AND account_id = ?)
        AND ${CLAIM_SESSION}
      ON CONFLICT (guest_id, play_type, match_id) DO NOTHING
    `).bind(guestId, JSON.stringify(legacy), guestId, accountId, ...sessionParams));
  }
  statements.push(db.prepare(`
    INSERT INTO game_results (account_id, match_id, play_type, quiz_mode, outcome, guesses, correct, completed_at, detail)
    SELECT c.account_id, r.match_id, r.play_type, r.quiz_mode, r.outcome, r.guesses, r.correct, r.completed_at, r.detail
    FROM guest_game_results r JOIN guest_claims c ON c.guest_id = r.guest_id
    WHERE c.guest_id = ? AND c.account_id = ? AND ${CLAIM_SESSION}
    ON CONFLICT (account_id, play_type, match_id) DO NOTHING
  `).bind(guestId, accountId, ...sessionParams));
  return statements;
}

async function claimGuest(request, db) {
  const account = await accountFor(request, db);
  if (!account) throw new AccountError('unauthorized', 401);
  const guestId = await guestIdFor(request);
  if (!guestId) throw new AccountError('invalid_guest_token');
  const session = await sessionHash(request);
  const legacy = await legacyGuestResults(db, guestId);
  const now = Date.now();
  const statements = guestClaimStatements(db, guestId, account.id, session, now, legacy);
  statements.push(db.prepare(`
    SELECT 1 FROM guest_claims WHERE guest_id = ? AND account_id = ? AND ${CLAIM_SESSION}
  `).bind(guestId, account.id, session, account.id, now));
  const results = await db.batch(statements);
  return json({ claimed: results.at(-1).results.length > 0, importedGames: results.at(-2).meta.changes });
}

async function issueAccountSession(request, db, account, now, { registration, verifyCode, challenge, passwordDigest, guestId }) {
  const token = hex(crypto.getRandomValues(new Uint8Array(32)));
  const [hash, previous] = await Promise.all([sha256(token), sessionHash(request)]);
  const guard = registration ? 'AND EXISTS (SELECT 1 FROM account_email_codes WHERE challenge_id = ? AND consumed_by = accounts.id)'
    : 'AND password_digest = ?';
  const session = db.prepare(`
    INSERT INTO account_sessions (token_hash, account_id, expires_at)
    SELECT ?, id, ? FROM accounts WHERE id = ? ${guard}
  `).bind(hash, now + SESSION_SECONDS * 1_000, account.id, registration ? challenge : passwordDigest);
  const statements = registration ? [registration, verifyCode, session] : [session];
  let imported;
  if (registration && guestId) {
    statements.push(...guestClaimStatements(db, guestId, account.id, hash, now, await legacyGuestResults(db, guestId)));
    imported = statements.length - 1;
  }
  if (previous) {
    // A duplicate signup must not revoke the browser's current session.
    statements.push(db.prepare(`
      DELETE FROM account_sessions WHERE token_hash = ?
      AND EXISTS (SELECT 1 FROM account_sessions WHERE token_hash = ?)
    `).bind(previous, hash));
  }
  statements.push(db.prepare(`
    DELETE FROM account_sessions WHERE token_hash IN (
      SELECT token_hash FROM account_sessions WHERE expires_at <= ? LIMIT 40
    )
  `).bind(now));
  const results = await db.batch(statements);
  const [inserted] = results;
  if (inserted.meta.changes !== 1) {
    throw registration ? new AccountError('registration_conflict', 409) : new AccountError('invalid_credentials', 401);
  }
  return { cookie: sessionCookie(request, token, SESSION_SECONDS), importedGames: results[imported]?.meta.changes ?? 0 };
}

async function passwordDigest(password) {
  const salt = hex(crypto.getRandomValues(new Uint8Array(16)));
  return `pbkdf2-sha512-${PASSWORD_ITERATIONS}$${salt}$${await derivePassword(password, salt)}`;
}

async function passwordMatches(password, stored) {
  const digest = stored?.match(PASSWORD_DIGEST);
  const actual = await derivePassword(password, digest?.[1] ?? DUMMY_SALT);
  return equalDigest(actual, digest?.[2] ?? '0'.repeat(64)) && Boolean(digest);
}

async function login(request, db, body) {
  const identifier = body.identifier ?? body.username;
  const byEmail = typeof identifier === 'string' && identifier.includes('@');
  const key = byEmail ? emailInput(identifier) : usernameInput(identifier).key;
  const password = passwordInput(body.password);
  await checkAttempts(request, db, Date.now(), key);
  const found = await db.prepare(`SELECT id, username, password_digest FROM accounts WHERE ${byEmail ? 'email' : 'username_key'} = ?`)
    .bind(key).first();
  if (!await passwordMatches(password, found?.password_digest)) throw new AccountError('invalid_credentials', 401);
  const account = { id: found.id, username: found.username };
  const { cookie } = await issueAccountSession(request, db, account, Date.now(), { passwordDigest: found.password_digest });
  return json({ account }, 200, { 'Set-Cookie': cookie });
}

async function emailHasher(env) {
  const key = await crypto.subtle.importKey('raw', encoder.encode(env.ACCOUNT_EMAIL_CODE_SECRET),
    { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  return async (kind, ...parts) => hex(new Uint8Array(await crypto.subtle.sign('HMAC', key, encoder.encode([kind, ...parts].join('\0')))));
}

function verificationCode() {
  const digits = 1_000_000;
  const limit = Math.floor(2 ** 32 / digits) * digits;
  const number = new Uint32Array(1);
  do crypto.getRandomValues(number); while (number[0] >= limit);
  return String(number[0] % digits).padStart(6, '0');
}

function accountEmail(db, id) {
  return db.prepare('SELECT email FROM accounts WHERE id = ?').bind(id).first('email');
}

function emailOwner(db, email) {
  return db.prepare('SELECT id FROM accounts WHERE email = ?').bind(email).first('id');
}

async function sendCode(request, db, body, env, ctx) {
  const hash = await emailHasher(env);
  const email = emailInput(body.email);
  const { purpose, language } = body;
  if (!EMAIL_PURPOSES.includes(purpose)) throw new AccountError('invalid_purpose');

  let owner = '';
  if (purpose === 'link') {
    const account = await accountFor(request, db);
    if (!account) throw new AccountError('unauthorized', 401);
    if (await accountEmail(db, account.id)) throw new AccountError('email_already_linked', 409);
    owner = account.id;
  } else if (purpose === 'reset') {
    owner = await emailOwner(db, email) ?? '';
  }

  const now = Date.now();
  const [emailKey, ipKey] = await Promise.all([hash('address', email), hash('ip', sourceAddress(request))]);
  await useAttempt(db, `mail:ip:${ipKey}`, 15, now);
  await useAttempt(db, `mail:cooldown:${emailKey}`, 1, now, EMAIL_COOLDOWN_MS);
  await useAttempt(db, `mail:address:${emailKey}`, 3, now);
  await cleanAttempts(db, now);

  const code = verificationCode();
  const challenge = crypto.randomUUID();
  const codeDigest = await hash('code', challenge, purpose, emailKey, owner, code);
  await db.batch([
    db.prepare(`
      DELETE FROM account_email_codes WHERE challenge_id IN (
        SELECT challenge_id FROM account_email_codes WHERE expires_at <= ? LIMIT 40
      )
    `).bind(now),
    db.prepare(`
      INSERT INTO account_email_codes (challenge_id, email_key, purpose, account_id, code_digest, expires_at)
      VALUES (?, ?, ?, ?, ?, ?)
      ON CONFLICT (email_key, purpose) DO UPDATE SET challenge_id = excluded.challenge_id,
        account_id = excluded.account_id, code_digest = excluded.code_digest, expires_at = excluded.expires_at,
        attempts = 0, consumed_by = NULL
    `).bind(challenge, emailKey, purpose, owner, codeDigest, now + EMAIL_CODE_MS),
  ]);

  if (purpose === 'reset' && !owner) return json({ sent: true });
  const deliver = Promise.resolve().then(() => sendAccountCode(env, { to: email, code, purpose, language }))
    .catch(async () => {
      await db.prepare('DELETE FROM account_email_codes WHERE challenge_id = ?').bind(challenge).run();
      throw new AccountError('email_delivery_failed', 502);
    });
  if (purpose === 'reset') {
    // Keep the response independent of whether a reset message was delivered or an account exists.
    const finished = deliver.catch(() => {});
    if (typeof ctx?.waitUntil === 'function') ctx.waitUntil(finished);
    else await finished;
  } else {
    await deliver;
  }
  return json({ sent: true });
}

async function validateCode(db, env, email, purpose, owner, input) {
  const hash = await emailHasher(env);
  if (typeof input !== 'string' || !/^\d{6}$/.test(input)) throw new AccountError('invalid_code');
  const emailKey = await hash('address', email);
  const now = Date.now();
  const row = await db.prepare(`
    SELECT challenge_id, code_digest FROM account_email_codes
    WHERE email_key = ? AND purpose = ? AND account_id = ? AND consumed_by IS NULL
      AND expires_at > ? AND attempts < ${MAX_CODE_ATTEMPTS}
  `).bind(emailKey, purpose, owner, now).first();
  if (!row) throw new AccountError('invalid_code');
  const digest = await hash('code', row.challenge_id, purpose, emailKey, owner, input);
  if (!equalDigest(digest, row.code_digest)) {
    await db.prepare(`UPDATE account_email_codes SET attempts = attempts + 1 WHERE ${ACTIVE_CODE}`)
      .bind(row.challenge_id, Date.now()).run();
    throw new AccountError('invalid_code');
  }
  return row.challenge_id;
}

function markCode(db, challenge, now, operation, accountId, email) {
  return db.prepare(`
    UPDATE account_email_codes SET consumed_by = ? WHERE ${ACTIVE_CODE}
      AND EXISTS (SELECT 1 FROM accounts WHERE id = ? AND email = ?)
  `).bind(operation, challenge, now, accountId, email);
}

async function stillActive(db, challenge) {
  const code = await db.prepare(`SELECT challenge_id FROM account_email_codes WHERE ${ACTIVE_CODE}`)
    .bind(challenge, Date.now()).first('challenge_id');
  if (!code) throw new AccountError('invalid_code');
}

async function register(request, db, body, env) {
  const email = emailInput(body.email);
  const { username, key } = usernameInput(body.username);
  const password = passwordInput(body.password);
  await checkAttempts(request, db, Date.now());
  const challenge = await validateCode(db, env, email, 'register', '', body.code);
  const account = { id: crypto.randomUUID(), username };
  const digest = await passwordDigest(password);
  const now = Date.now();
  const registration = db.prepare(`
    INSERT INTO accounts (id, username, username_key, password_digest, created_at, email)
    SELECT ?, ?, ?, ?, ?, ? FROM account_email_codes WHERE ${ACTIVE_CODE}
    ON CONFLICT DO NOTHING
  `).bind(account.id, username, key, digest, now, email, challenge, now);
  const verifyCode = markCode(db, challenge, now, account.id, account.id, email);
  try {
    const guestId = await guestIdFor(request);
    const { cookie, importedGames } = await issueAccountSession(request, db, account, now, {
      registration, verifyCode, challenge, guestId,
    });
    return json({ account, ...(guestId && { importedGames }) }, 201, { 'Set-Cookie': cookie });
  } catch (cause) {
    if (!(cause instanceof AccountError) || cause.message !== 'registration_conflict') throw cause;
    await stillActive(db, challenge);
    if (await emailOwner(db, email)) throw new AccountError('email_taken', 409);
    throw new AccountError('username_taken', 409);
  }
}

async function resetPassword(request, db, body, env) {
  const email = emailInput(body.email);
  const password = passwordInput(body.password);
  await checkAttempts(request, db, Date.now());
  const [owner, session] = await Promise.all([emailOwner(db, email), accountFor(request, db)]);
  const challenge = await validateCode(db, env, email, 'reset', owner ?? '', body.code);
  if (!owner) throw new AccountError('invalid_code');

  const digest = await passwordDigest(password);
  const now = Date.now();
  const operation = crypto.randomUUID();
  const committed = 'EXISTS (SELECT 1 FROM account_email_codes WHERE challenge_id = ? AND consumed_by = ?)';
  const [used] = await db.batch([
    markCode(db, challenge, now, operation, owner, email),
    db.prepare(`UPDATE accounts SET password_digest = ? WHERE id = ? AND ${committed}`)
      .bind(digest, owner, challenge, operation),
    db.prepare(`DELETE FROM account_sessions WHERE account_id = ? AND ${committed}`)
      .bind(owner, challenge, operation),
  ]);
  if (used.meta.changes !== 1) throw new AccountError('invalid_code');
  const headers = session?.id === owner ? { 'Set-Cookie': sessionCookie(request, '', 0) } : {};
  return json({ reset: true }, 200, headers);
}

async function linkEmail(request, db, body, env) {
  const account = await accountFor(request, db);
  if (!account) throw new AccountError('unauthorized', 401);
  const email = emailInput(body.email);
  const password = passwordInput(body.password);
  await checkAttempts(request, db, Date.now(), `link:${account.id}`);
  const current = await db.prepare('SELECT email, password_digest FROM accounts WHERE id = ?').bind(account.id).first();
  if (!current) throw new AccountError('unauthorized', 401);
  if (current.email) throw new AccountError('email_already_linked', 409);
  if (current.password_digest && !await passwordMatches(password, current.password_digest)) {
    throw new AccountError('invalid_credentials', 401);
  }
  const challenge = await validateCode(db, env, email, 'link', account.id, body.code);
  const digest = current.password_digest || await passwordDigest(password);
  const token = await sessionHash(request);
  const now = Date.now();
  const [linked] = await db.batch([
    db.prepare(`
      UPDATE accounts SET email = ?, password_digest = ?
      WHERE id = ? AND email IS NULL AND password_digest = ?
        AND NOT EXISTS (SELECT 1 FROM accounts WHERE email = ?)
        AND EXISTS (SELECT 1 FROM account_email_codes WHERE ${ACTIVE_CODE})
        AND EXISTS (SELECT 1 FROM account_sessions WHERE token_hash = ? AND account_id = ? AND expires_at > ?)
    `).bind(email, digest, account.id, current.password_digest, email, challenge, now, token, account.id, now),
    markCode(db, challenge, now, crypto.randomUUID(), account.id, email),
  ]);
  if (linked.meta.changes !== 1) {
    await stillActive(db, challenge);
    if (!await accountFor(request, db)) throw new AccountError('unauthorized', 401);
    if (await accountEmail(db, account.id)) throw new AccountError('email_already_linked', 409);
    if (await emailOwner(db, email)) throw new AccountError('email_taken', 409);
    throw new AccountError('invalid_credentials', 401);
  }
  return json({ email });
}

const TOTALS = `
  COUNT(*) AS games,
  SUM(r.outcome = 'win') AS wins,
  SUM(r.outcome = 'loss') AS losses,
  SUM(r.outcome = 'draw') AS draws,
  SUM(r.guesses) AS guesses,
  SUM(r.correct) AS correct
`;

function totals(row = {}) {
  const { games = 0, wins = 0, losses = 0, draws = 0, guesses = 0, correct = 0 } = row;
  return { games, wins, losses, draws, guesses, correct,
    accuracy: guesses ? correct / guesses : null, winRate: games ? wins / games : null };
}

export async function matchComparison(db, players, mode, { includeGuestStats = false } = {}) {
  const registeredIds = players.filter(({ id }) => id.startsWith('account:')).map(({ id }) => id.slice('account:'.length));
  const guestIds = includeGuestStats ? players.filter(({ id }) => !id.startsWith('account:')).map(({ id }) => id) : [];
  const snapshots = new Map();
  if (registeredIds.length) {
    const slots = registeredIds.map(() => '?').join(', ');
    const { results } = await db.prepare(`
      SELECT a.id, a.username, r.play_type AS play, COUNT(r.account_id) AS games,
        SUM(r.outcome = 'win') AS wins, SUM(r.guesses) AS guesses, SUM(r.correct) AS correct
      FROM accounts a LEFT JOIN game_results r ON r.account_id = a.id AND r.quiz_mode = ?
      WHERE a.id IN (${slots})
      GROUP BY a.id, r.play_type
    `).bind(mode, ...registeredIds).all();
    for (const row of results) {
      const id = 'account:' + row.id;
      const account = snapshots.get(id) ?? { username: row.username };
      if (row.play) account[row.play] = totals(row);
      snapshots.set(id, account);
    }
  }
  if (guestIds.length) {
    const slots = guestIds.map(() => '?').join(', ');
    const { results } = await db.prepare(`
      SELECT r.guest_id AS id, r.play_type AS play, ${TOTALS}
      FROM guest_game_results r
      WHERE r.quiz_mode = ? AND r.guest_id IN (${slots})
        AND NOT EXISTS (SELECT 1 FROM guest_claims c WHERE c.guest_id = r.guest_id)
      GROUP BY r.guest_id, r.play_type
    `).bind(mode, ...guestIds).all();
    for (const row of results) {
      const guest = snapshots.get(row.id) ?? {};
      guest[row.play] = totals(row);
      snapshots.set(row.id, guest);
    }
  }
  return players.map(({ id }) => {
    const account = snapshots.get(id);
    return {
      id, username: account?.username ?? null,
      soloAccuracy: account?.solo?.accuracy ?? null,
      soloWinRate: account?.solo?.winRate ?? null,
      onlineWinRate: account?.online?.winRate ?? null,
      soloGames: account?.solo?.games ?? 0,
      onlineGames: account?.online?.games ?? 0,
    };
  });
}

async function personalStats(db, id) {
  const { results } = await db.prepare(`
    SELECT r.play_type AS play, r.quiz_mode AS mode, ${TOTALS}
    FROM game_results r WHERE r.account_id = ? GROUP BY r.play_type, r.quiz_mode
  `).bind(id).all();
  const stored = new Map(results.map(row => [row.play + '/' + row.mode, row]));
  const categories = playTypes.flatMap(play => quizModes.map(mode => ({ play, mode, ...totals(stored.get(play + '/' + mode)) })));
  return json({ categories });
}

const HISTORY_COLUMNS = `match_id AS id, play_type AS play, quiz_mode AS mode, outcome, guesses, correct,
  completed_at AS completedAt`;

async function personalHistory(db, accountId) {
  const { results: records } = await db.prepare(`
    SELECT ${HISTORY_COLUMNS}
    FROM game_results
    WHERE account_id = ?
    ORDER BY completed_at DESC, play_type ASC, match_id ASC
    LIMIT 50
  `).bind(accountId).all();
  return json({ records });
}

async function personalHistoryDetail(db, accountId, query) {
  const play = query.get('play');
  const id = query.get('id');
  if (!playTypes.includes(play) || !/^[a-z0-9_-]{1,128}$/i.test(id ?? '')) {
    throw new AccountError('invalid_history_record');
  }
  const row = await db.prepare(`
    SELECT ${HISTORY_COLUMNS}, detail FROM game_results
    WHERE account_id = ? AND play_type = ? AND match_id = ?
  `).bind(accountId, play, id).first();
  if (!row) throw new AccountError('history_not_found', 404);
  const { detail: stored, ...record } = row;
  const detail = stored ? JSON.parse(stored) : await legacyHistoryDetail(db, accountId, record);
  return json({ record, detail: play === 'online' && detail ? await resolveClaimedGuestNames(db, record.id, detail) : detail });
}

async function leaderboard(db, query) {
  const play = query.get('play') ?? 'all';
  const mode = query.get('mode') ?? 'all';
  if ((play !== 'all' && !playTypes.includes(play)) || (mode !== 'all' && !quizModes.includes(mode))) {
    throw new AccountError('invalid_filter');
  }
  const where = [];
  const values = [];
  if (play !== 'all') { where.push('r.play_type = ?'); values.push(play); }
  if (mode !== 'all') { where.push('r.quiz_mode = ?'); values.push(mode); }
  const { results } = await db.prepare(`
    SELECT a.username, ${TOTALS}, 1.0 * SUM(r.correct) / NULLIF(SUM(r.guesses), 0) AS accuracy
    FROM game_results r JOIN accounts a ON a.id = r.account_id
    ${where.length ? 'WHERE ' + where.join(' AND ') : ''}
    GROUP BY a.id
    ORDER BY wins DESC, accuracy DESC, a.username_key ASC LIMIT 10
  `).bind(...values).all();
  return json({ leaders: results.map(row => ({ username: row.username, ...totals(row) })) });
}

export async function accountResponse(request, db, readBody, env = {}, ctx) {
  const url = new URL(request.url);
  const action = url.pathname.split('/').at(-1);
  try {
    if (url.pathname === '/api/leaderboard') {
      if (request.method !== 'GET') throw new AccountError('invalid_method', 405);
      return await leaderboard(db, url.searchParams);
    }
    if (url.pathname !== `/api/account/${action}`) throw new AccountError('not_found', 404);
    if (['session', 'stats', 'history', 'history-detail', 'login-options'].includes(action)) {
      if (request.method !== 'GET') throw new AccountError('invalid_method', 405);
      const account = await accountFor(request, db);
      if (action === 'session') return json({ account });
      if (action === 'login-options') {
        return json({ emailEnabled: mailConfigured(env), email: account ? await accountEmail(db, account.id) : null });
      }
      if (!account) throw new AccountError('unauthorized', 401);
      if (action === 'history') return await personalHistory(db, account.id);
      if (action === 'history-detail') return await personalHistoryDetail(db, account.id, url.searchParams);
      return await personalStats(db, account.id);
    }
    if (!['send-code', 'register', 'login', 'reset-password', 'link-email', 'logout', 'claim-guest'].includes(action)) {
      throw new AccountError('not_found', 404);
    }
    if (request.method !== 'POST') throw new AccountError('invalid_method', 405);
    if (!isSameOriginMutation(request)) throw new AccountError('forbidden_origin', 403);
    if (action === 'claim-guest') return await claimGuest(request, db);
    if (action === 'logout') {
      const hash = await sessionHash(request);
      if (hash) await db.prepare('DELETE FROM account_sessions WHERE token_hash = ?').bind(hash).run();
      return json({ account: null }, 200, { 'Set-Cookie': sessionCookie(request, '', 0) });
    }
    if (action !== 'login' && !mailConfigured(env)) throw new AccountError('email_unavailable', 503);
    const body = await readBody(request);
    if (action === 'login') return await login(request, db, body);
    if (action === 'register') return await register(request, db, body, env);
    if (action === 'reset-password') return await resetPassword(request, db, body, env);
    if (action === 'link-email') return await linkEmail(request, db, body, env);
    return await sendCode(request, db, body, env, ctx);
  } catch (error) {
    if (!(error instanceof AccountError)) throw error;
    const headers = error.retryAfter === undefined ? {} : { 'Retry-After': String(error.retryAfter) };
    return json({ error: error.message }, error.status, headers);
  }
}
