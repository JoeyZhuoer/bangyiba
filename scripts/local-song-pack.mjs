import { createHash } from 'node:crypto';
import { readFile, readdir, stat } from 'node:fs/promises';
import { resolve } from 'node:path';
import { songTrackOrder, TRACKS } from '../dist/audio.mjs';
import { BAND_NAMES } from '../dist/bands.mjs';

const SONG_DATA = '/data/songs.json';
const TRACK_DATA = '/data/published-tracks.json';
const FEVER_DATA = '/data/fever-clips.json';
const TRACK_PREFIX = '/audio/catalog/';
const FEVER_PREFIX = '/audio/fever/';
const SONG_ID = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
const FEVER_FILENAME = /^([a-z0-9]+(?:-[a-z0-9]+)*)-[a-f0-9]{16}\.webm$/;

function missingFile(error) {
  if (error.code !== 'ENOENT') throw error;
  return null;
}

async function readBaseJson(assets, pathname) {
  const response = await assets.fetch(new Request(new URL(pathname, 'http://127.0.0.1')));
  if (!response.ok) throw new Error('Missing base song asset: ' + pathname);
  return response.json();
}

async function readBaseFever(assets) {
  const response = await assets.fetch(new Request(new URL(FEVER_DATA, 'http://127.0.0.1')));
  return response.ok ? response.json() : {};
}

async function readPackFiles(directory) {
  const entries = await readdir(directory, { withFileTypes: true }).catch(error => missingFile(error) ?? []);
  return new Set(entries.filter(entry => entry.isFile()).map(entry => entry.name));
}

async function readPackJson(file, fallback) {
  return readFile(file, 'utf8').then(JSON.parse).catch(error => missingFile(error) ?? fallback);
}

function feverClip(id, clip) {
  const filename = typeof clip?.src === 'string' && clip.src.startsWith(FEVER_PREFIX)
    ? clip.src.slice(FEVER_PREFIX.length) : '';
  if (filename.match(FEVER_FILENAME)?.[1] !== id
    || !Number.isFinite(clip.duration) || clip.duration <= 0 || clip.duration > 30) return null;
  return filename;
}

function addPackEntries(songs, entries) {
  if (!Array.isArray(entries)) throw new Error('Local song catalog must be an array');
  const seen = new Set();
  for (const { id, title, band, aliases, source, albums, debutCompilation, gameRelease, openingTrack, releaseYear } of entries) {
    if (typeof id !== 'string' || !SONG_ID.test(id) || typeof title !== 'string' || !title.trim() || !Object.hasOwn(BAND_NAMES, band)
      || !Array.isArray(aliases) || !aliases.every(alias => typeof alias === 'string') || typeof source !== 'string' || !source
      || (albums !== undefined && (!Array.isArray(albums) || !albums.every(album => typeof album === 'string' && album.trim())))
      || (debutCompilation !== undefined && (typeof debutCompilation !== 'string' || !debutCompilation.trim()))
      || (gameRelease !== undefined && gameRelease !== true)
      || (openingTrack !== undefined && (typeof openingTrack !== 'string' || !Object.hasOwn(TRACKS, openingTrack)))
      || (releaseYear !== undefined && !Number.isInteger(releaseYear))) {
      throw new Error('Invalid local song catalog entry: ' + id);
    }
    if (seen.has(id)) throw new Error('Duplicate local song ID: ' + id);
    seen.add(id);
    songs.set(id, { ...songs.get(id), id, title, band, aliases, source,
      ...(albums !== undefined && { albums }), ...(debutCompilation !== undefined && { debutCompilation }),
      ...(gameRelease && { gameRelease }), ...(openingTrack !== undefined && { openingTrack }),
      ...(releaseYear !== undefined && { releaseYear }) });
  }
}

export function matchesETag(request, etag) {
  const validator = request.headers.get('If-None-Match');
  if (validator === '*') return true;
  const comparable = etag.replace(/^W\//, '');
  return (validator?.match(/(?:W\/)?"[^"]*"/g) ?? []).some(tag => tag.replace(/^W\//, '') === comparable);
}

function jsonResponse(request, body, revision, suffix) {
  const etag = `"${revision}-${suffix}"`;
  const headers = {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'public, no-cache',
    'ETag': etag,
    'X-Bangyiba-Catalog-Revision': revision,
  };
  if (matchesETag(request, etag)) return new Response(null, { status: 304, headers });
  headers['Content-Length'] = String(body.length);
  return new Response(request.method === 'HEAD' ? null : body, { headers });
}

export function usesSongPack(pathname) {
  return pathname === SONG_DATA || pathname === TRACK_DATA || pathname.startsWith(TRACK_PREFIX)
    || pathname.startsWith('/api/solo/')
    || (pathname.startsWith('/api/online/') && pathname !== '/api/online/health' && pathname !== '/api/online/stamp'
      && pathname !== '/api/online/queue-offers');
}

async function fileRevision(file) {
  const info = await stat(file).catch(missingFile);
  return info && [info.ino, info.mtimeMs, info.size];
}

// Reuse the asset object until the pack changes so the Worker can cache one catalog
// per snapshot. While the batch is running, completed sets appear on refresh.
export function localSongPack(baseAssets, packs, { baseRoot, recheckMs = 0 } = {}) {
  const sources = packs.map(({ root, assets }) => ({
    assets, catalogFile: resolve(root, 'catalog.json'), clipsDir: resolve(root, 'preview', 'audio', 'catalog'),
    feverFile: resolve(root, 'fever.json'), feverDir: resolve(root, 'preview', 'audio', 'fever'),
  }));
  let current;
  let revision;
  let nextCheck = 0;
  let pending;

  async function refresh() {
    const baseFiles = baseRoot ? [resolve(baseRoot, '.' + SONG_DATA), resolve(baseRoot, '.' + TRACK_DATA)] : [];
    const [baseRevisions, baseFeverRevision, ...packRevisions] = await Promise.all([
      Promise.all(baseFiles.map(fileRevision)),
      baseRoot && fileRevision(resolve(baseRoot, '.' + FEVER_DATA)),
      ...sources.map(({ catalogFile, clipsDir, feverFile, feverDir }) =>
        Promise.all([catalogFile, clipsDir, feverFile, feverDir].map(fileRevision))),
    ]);
    if (!packs.length && baseRevisions.some(info => !info)) {
      current = baseAssets;
      revision = undefined;
      return current;
    }
    const sourceRevisions = [baseRevisions, baseFeverRevision, ...packRevisions];
    const nextRevision = JSON.stringify(sourceRevisions);
    if (current && nextRevision === revision) return current;

    const [base, published, ...localSources] = await Promise.all([
      readBaseJson(baseAssets, SONG_DATA),
      readBaseJson(baseAssets, TRACK_DATA),
      ...sources.map(async ({ assets, catalogFile, clipsDir, feverFile, feverDir }, index) => {
        const hasFever = packRevisions[index][2] && packRevisions[index][3];
        const [catalog, available, fever, feverFiles] = await Promise.all([
          readPackJson(catalogFile, []),
          readPackFiles(clipsDir),
          hasFever ? readPackJson(feverFile, {}) : {},
          hasFever ? readPackFiles(feverDir) : new Set(),
        ]);
        return { assets, catalog, available, fever, feverFiles };
      }),
    ]);
    const songs = new Map(base.catalog.map(entry => [entry.id, entry]));
    for (const { catalog } of localSources) addPackEntries(songs, catalog);

    const selected = new Map();
    for (const { assets, available } of localSources) {
      for (const { id, openingTrack = 'drums' } of songs.values()) {
        if (!available.has(`${id}-${openingTrack}.webm`)) continue;
        const tracks = songTrackOrder(openingTrack).filter(track => available.has(`${id}-${track}.webm`));
        if (!tracks.length) continue;
        // Choose one pack per song so all clips come from the same mix and timestamp.
        if (tracks.length >= (selected.get(id)?.tracks.length ?? 0)) selected.set(id, { assets, tracks });
      }
    }

    const localPaths = new Map();
    for (const [id, { assets, tracks }] of selected) {
      published[id] = Object.fromEntries(tracks.map(track => {
        const path = TRACK_PREFIX + id + '-' + track + '.webm';
        localPaths.set(path, assets);
        return [track, '.' + path];
      }));
    }

    const baseFever = baseFeverRevision ? await readBaseFever(baseAssets) : {};
    const feverClips = Object.create(null);
    for (const [id, clip] of Object.entries(baseFever)) {
      if (songs.has(id) && feverClip(id, clip)) feverClips[id] = clip;
    }
    for (const { assets, fever, feverFiles } of localSources) {
      for (const filename of feverFiles) {
        // Active rooms can still refer to the former hash after a pack update.
        if (songs.has(filename.match(FEVER_FILENAME)?.[1])) localPaths.set(FEVER_PREFIX + filename, assets);
      }
      for (const [id, clip] of Object.entries(fever)) {
        if (!songs.has(id) || !feverFiles.has(feverClip(id, clip))) continue;
        const { src, duration } = clip;
        feverClips[id] = { src, duration };
      }
    }

    const songData = Buffer.from(JSON.stringify({ ...base, catalog: [...songs.values()] }));
    const trackData = Buffer.from(JSON.stringify(published));
    const feverData = Buffer.from(JSON.stringify(feverClips));
    const catalogRevision = createHash('sha256').update(songData).update('\0').update(trackData).digest('hex');
    const binding = {
      async fetch(resource, init) {
        const request = resource instanceof Request && !init ? resource : new Request(resource, init);
        if (request.method !== 'GET' && request.method !== 'HEAD') return baseAssets.fetch(request);
        const { pathname } = new URL(request.url);
        if (pathname === SONG_DATA) return jsonResponse(request, songData, catalogRevision, 'songs');
        if (pathname === TRACK_DATA) return jsonResponse(request, trackData, catalogRevision, 'tracks');
        if (pathname === FEVER_DATA) return new Response(request.method === 'HEAD' ? null : feverData, {
          headers: { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' },
        });
        return (localPaths.get(pathname) ?? baseAssets).fetch(request);
      },
    };
    revision = nextRevision;
    current = binding;
    return binding;
  }

  return async function getAssets() {
    if (pending) return pending;
    if (current && Date.now() < nextCheck) return current;
    pending = refresh().finally(() => {
      nextCheck = Date.now() + recheckMs;
      pending = undefined;
    });
    return pending;
  };
}
