import { createHash } from 'node:crypto';
import { readFile, readdir, stat } from 'node:fs/promises';
import { resolve } from 'node:path';
import { songTrackOrder, TRACKS } from '../dist/audio.mjs';
import { BAND_NAMES } from '../dist/bands.mjs';

const SONG_DATA = '/data/songs.json';
const TRACK_DATA = '/data/published-tracks.json';
const TRACK_PREFIX = '/audio/catalog/';
const SONG_ID = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;

function missingFile(error) {
  if (error.code !== 'ENOENT') throw error;
  return null;
}

async function readBaseJson(assets, pathname) {
  const response = await assets.fetch(new Request(new URL(pathname, 'http://127.0.0.1')));
  if (!response.ok) throw new Error('Missing base song asset: ' + pathname);
  return response.json();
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
  }));
  let current;
  let revision;
  let nextCheck = 0;
  let pending;

  async function refresh() {
    const baseFiles = baseRoot ? [resolve(baseRoot, '.' + SONG_DATA), resolve(baseRoot, '.' + TRACK_DATA)] : [];
    const [baseRevisions, ...packRevisions] = await Promise.all([
      Promise.all(baseFiles.map(fileRevision)),
      ...sources.map(({ catalogFile, clipsDir }) => Promise.all([fileRevision(catalogFile), fileRevision(clipsDir)])),
    ]);
    if (!packs.length && baseRevisions.some(info => !info)) {
      current = baseAssets;
      revision = undefined;
      return current;
    }
    const sourceRevisions = [baseRevisions, ...packRevisions];
    const nextRevision = JSON.stringify(sourceRevisions);
    if (current && nextRevision === revision) return current;

    const [base, published, ...localSources] = await Promise.all([
      readBaseJson(baseAssets, SONG_DATA),
      readBaseJson(baseAssets, TRACK_DATA),
      ...sources.map(async ({ assets, catalogFile, clipsDir }) => {
        const [catalog, files] = await Promise.all([
          readFile(catalogFile, 'utf8').then(JSON.parse).catch(error => missingFile(error) ?? []),
          readdir(clipsDir, { withFileTypes: true }).catch(error => missingFile(error) ?? []),
        ]);
        return { assets, catalog, available: new Set(files.filter(file => file.isFile()).map(file => file.name)) };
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

    const songData = Buffer.from(JSON.stringify({ ...base, catalog: [...songs.values()] }));
    const trackData = Buffer.from(JSON.stringify(published));
    const catalogRevision = createHash('sha256').update(songData).update('\0').update(trackData).digest('hex');
    const binding = {
      async fetch(resource, init) {
        const request = resource instanceof Request && !init ? resource : new Request(resource, init);
        if (request.method !== 'GET' && request.method !== 'HEAD') return baseAssets.fetch(request);
        const { pathname } = new URL(request.url);
        if (pathname === SONG_DATA) return jsonResponse(request, songData, catalogRevision, 'songs');
        if (pathname === TRACK_DATA) return jsonResponse(request, trackData, catalogRevision, 'tracks');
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
