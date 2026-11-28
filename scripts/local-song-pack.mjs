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

function jsonResponse(data, method) {
  return new Response(method === 'HEAD' ? null : JSON.stringify(data), {
    headers: { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' },
  });
}

// Reuse the asset object until the pack changes so the Worker can cache one catalog
// per snapshot. While the batch is running, completed sets appear on refresh.
export function localSongPack(baseAssets, packs) {
  const sources = packs.map(({ root, assets }) => ({
    assets, catalogFile: resolve(root, 'catalog.json'), clipsDir: resolve(root, 'preview', 'audio', 'catalog'),
  }));
  let current;
  let revision;

  return async function getAssets() {
    const sourceRevisions = await Promise.all(sources.map(async ({ catalogFile, clipsDir }) => {
      const [catalogStat, clipsStat] = await Promise.all([
        stat(catalogFile).catch(missingFile),
        stat(clipsDir).catch(missingFile),
      ]);
      return [catalogStat?.mtimeMs, catalogStat?.size, clipsStat?.mtimeMs];
    }));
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

    const binding = {
      async fetch(resource, init) {
        const request = resource instanceof Request && !init ? resource : new Request(resource, init);
        if (request.method !== 'GET' && request.method !== 'HEAD') return baseAssets.fetch(request);
        const { pathname } = new URL(request.url);
        if (pathname === SONG_DATA) return jsonResponse({ ...base, catalog: [...songs.values()] }, request.method);
        if (pathname === TRACK_DATA) return jsonResponse(published, request.method);
        return (localPaths.get(pathname) ?? baseAssets).fetch(request);
      },
    };
    revision = nextRevision;
    current = binding;
    return binding;
  };
}
