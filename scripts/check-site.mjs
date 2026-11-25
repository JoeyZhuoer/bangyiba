import assert from 'node:assert/strict';
import { readFile, readdir, stat } from 'node:fs/promises';
import { publishedTrackPath, TRACKS } from '../dist/audio.mjs';
import { BAND_NAMES, INSTRUMENT_NAMES } from '../dist/bands.mjs';

const dist = new URL('../dist/', import.meta.url);
const json = async file => JSON.parse(await readFile(new URL(file, dist), 'utf8'));
const [characters, { catalog }, published] = await Promise.all([
  json('data/characters.json'), json('data/songs.json'), json('data/published-tracks.json'),
]);

function entryIds(entries) {
  assert.ok(entries.length, 'Expected a populated catalog');
  const ids = new Set();
  for (const entry of entries) {
    assert.match(entry.id, /^[a-z0-9]+(?:-[a-z0-9]+)*$/);
    assert.ok(!ids.has(entry.id), `Duplicate ID ${entry.id}`);
    assert.ok(Array.isArray(entry.aliases), `Missing aliases for ${entry.id}`);
    ids.add(entry.id);
  }
  return ids;
}

async function validateFile(path) {
  const file = await stat(new URL(path, dist));
  assert.ok(file.isFile() && file.size > 0, `Missing or empty audio file ${path}`);
}

entryIds(characters);
const catalogIds = entryIds(catalog);
const catalogBands = new Set(characters.map(entry => entry.band));
assert.deepEqual([...catalogBands].sort(), Object.keys(BAND_NAMES).sort(), 'Band themes and character roster differ');
for (const entry of characters) {
  assert.ok(entry.instruments.every(instrument => Object.hasOwn(INSTRUMENT_NAMES, instrument)), 'Unlabelled instrument for ' + entry.id);
  assert.ok(entry.zh && entry.jp && entry.band && entry.instruments.length && entry.source, `Incomplete character ${entry.id}`);
  assert.match(entry.birthday, /^(0[1-9]|1[0-2])-(0[1-9]|[12]\d|3[01])$/);
  assert.equal(new Date(`2000-${entry.birthday}T00:00:00Z`).toISOString().slice(5, 10), entry.birthday);
}

assert.ok(published && typeof published === 'object' && !Array.isArray(published), 'Invalid track manifest');
const publishedFiles = new Set();
for (const [songId, tracks] of Object.entries(published)) {
  assert.ok(catalogIds.has(songId), `Unknown song ID ${songId}`);
  assert.ok(tracks && !Array.isArray(tracks) && Object.keys(tracks).length, `Empty tracks for ${songId}`);
  for (const track of Object.keys(tracks)) {
    const path = publishedTrackPath(published, songId, track);
    assert.ok(Object.hasOwn(TRACKS, track) && path, `Invalid path for ${songId}/${track}`);
    await validateFile(path);
    publishedFiles.add(path.split('/').at(-1));
  }
}
const catalogFiles = await readdir(new URL('audio/catalog/', dist)).catch(error => {
  if (error.code === 'ENOENT') return [];
  throw error;
});
assert.deepEqual(catalogFiles.sort(), [...publishedFiles].sort(), 'Published audio directory and track manifest differ');

console.log(characters.length + ' characters, ' + catalog.length + ' catalog songs, ' + publishedFiles.size + ' published catalog clips');
