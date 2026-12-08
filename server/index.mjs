import { ORIGINAL_SONG_TRACKS, publishedTrackPath, songTrackPaths } from '../dist/audio.mjs';
import { isSongDifficulty } from '../dist/song-difficulty.mjs';
import { characterPoolEntries, normalizeCharacterPool, normalizeSongPool, songPoolEntries } from '../dist/song-pools.mjs';
import { STAMP_COOLDOWN_MS, STAMP_IDS, STAMP_LIMIT, STAMP_TTL_MS } from '../dist/stamps.mjs';
import { accountFor, accountResponse, isSameOriginMutation, matchComparison } from './accounts.mjs';
import {
  advanceDuel, BEST_OF_OPTIONS, createDuel, duelView, forfeitDuel, isPlayableSong, readyDuel, readyDuelAudio,
  submitDuelGuess, unlockedSongTracks,
} from './duel.mjs';
import { guestHasClaim, guestIdFor } from './guest-results.mjs';
import { DEFAULT_PLAYER_COUNT, matchKeyFor, queueSettings } from './match-settings.mjs';
import { onlineResultNames } from './result-details.mjs';
import { COMPLETED_TTL, OnlineStore } from './rooms.mjs';
import { presenceResponse } from './presence.mjs';
import { socialResponse } from './social.mjs';
import { soloResponse } from './solo.mjs';

const PREFIX = '/api/online/';
const CODE_ALPHABET = '23456789ABCDEFGHJKLMNPQRSTUVWXYZ';
const MAX_BODY_BYTES = 4096;
const MAX_ATTEMPTS = 6;
const catalogCache = new WeakMap();
const FEVER_MANIFEST = '/data/fever-clips.json';
const FEVER_SOURCE = /^\/audio\/fever\/[a-z0-9][a-z0-9_.-]*\.(webm|mp3|m4a|ogg|wav|flac)$/i;
export const MATCH_INTRO_MS = 8_000;

class ApiError extends Error {
  constructor(code, status = 400) {
    super(code);
    this.status = status;
  }
}

function json(data, status = 200) {
  return Response.json(data, { status, headers: { 'Cache-Control': 'no-store' } });
}

async function readBody(request) {
  if (!request.body) return {};
  if (!request.headers.get('content-type')?.startsWith('application/json')) throw new ApiError('invalid_request');
  const reader = request.body.getReader();
  const buffer = new Uint8Array(MAX_BODY_BYTES);
  let size = 0;
  while (true) {
    const { value, done } = await reader.read();
    if (done) break;
    if (size + value.length > buffer.length) {
      await reader.cancel();
      throw new ApiError('body_too_large', 413);
    }
    buffer.set(value, size);
    size += value.length;
  }
  try {
    const payload = JSON.parse(new TextDecoder().decode(buffer.subarray(0, size)));
    if (!payload || typeof payload !== 'object' || Array.isArray(payload)) throw new Error();
    return payload;
  } catch {
    throw new ApiError('invalid_request');
  }
}

function roomCode() {
  return Array.from(crypto.getRandomValues(new Uint8Array(6)), value => CODE_ALPHABET[value % CODE_ALPHABET.length]).join('');
}

function parseCode(input) {
  if (typeof input !== 'string') throw new ApiError('invalid_room_code');
  const code = input.trim().toUpperCase();
  if (code.length !== 6 || [...code].some(letter => !CODE_ALPHABET.includes(letter))) throw new ApiError('invalid_room_code');
  return code;
}

function random() {
  return crypto.getRandomValues(new Uint32Array(1))[0] / 2 ** 32;
}

async function readFeverClips(assets, origin) {
  const clips = Object.create(null);
  try {
    const response = await assets.fetch(new Request(new URL(FEVER_MANIFEST, origin)));
    if (!response.ok) return clips;
    const manifest = await response.json();
    for (const [id, clip] of Object.entries(manifest ?? {})) {
      const { src, duration } = clip ?? {};
      if (typeof src === 'string' && FEVER_SOURCE.test(src) && Number.isFinite(duration) && duration >= 1 && duration <= 30) {
        clips[id] = { src, duration };
      }
    }
  } catch (error) {
    console.warn('Fever clips unavailable:', error);
  }
  return clips;
}

async function readCatalog(assets, origin) {
  const data = ['characters', 'songs', 'published-tracks', 'voice-actors'].map(async key => {
    const response = await assets.fetch(new Request(new URL('/data/' + key + '.json', origin)));
    if (key === 'voice-actors' && response.status === 404) return [];
    if (!response.ok) throw new Error('Cannot load quiz catalog');
    return response.json();
  });
  const [character, songs, published, voice, fever] = await Promise.all([...data, readFeverClips(assets, origin)]);
  return { character, song: songs.catalog, voice, published, fever };
}

function catalogFor(env, url) {
  if (!catalogCache.has(env.ASSETS)) {
    const promise = readCatalog(env.ASSETS, url.origin).catch(error => {
      catalogCache.delete(env.ASSETS);
      throw error;
    });
    catalogCache.set(env.ASSETS, promise);
  }
  return catalogCache.get(env.ASSETS);
}

function playEntries(catalog, mode, track, pool = 'all') {
  if (mode !== 'song') return characterPoolEntries(catalog[mode], pool);
  const songs = songPoolEntries(catalog.song, pool);
  if (track == null) {
    return songs.map(song => ({
      ...song, tracks: songTrackPaths(catalog.published, song.id, song.openingTrack), fever: catalog.fever[song.id],
    }));
  }
  const candidates = track === 'random' ? ORIGINAL_SONG_TRACKS : [track];
  return songs.map(song => {
    const tracks = {};
    for (const choice of candidates) {
      const path = publishedTrackPath(catalog.published, song.id, choice);
      if (path) tracks[choice] = path;
    }
    return { ...song, tracks, fever: catalog.fever[song.id] };
  });
}

function validateEntries(mode, entries, legacySong) {
  if (mode !== 'song' && !entries.length) throw new ApiError(mode === 'voice' ? 'no_voice_actors' : 'no_characters', 409);
  if (mode === 'song' && !entries.some(entry => isPlayableSong(entry, legacySong))) {
    throw new ApiError('no_song_tracks', 409);
  }
}

function requestedDifficulty({ mode, difficulty }) {
  if (mode !== 'song') return undefined;
  if (difficulty === undefined) return 'veteran';
  if (!isSongDifficulty(difficulty)) throw new ApiError('invalid_settings');
  return difficulty;
}

function requestedPlayerCount({ playerCount = DEFAULT_PLAYER_COUNT }) {
  if (![2, 3, 4].includes(playerCount)) throw new ApiError('invalid_settings');
  return playerCount;
}

function roomCapacity(room) {
  return room.playerCount ?? DEFAULT_PLAYER_COUNT;
}

function isRoomMember(room, playerId) {
  const players = room.duel?.players ?? room.players;
  return players.some(player => player.id === playerId && !player.forfeited);
}

function canExchangeStamps(room) {
  const players = room.duel?.players ?? room.players;
  return players.filter(player => !player.forfeited).length >= 2;
}

function finishedStampUntil(room, expiresAt) {
  if (room.duel?.status === 'finished' && expiresAt !== undefined && canExchangeStamps(room)) {
    return expiresAt - COMPLETED_TTL + STAMP_TTL_MS;
  }
}

function settings(body, catalog, { difficulty, playerCount }) {
  const { mode, bestOf } = body;
  if (!['character', 'song', 'voice'].includes(mode) || !BEST_OF_OPTIONS.includes(bestOf)) throw new ApiError('invalid_settings');
  // Accept the old client's setting while starting new song rooms with the same track stages.
  if (mode === 'song' && body.track != null && !['random', ...ORIGINAL_SONG_TRACKS].includes(body.track)) {
    throw new ApiError('invalid_settings');
  }
  const track = mode === 'song' ? null : 'random';
  const requestedPool = body.pool ?? 'all';
  const pool = (mode === 'song' ? normalizeSongPool : normalizeCharacterPool)(requestedPool);
  if (!pool) throw new ApiError('invalid_settings');
  const entries = playEntries(catalog, mode, track, pool);
  validateEntries(mode, entries);
  return { mode, bestOf, track, pool, difficulty, playerCount };
}

function newPlayer(id, index) {
  return { id, name: '玩家 ' + index };
}

function newRoom(options, players) {
  return {
    code: roomCode(), mode: options.mode, bestOf: options.bestOf, track: options.track, pool: options.pool,
    ...(options.mode === 'song' && { difficulty: options.difficulty }),
    resultId: crypto.randomUUID(), hostId: players[0].id, playerCount: options.playerCount, players, duel: null,
  };
}

async function present(store, room, playerId, expiresAt) {
  const pool = room.pool ?? 'all';
  const playerCount = roomCapacity(room);
  const serverNow = Date.now();
  const stampUntil = finishedStampUntil(room, expiresAt);
  const stamps = (room.stamps ?? []).filter(stamp => serverNow - stamp.at < STAMP_TTL_MS && isRoomMember(room, stamp.from));
  const view = room.duel ? duelView(room.duel, { playerId }) : {
    mode: room.mode, status: 'waiting', bestOf: room.bestOf, winnerId: null, round: null,
    ...(room.mode === 'song' && { difficulty: room.difficulty ?? 'veteran' }),
    history: [], players: room.players.map(player => ({ ...player, score: 0 })),
  };
  if (view.status === 'finished') {
    const names = await onlineResultNames(store.db, view.players);
    view.players = view.players.map(player => {
      const username = names.get(player.id);
      return username ? { ...player, username } : player;
    });
  }
  return { room: {
    ...view, code: room.code, selfId: playerId, hostId: room.hostId, playerCount,
    ...(!room.duel && room.players.length === playerCount && room.intro && { intro: room.intro }),
    track: room.track, pool: room.mode === 'character' ? normalizeCharacterPool(pool) : normalizeSongPool(pool), serverNow,
    stamps, ...(stampUntil !== undefined && { stampUntil }),
  } };
}

function uniqueConflict(error) {
  return /unique constraint failed|constraint_unique|constraint_primarykey/i.test(String(error.message));
}

async function requireUnclaimedGuest(db, playerId) {
  if (!playerId.startsWith('account:') && await guestHasClaim(db, playerId)) {
    throw new ApiError('guest_claimed', 409);
  }
}

async function create(store, playerId, body, catalog, now) {
  const difficulty = requestedDifficulty(body);
  const playerCount = requestedPlayerCount(body);
  const active = await store.active(playerId, now);
  if (active) return present(store, active.room, playerId);
  const options = settings(body, catalog, { difficulty, playerCount });
  await store.releaseExpiredMembership(playerId, now);
  for (let attempt = 0; attempt < MAX_ATTEMPTS; attempt += 1) {
    const room = newRoom(options, [newPlayer(playerId, 1)]);
    try {
      if (!(await store.create(room, playerId, now))) throw new ApiError('guest_claimed', 409);
      return present(store, room, playerId);
    } catch (error) {
      if (!uniqueConflict(error)) throw error;
      const concurrent = await store.active(playerId, now);
      if (concurrent) return present(store, concurrent.room, playerId);
    }
  }
  throw new ApiError('please_retry', 409);
}

async function join(store, playerId, code, now, invitation) {
  await store.releaseExpiredMembership(playerId, now);
  for (let attempt = 0; attempt < MAX_ATTEMPTS; attempt += 1) {
    const result = await store.read(code, invitation ? Date.now() : now);
    if (invitation && (!result || result.room.resultId !== invitation.resultId
      || !isRoomMember(result.room, invitation.inviterId))) throw new ApiError('invite_unavailable', 409);
    if (!result) throw new ApiError('room_not_found', 404);
    const { room } = result;
    if (isRoomMember(room, playerId)) return present(store, room, playerId, result.expiresAt);
    await requireUnclaimedGuest(store.db, playerId);
    const playerCount = roomCapacity(room);
    if (room.duel || room.players.length >= playerCount) throw new ApiError('room_full', 409);
    const active = await store.active(playerId, now);
    if (active) throw new ApiError('active_room', 409);
    let index = 1;
    while (room.players.some(player => player.name === '玩家 ' + index)) index += 1;
    const players = [...room.players, newPlayer(playerId, index)];
    const intro = players.length === playerCount
      ? { autoStartAt: null, players: await matchComparison(store.db, players, room.mode) }
      : undefined;
    const next = { ...room, players, intro };
    try {
      const savedAt = invitation ? Date.now() : now;
      const change = { add: playerId, invitation };
      if (await store.save(result, next, savedAt, change)) return present(store, next, playerId);
    } catch (error) {
      if (!uniqueConflict(error)) throw error;
    }
  }
  throw new ApiError('please_retry', 409);
}

function offeredSettings(key) {
  const settings = queueSettings(key);
  return settings && matchKeyFor(settings) === key ? settings : null;
}

async function listQueueOffers(store, playerId, now) {
  const cohorts = await store.queueOffers(playerId, now);
  const offers = [];
  for (const cohort of cohorts) {
    const settings = offeredSettings(cohort.matchKey);
    if (settings && cohort.waiting < settings.playerCount) offers.push({ ...cohort, settings });
  }
  return { offers };
}

async function openMatchedRoom(store, playerIds, options, matchKey, queueSnapshot) {
  const players = playerIds.map((id, index) => newPlayer(id, index + 1));
  const room = newRoom(options, players);
  const comparison = await matchComparison(store.db, players, room.mode, { includeGuestStats: true });
  const pairedAt = Date.now();
  room.intro = { autoStartAt: pairedAt + MATCH_INTRO_MS, players: comparison };
  try {
    return await store.claimGroup(room, playerIds, matchKey, pairedAt, queueSnapshot) ? room : null;
  } catch (error) {
    if (!uniqueConflict(error)) throw error;
    return null;
  }
}

async function match(store, playerId, body, catalog, now, { offer = false, includeProgress = body.includeProgress === true } = {}) {
  const difficulty = requestedDifficulty(body);
  const playerCount = requestedPlayerCount(body);
  const active = await store.active(playerId, now);
  if (active) {
    if (offer) throw new ApiError('active_room', 409);
    return present(store, active.room, playerId);
  }
  const options = settings(body, catalog, { difficulty, playerCount });
  const key = matchKeyFor(options);
  await store.releaseExpiredMembership(playerId, now);
  await requireUnclaimedGuest(store.db, playerId);
  const queuedAt = offer ? Date.now() : now;
  const enqueued = await store.enqueue(playerId, key, queuedAt, offer ? playerCount : undefined);
  if (offer && !enqueued) {
    if (await store.active(playerId, Date.now())) throw new ApiError('active_room', 409);
    await requireUnclaimedGuest(store.db, playerId);
    throw new ApiError('queue_offer_unavailable', 409);
  }
  for (let attempt = 0; attempt < MAX_ATTEMPTS; attempt += 1) {
    const opponents = await store.opponents(playerId, key, Date.now(), playerCount - 1);
    if (opponents.length !== playerCount - 1) break;
    const room = await openMatchedRoom(store, [...opponents, playerId], options, key);
    if (room) return present(store, room, playerId);
    const assigned = await store.active(playerId, now);
    if (assigned) return present(store, assigned.room, playerId);
  }
  const assigned = await store.active(playerId, now);
  if (assigned) return present(store, assigned.room, playerId);
  await requireUnclaimedGuest(store.db, playerId);
  const response = offer ? { queued: true, settings: body } : { queued: true };
  if (!includeProgress) return response;
  const group = await store.queueGroup(key, Date.now(), playerCount);
  const waiting = group.length;
  const isHost = group[0]?.playerId === playerId;
  const progress = { waiting, playerCount, isHost, canStart: isHost && waiting >= 2 && waiting < playerCount };
  if (!group.some(({ playerId: member }) => member === playerId)) return { ...response, progress };

  const comparison = await matchComparison(store.db, group.map(({ playerId: id }) => ({ id })), options.mode, { includeGuestStats: true });
  const players = comparison.map(({ id, username, soloAccuracy, soloWinRate, onlineWinRate, soloGames, onlineGames }, index) => ({
    seat: index + 1, isSelf: id === playerId, username, soloAccuracy, soloWinRate, onlineWinRate, soloGames, onlineGames,
  }));
  return { ...response, progress: { ...progress, players } };
}

async function startQueue(store, playerId, catalog) {
  await requireUnclaimedGuest(store.db, playerId);
  const entry = await store.queueEntry(playerId, Date.now());
  const queuedSettings = offeredSettings(entry?.matchKey);
  if (!queuedSettings) {
    const active = await store.active(playerId, Date.now());
    if (active) return present(store, active.room, playerId);
    throw new ApiError('queue_not_found', 409);
  }
  const group = await store.queueGroup(entry.matchKey, Date.now(), queuedSettings.playerCount);
  if (!group.some(member => member.playerId === playerId && member.joinedAt === entry.joinedAt)) {
    const active = await store.active(playerId, Date.now());
    if (active) return present(store, active.room, playerId);
    throw new ApiError('queue_not_found', 409);
  }
  if (group[0].playerId !== playerId) throw new ApiError('queue_not_host', 403);
  if (group.length < 2) throw new ApiError('queue_not_ready', 409);
  const options = settings(queuedSettings, catalog, { difficulty: queuedSettings.difficulty, playerCount: group.length });
  const room = await openMatchedRoom(store, group.map(member => member.playerId), options, entry.matchKey,
    { capacity: queuedSettings.playerCount, players: group });
  if (room) return present(store, room, playerId);
  const active = await store.active(playerId, Date.now());
  if (active) return present(store, active.room, playerId);
  throw new ApiError('please_retry', 409);
}

function setWaitingAction(action, room, playerId, opts) {
  const autoStartAt = room.intro?.autoStartAt;
  if (action === 'room') {
    if (autoStartAt == null || opts.now < autoStartAt) return room;
  } else {
    if (action !== 'start' || autoStartAt != null) throw new ApiError('room_waiting', 409);
    if (playerId !== room.hostId) throw new ApiError('not_host', 403);
  }
  if (room.players.length !== roomCapacity(room)) throw new ApiError('waiting_for_player', 409);
  validateEntries(room.mode, opts.entries, opts.legacySong);
  return { ...room, intro: undefined, duel: createDuel({
    ...opts, now: autoStartAt ?? opts.now, mode: room.mode, bestOf: room.bestOf, players: room.players,
    difficulty: room.difficulty,
  }) };
}

function setDuelAction(action, duel, body, opts) {
  if (action === 'leave') return forfeitDuel(duel, opts);
  const next = advanceDuel(duel, opts);
  if (action === 'guess') {
    if (!Number.isInteger(body.roundNumber) || typeof body.guessId !== 'string' || !opts.entries.some(entry => entry.id === body.guessId)) {
      throw new ApiError('invalid_guess');
    }
    return submitDuelGuess(next, {
      ...opts, entryId: body.guessId, roundNumber: body.roundNumber, songStage: body.songStage,
    });
  }
  if (action === 'skip') {
    if (next.mode !== 'song' || !Number.isInteger(body.roundNumber)) throw new ApiError('invalid_guess');
    return submitDuelGuess(next, {
      ...opts, entryId: null, roundNumber: body.roundNumber, songStage: body.songStage,
    });
  }
  if (action === 'ready') {
    if (!Number.isInteger(body.roundNumber)) throw new ApiError('invalid_request');
    return readyDuel(next, { ...opts, roundNumber: body.roundNumber });
  }
  if (action === 'audio-ready') {
    if (!Number.isInteger(body.roundNumber)) throw new ApiError('invalid_request');
    return readyDuelAudio(next, { ...opts, roundNumber: body.roundNumber });
  }
  return next;
}

async function sendStamp(store, body, playerId, username) {
  const code = parseCode(body.code);
  const { stampId } = body;
  if (typeof stampId !== 'string' || !STAMP_IDS.has(stampId)) throw new ApiError('invalid_stamp');
  for (let attempt = 0; attempt < MAX_ATTEMPTS; attempt += 1) {
    const now = Date.now();
    const previous = await store.read(code, now);
    if (!previous) throw new ApiError('room_not_found', 404);
    const { room } = previous;
    if (!isRoomMember(room, playerId)) throw new ApiError('not_in_room', 403);
    if (!canExchangeStamps(room)) throw new ApiError('waiting_for_player', 409);
    const stampUntil = finishedStampUntil(room, previous.expiresAt);
    if (stampUntil !== undefined && now >= stampUntil) throw new ApiError('stamp_closed', 409);

    const recent = (room.stamps ?? []).filter(stamp => now - stamp.at < STAMP_TTL_MS);
    const cooling = recent.filter(stamp => now - stamp.at < STAMP_COOLDOWN_MS);
    // A full buffer of recent sends must not evict anyone's active cooldown.
    if (cooling.length >= STAMP_LIMIT || cooling.some(stamp => stamp.from === playerId)) {
      throw new ApiError('stamp_cooldown', 429);
    }
    const stamp = {
      id: (room.stampSeq ?? 0) + 1, from: playerId, stampId, at: now,
      ...(username && { username }),
    };
    const next = { ...room, stampSeq: stamp.id, stamps: [...recent, stamp].slice(-STAMP_LIMIT) };
    if (await store.saveStamp(previous, next, now)) return { stamp };
  }
  throw new ApiError('please_retry', 409);
}

async function roomAction(store, action, body, playerId, catalog) {
  const code = parseCode(body.code);
  for (let attempt = 0; attempt < MAX_ATTEMPTS; attempt += 1) {
    const now = Date.now();
    const previous = await store.read(code, now);
    if (!previous) throw new ApiError('room_not_found', 404);
    const { room } = previous;
    if (!isRoomMember(room, playerId)) throw new ApiError('not_in_room', 403);
    const opts = {
      playerId, now, random,
      legacySong: room.mode === 'song' && typeof room.track === 'string',
      entries: playEntries(catalog, room.mode, room.track, room.pool ?? 'all'),
    };
    if (action === 'leave' && !room.duel) {
      const players = room.players.filter(player => player.id !== playerId);
      const hostLeft = playerId === room.hostId;
      if (players.length === 0 || room.intro?.autoStartAt != null || (hostLeft && roomCapacity(room) === DEFAULT_PLAYER_COUNT)) {
        if (await store.close(previous)) return { left: true };
      } else {
        const next = { ...room, hostId: hostLeft ? players[0].id : room.hostId, intro: undefined, players };
        if (await store.save(previous, next, now, { remove: playerId })) return { left: true };
      }
      continue;
    }
    if (!room.duel) {
      const next = setWaitingAction(action, room, playerId, opts);
      if (next === room || await store.save(previous, next, now)) return present(store, next, playerId);
      continue;
    }
    const duel = setDuelAction(action, room.duel, body, opts);
    const next = duel === room.duel ? room : { ...room, duel };
    const membership = action === 'leave' ? { remove: playerId } : undefined;
    if (next !== room && !(await store.save(previous, next, now, membership))) continue;
    const expiresAt = duel.status === 'finished' && next !== room ? now + COMPLETED_TTL : previous.expiresAt;
    return action === 'leave' ? { left: true } : present(store, next, playerId, expiresAt);
  }
  throw new ApiError('please_retry', 409);
}

function isPrivateFeverAsset(pathname) {
  const parts = [];
  for (const segment of decodeURIComponent(pathname).split('/')) {
    if (!segment || segment === '.') continue;
    if (segment === '..') parts.pop();
    else parts.push(segment);
  }
  const normalized = '/' + parts.join('/');
  return normalized === FEVER_MANIFEST || normalized.startsWith('/audio/fever/');
}

async function streamCatalogAudio(assets, path, origin) {
  const response = await assets.fetch(new Request(new URL(path, origin)));
  const contentType = response.headers.get('content-type');
  if (!response.ok || !contentType?.startsWith('audio/')) throw new ApiError('audio_unavailable', 404);
  return new Response(response.body, { headers: { 'Content-Type': contentType, 'Cache-Control': 'no-store' } });
}

async function streamAudio(env, store, playerId, url, catalog) {
  const code = parseCode(url.searchParams.get('code'));
  const now = Date.now();
  const roomState = await store.read(code, now);
  const { room } = roomState ?? {};
  if (!room) throw new ApiError('room_not_found', 404);
  if (!isRoomMember(room, playerId)) throw new ApiError('not_in_room', 403);
  const round = room.duel?.round;
  if (room.mode !== 'song' || !round || String(round.number) !== url.searchParams.get('round')) {
    throw new ApiError('audio_unavailable', 404);
  }
  const requestedTrack = url.searchParams.get('track');
  if (requestedTrack === 'fever') {
    const { src, endAt } = round.fever ?? {};
    if (round.status !== 'ended' || typeof src !== 'string' || !FEVER_SOURCE.test(src) || !Number.isFinite(endAt) || now >= endAt) {
      throw new ApiError('audio_unavailable', 404);
    }
    return streamCatalogAudio(env.ASSETS, src, url.origin);
  }
  if (!round.track && (round.status !== 'playing' || round.deadlineAt === null || now >= round.deadlineAt)) {
    throw new ApiError('audio_unavailable', 404);
  }
  if (round.songTiming && String(round.songTiming.stage) !== url.searchParams.get('stage')) {
    throw new ApiError('audio_unavailable', 404);
  }
  const unlocked = unlockedSongTracks(room.duel, playerId);
  const track = requestedTrack ?? unlocked[0];
  if (!unlocked.includes(track)) throw new ApiError('audio_unavailable', 404);
  const path = publishedTrackPath(catalog.published, round.answerId, track);
  if (!path) throw new ApiError('audio_unavailable', 404);
  return streamCatalogAudio(env.ASSETS, path, url.origin);
}

const ROOM_ACTIONS = new Set(['room', 'start', 'guess', 'skip', 'ready', 'audio-ready', 'leave']);

export default {
  async fetch(request, env, ctx) {
    const url = new URL(request.url);
    const accountRoute = url.pathname.startsWith('/api/account/') || url.pathname === '/api/leaderboard';
    const presenceRoute = url.pathname.startsWith('/api/presence/');
    const socialRoute = url.pathname.startsWith('/api/social/');
    const soloRoute = url.pathname.startsWith('/api/solo/');
    if (!accountRoute && !presenceRoute && !socialRoute && !soloRoute && !url.pathname.startsWith(PREFIX)) {
      try {
        if (isPrivateFeverAsset(url.pathname)) return json({ error: 'not_found' }, 404);
      } catch {
        return json({ error: 'invalid_request' }, 400);
      }
      return env.ASSETS.fetch(request);
    }
    const action = url.pathname.slice(PREFIX.length);
    try {
      if (accountRoute) return await accountResponse(request, env.DB, readBody, env, ctx);
      if (presenceRoute) return await presenceResponse(request, env.DB, readBody);
      if (socialRoute) return await socialResponse(request, env.DB, readBody, {
        joinRoom: (accountId, code, invitation) =>
          join(new OnlineStore(env.DB), `account:${accountId}`, parseCode(code), Date.now(), invitation),
      });
      if (soloRoute) {
        const account = await accountFor(request, env.DB);
        const guestId = account ? null : await guestIdFor(request);
        if (!account && !guestId) throw new ApiError('unauthorized', 401);
        if (request.method === 'POST' && !isSameOriginMutation(request)) throw new ApiError('invalid_origin', 403);
        return await soloResponse(request, env.DB, account ?? { id: guestId, guest: true },
          await catalogFor(env, url), env.ASSETS, readBody);
      }
      if (action === 'health' && request.method === 'GET') {
        await env.DB.prepare('SELECT code FROM online_rooms LIMIT 1').first();
        return json({ online: true });
      }
      const read = action === 'audio' || action === 'queue-offers';
      if (request.method !== (read ? 'GET' : 'POST')) throw new ApiError('invalid_method', 405);
      const account = await accountFor(request, env.DB);
      if ((account || ['queue-offer', 'start-queue'].includes(action)) && !read && !isSameOriginMutation(request)) throw new ApiError('invalid_origin', 403);
      const playerId = account ? `account:${account.id}` : await guestIdFor(request);
      if (!playerId) throw new ApiError('unauthorized', 401);
      const store = new OnlineStore(env.DB);
      if (action === 'stamp') return json(await sendStamp(store, await readBody(request), playerId, account?.username));
      const now = Date.now();
      if (action === 'queue-offers') return json(await listQueueOffers(store, playerId, now));
      const catalog = await catalogFor(env, url);
      if (action === 'audio') return await streamAudio(env, store, playerId, url, catalog);
      const body = await readBody(request);
      if (['create', 'join', 'queue'].includes(action) && random() < .03) {
        ctx?.waitUntil(store.cleanup(now).catch(error => console.error('Online cleanup error:', error)));
      }
      if (action === 'create') return json(await create(store, playerId, body, catalog, now));
      if (action === 'join') return json(await join(store, playerId, parseCode(body.code), now));
      if (action === 'queue') return json(await match(store, playerId, body, catalog, now));
      if (action === 'queue-offer') {
        const settings = offeredSettings(body.matchKey);
        if (!settings) throw new ApiError('queue_offer_unavailable', 409);
        return json(await match(store, playerId, settings, catalog, Date.now(),
          { offer: true, includeProgress: body.includeProgress === true }));
      }
      if (action === 'start-queue') return json(await startQueue(store, playerId, catalog));
      if (action === 'cancel') {
        await store.cancel(playerId);
        const active = await store.active(playerId, now);
        return json(active ? await present(store, active.room, playerId) : { queued: false });
      }
      if (ROOM_ACTIONS.has(action)) return json(await roomAction(store, action, body, playerId, catalog));
      throw new ApiError('not_found', 404);
    } catch (error) {
      if (error instanceof ApiError) return json({ error: error.message }, error.status);
      console.error('Quiz API error:', error);
      return json({ error: 'server_error' }, 500);
    }
  },
};
