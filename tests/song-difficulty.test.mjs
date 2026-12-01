import assert from 'node:assert/strict';
import { test } from 'node:test';
import { BAND_NAMES } from '../dist/bands.mjs';
import { chooseSong, isSongDifficulty, normalizeSongDifficulty } from '../dist/song-difficulty.mjs';
import { BAND_WEIGHTS, SONG_WEIGHTS } from '../dist/song-weights.mjs';

const funeuta = { id: 'funeuta', band: 'mygo' };
const silent = { id: 'silent', band: 'mygo' };
const killkiss = { id: 'killkiss', band: 'ave-mujica' };
const fireBird = { id: 'fire-bird', band: 'roselia' };

function draws(...values) {
  return () => {
    assert.ok(values.length, 'Unexpected random draw');
    return values.shift();
  };
}

test('the approved weight export contains every band and the adopted track scores', () => {
  assert.deepEqual(Object.keys(BAND_WEIGHTS).sort(), Object.keys(BAND_NAMES).sort());
  assert.deepEqual(BAND_WEIGHTS, {
    mygo: 15, roselia: 14, 'ave-mujica': 13, 'poppin-party': 12, 'raise-a-suilen': 9,
    afterglow: 7, 'pastel-palettes': 6, 'hello-happy-world': 5, morfonica: 5,
    yumemita: 8, millsage: 3, 'ikka-dumb-rock': 3,
  });
  const songScores = Object.values(SONG_WEIGHTS);
  assert.equal(songScores.length, 468);
  assert.ok(songScores.every(score => Number.isInteger(score) && score > 0));
  assert.equal(songScores.reduce((sum, score) => sum + score, 0), 2630);
  assert.equal(SONG_WEIGHTS.funeuta, 20);
  assert.equal(SONG_WEIGHTS.ichijitsusenshu, 18);
  assert.equal(SONG_WEIGHTS.ourai, 15);
  assert.equal(SONG_WEIGHTS.sepia, 11);
  assert.equal(SONG_WEIGHTS.utakotoba, 14);
  assert.equal(SONG_WEIGHTS['ave-mujica'], 20);
  assert.equal(SONG_WEIGHTS.killkiss, 24);
  assert.equal(SONG_WEIGHTS['fire-bird'], 36);
});

test('only normal and veteran are recognized as explicit difficulties', () => {
  for (const difficulty of ['normal', 'veteran']) {
    assert.equal(isSongDifficulty(difficulty), true);
    assert.equal(normalizeSongDifficulty(difficulty), difficulty);
  }
  for (const unknown of [undefined, null, '', 'hard', 1]) {
    assert.equal(isSongDifficulty(unknown), false);
    assert.equal(normalizeSongDifficulty(unknown), 'normal');
  }
});

test('normal draws a band, then draws a song using that band’s track weights', () => {
  const pool = [funeuta, killkiss, silent];
  const bandSplit = 15 / (15 + 13);
  const songSplit = 20 / (20 + 2);
  const justBelowSplit = draws(bandSplit - 0.001, songSplit - 0.001);
  const justAboveTrackSplit = draws(bandSplit - 0.001, songSplit + 0.001);
  const justAboveBandSplit = draws(bandSplit + 0.001, 0);
  assert.equal(chooseSong(pool, { difficulty: 'normal', random: justBelowSplit }), funeuta);
  assert.equal(chooseSong(pool, { difficulty: 'normal', random: justAboveTrackSplit }), silent);
  assert.equal(chooseSong(pool, { random: justAboveBandSplit }), killkiss);
});

test('veteran draws uniformly across songs in the selected pool', () => {
  const pool = [killkiss, funeuta, fireBird, silent];
  for (const [index, expected] of pool.entries()) {
    const difficulty = 'veteran';
    assert.equal(chooseSong(pool, { difficulty, random: draws(index / pool.length) }), expected);
    assert.equal(chooseSong(pool, { difficulty, random: draws((index + 0.999) / pool.length) }), expected);
  }
});

test('both difficulties exclude the last answer when there is another eligible song', () => {
  const pool = [funeuta, killkiss, silent];
  assert.equal(chooseSong([], { random: draws() }), null);
  assert.equal(chooseSong(pool, { previousId: funeuta.id, random: draws(0, 0) }), killkiss);
  assert.equal(chooseSong(pool, { previousId: funeuta.id, difficulty: 'veteran', random: draws(0) }), killkiss);
  assert.equal(chooseSong([funeuta], { previousId: funeuta.id, random: draws(0, 0) }), funeuta);
  assert.equal(chooseSong([funeuta], { previousId: funeuta.id, difficulty: 'veteran', random: draws(0) }), funeuta);
});

test('normal retains future tracks and bands with positive default weights', () => {
  const futureMygoSong = { id: 'constructor', band: 'mygo' };
  const futureBandSong = { id: 'new-track', band: 'toString' };
  const pool = [funeuta, futureMygoSong, futureBandSong];
  assert.equal(chooseSong(pool, { random: draws(0, 0.9) }), funeuta);
  assert.equal(chooseSong(pool, { random: draws(0, 0.92) }), futureMygoSong);
  assert.equal(chooseSong(pool, { random: draws(0.93, 0) }), funeuta);
  assert.equal(chooseSong(pool, { random: draws(0.95, 0) }), futureBandSong);
});

test('recency lowers track weights within a band and across bands without making older songs ineligible', () => {
  const recentIds = [funeuta.id, killkiss.id];
  const pool = [killkiss, funeuta, silent];
  assert.equal(chooseSong(pool, { random: draws(0.43, 0.8) }), killkiss);
  assert.equal(chooseSong(pool, { recentIds, random: draws(0.43, 0.8) }), silent);
  assert.equal(chooseSong(pool, { recentIds, random: draws(0, 0) }), killkiss);
  assert.equal(chooseSong(pool, { recentIds, random: draws(0.9, 0.1) }), funeuta);

  const difficulty = 'veteran';
  assert.equal(chooseSong(pool, { difficulty, random: draws(0.3) }), killkiss);
  assert.equal(chooseSong(pool, { difficulty, recentIds, random: draws(0.3) }), funeuta);
  assert.equal(chooseSong(pool, { difficulty, recentIds, random: draws(0.4) }), silent);
});
