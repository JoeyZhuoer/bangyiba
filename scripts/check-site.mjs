import assert from 'node:assert/strict';
import { readFile, readdir, stat } from 'node:fs/promises';
import { publishedTrackPath, TRACKS } from '../dist/audio.mjs';
import { BAND_NAMES, INSTRUMENT_NAMES } from '../dist/bands.mjs';

const dist = new URL('../dist/', import.meta.url);
const json = async file => JSON.parse(await readFile(new URL(file, dist), 'utf8'));
const [characters, { catalog }, published, voices] = await Promise.all([
  json('data/characters.json'), json('data/songs.json'), json('data/published-tracks.json'), json('data/voice-actors.json'),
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
entryIds(voices);
const rolesById = new Map(characters.map(role => [role.id, role]));
for (const actor of voices) {
  assert.equal(rolesById.get(actor.roleId)?.band, actor.band, 'Voice actor band differs from ' + actor.roleId);
  assert.ok(actor.zh && actor.jp && actor.castSource, 'Incomplete voice actor ' + actor.id);
  if (actor.birthDate) {
    assert.equal(new Date(actor.birthDate).toISOString().slice(0, 10), actor.birthDate);
    assert.equal(actor.birthDate.slice(5), actor.birthday);
  }
  if (actor.height !== undefined) {
    assert.ok(Number.isFinite(actor.height) && actor.height > 0, 'Invalid height for ' + actor.id);
  }
  if (actor.heightSource !== undefined) {
    assert.match(actor.heightSource, /^https:\/\//, 'Invalid height source for ' + actor.id);
  }
  if (actor.instruments !== undefined) {
    assert.ok(Array.isArray(actor.instruments) && actor.instruments.length > 0, 'Empty band role for ' + actor.id);
    assert.ok(actor.instruments.every(role => Object.hasOwn(INSTRUMENT_NAMES, role)), 'Invalid band role for ' + actor.id);
  }
  if (actor.birthday || actor.agency || actor.origin) {
    assert.ok(actor.profileSources?.length, 'Missing profile source for ' + actor.id);
  }
}
const catalogIds = entryIds(catalog);
const catalogBands = new Set(characters.map(entry => entry.band));
assert.deepEqual([...catalogBands].sort(), Object.keys(BAND_NAMES).sort(), 'Band themes and character roster differ');
for (const song of catalog) {
  assert.ok(catalogBands.has(song.band), 'Unknown song band for ' + song.id);
  if (song.albums !== undefined) {
    assert.ok(Array.isArray(song.albums) && song.albums.every(album => typeof album === 'string' && album.trim()), 'Invalid albums for ' + song.id);
    assert.equal(new Set(song.albums).size, song.albums.length, 'Duplicate album for ' + song.id);
  }
  if (song.releaseYear !== undefined) {
    assert.ok(Number.isInteger(song.releaseYear) && song.releaseYear > 0, 'Invalid release year for ' + song.id);
  }
  if (song.openingTrack !== undefined) {
    assert.ok(typeof song.openingTrack === 'string' && Object.hasOwn(TRACKS, song.openingTrack), 'Invalid opening track for ' + song.id);
    if (Object.hasOwn(published, song.id)) {
      assert.ok(publishedTrackPath(published, song.id, song.openingTrack), 'Missing opening track for ' + song.id);
    }
  }
}
for (const entry of characters) {
  assert.ok(entry.instruments.every(instrument => Object.hasOwn(INSTRUMENT_NAMES, instrument)), 'Unlabelled instrument for ' + entry.id);
  assert.ok(entry.zh && entry.jp && entry.band && entry.instruments.length && entry.source, `Incomplete character ${entry.id}`);
  assert.match(entry.birthday, /^(0[1-9]|1[0-2])-(0[1-9]|[12]\d|3[01])$/);
  assert.equal(new Date(`2000-${entry.birthday}T00:00:00Z`).toISOString().slice(5, 10), entry.birthday);
  if (entry.age != null) assert.ok(Number.isInteger(entry.age) && entry.age > 0, 'Invalid age for ' + entry.id);
  if (entry.ageAsOf !== undefined) {
    assert.ok(entry.age > 0 && entry.clueSources?.age, 'Missing age or source for ' + entry.id);
    assert.match(entry.ageAsOf, /^(0[1-9]|1[0-2])-(0[1-9]|[12]\d|3[01])$/);
    assert.equal(new Date(`2000-${entry.ageAsOf}T00:00:00Z`).toISOString().slice(5, 10), entry.ageAsOf);
  }
  if (entry.ageRange !== undefined) {
    const range = entry.ageRange;
    assert.ok(Array.isArray(range) && range.length === 2 && range.every(age => Number.isInteger(age) && age > 0)
      && range[0] < range[1] && entry.age == null && entry.clueSources?.age, 'Invalid age estimate for ' + entry.id);
  }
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
