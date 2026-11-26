import { readFile, readdir, stat } from 'node:fs/promises';
import { resolve } from 'node:path';
import { TRACKS } from '../dist/audio.mjs';
import { BAND_NAMES } from '../dist/bands.mjs';

const SONG_DATA = '/data/songs.json';
const TRACK_DATA = '/data/published-tracks.json';
const TRACK_PREFIX = '/audio/catalog/';
const TRACK_KEYS = Object.keys(TRACKS);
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
  for (const { id, title, band, aliases, source } of entries) {
    if (typeof id !== 'string' || !SONG_ID.test(id) || typeof title !== 'string' || !title.trim() || !Object.hasOwn(BAND_NAMES, band)
      || !Array.isArray(aliases) || !aliases.every(alias => typeof alias === 'string') || typeof source !== 'string' || !source) {
      throw new Error('Invalid local song catalog entry: ' + id);
    }
    if (seen.has(id)) throw new Error('Duplicate local song ID: ' + id);
    seen.add(id);
    songs.set(id, { id, title, band, aliases, source });
  }
}

function jsonResponse(data, method) {
  return new Response(method === 'HEAD' ? null : JSON.stringify(data), {
    headers: { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' },
  });
}

// Reuse the asset object until the pack changes so the Worker can cache one catalog
// per snapshot. While the batch is running, completed sets appear on refresh.
export function localSongPack(baseAssets, packRoot, previewAssets) {
  const catalogFile = resolve(packRoot, 'catalog.json');
  const clipsDir = resolve(packRoot, 'preview', 'audio', 'catalog');
  let current;
  let revision;

  return async function getAssets() {
    const [catalogStat, clipsStat] = await Promise.all([
      stat(catalogFile).catch(missingFile),
      stat(clipsDir).catch(missingFile),
    ]);
    const nextRevision = [catalogStat?.mtimeMs, catalogStat?.size, clipsStat?.mtimeMs].join(':');
    if (current && nextRevision === revision) return current;

    const [base, published, localCatalog, files] = await Promise.all([
      readBaseJson(baseAssets, SONG_DATA),
      readBaseJson(baseAssets, TRACK_DATA),
      readFile(catalogFile, 'utf8').then(JSON.parse).catch(error => missingFile(error) ?? []),
      readdir(clipsDir, { withFileTypes: true }).catch(error => missingFile(error) ?? []),
    ]);
    const available = new Set(files.filter(file => file.isFile()).map(file => file.name));
    const songs = new Map(base.catalog.map(entry => [entry.id, entry]));
    addPackEntries(songs, localCatalog);

    const localPaths = new Set();
    for (const id of songs.keys()) {
      const names = TRACK_KEYS.map(track => id + '-' + track + '.webm');
      if (!names.every(name => available.has(name))) continue;

      const tracks = {};
      for (const [index, track] of TRACK_KEYS.entries()) {
        const path = TRACK_PREFIX + names[index];
        tracks[track] = '.' + path;
        localPaths.add(path);
      }
      published[id] = tracks;
    }

    const binding = {
      async fetch(resource, init) {
        const request = resource instanceof Request && !init ? resource : new Request(resource, init);
        if (request.method !== 'GET' && request.method !== 'HEAD') return baseAssets.fetch(request);
        const { pathname } = new URL(request.url);
        if (pathname === SONG_DATA) return jsonResponse({ ...base, catalog: [...songs.values()] }, request.method);
        if (pathname === TRACK_DATA) return jsonResponse(published, request.method);
        if (localPaths.has(pathname)) return previewAssets.fetch(request);
        return baseAssets.fetch(request);
      },
    };
    revision = nextRevision;
    current = binding;
    return binding;
  };
}
