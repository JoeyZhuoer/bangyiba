import assert from 'node:assert/strict';
import test from 'node:test';
import { BAND_NAMES } from '../dist/bands.mjs';
import {
  characterPoolBands, characterPoolEntries, characterPoolId, characterPoolName, normalizeCharacterPool,
} from '../dist/song-pools.mjs';

test('character pools round-trip established presets and any set of bands in display order', () => {
  const everyBand = Object.keys(BAND_NAMES);
  for (const pool of ['all', 'bangdream', 'our-notes', ...everyBand]) {
    const bands = characterPoolBands(pool);
    assert.equal(characterPoolId([...bands].reverse()), pool);
    assert.equal(normalizeCharacterPool(bands.join('+')), pool);
  }
  assert.deepEqual(characterPoolBands('mygo+roselia'), ['roselia', 'mygo']);
  assert.equal(characterPoolId(['mygo', 'roselia', 'mygo']), 'roselia+mygo');
  assert.equal(characterPoolName('mygo+roselia'), 'Roselia、MyGO!!!!!');
  assert.equal(characterPoolName('all'), '全角色池');
  assert.equal(characterPoolName('our-notes'), 'Our Notes');
  assert.equal(characterPoolName('roselia'), 'Roselia');
});

test('character pools reject unknown or malformed selections and filter bands precisely', () => {
  const entries = Object.keys(BAND_NAMES).map(band => ({ id: band, band }));
  assert.deepEqual(characterPoolEntries(entries, 'ave-mujica+roselia').map(entry => entry.id), ['roselia', 'ave-mujica']);
  assert.equal(characterPoolEntries(entries, 'all'), entries);
  assert.equal(characterPoolId([]), null);
  assert.equal(characterPoolId(['mygo', 'invalid']), null);
  for (const pool of [null, 'all+roselia', 'mygo++roselia', 'mygo+mygo', 'Roselia', 'mygo+unknown', ['mygo']]) {
    assert.equal(characterPoolBands(pool), null);
    assert.equal(normalizeCharacterPool(pool), null);
    assert.deepEqual(characterPoolEntries(entries, pool), []);
    assert.equal(characterPoolName(pool), '');
  }
});
