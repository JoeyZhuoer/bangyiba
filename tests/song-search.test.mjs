import assert from 'node:assert/strict';
import test from 'node:test';
import { searchSongEntries } from '../dist/song-search.mjs';

const otoichie = { id: 'otoichie', band: 'mygo', title: '音一会', aliases: ['Otoichie'] };
const mygo = [otoichie, ...Array.from({ length: 12 }, (_, index) => ({
  id: `mygo-${index}`, band: 'mygo', title: index ? `Title ${index}` : '音一会 live',
}))];
const poppin = { id: 'kizuna-music', band: 'poppin-party', title: 'キズナミュージック♪', aliases: ['Kizuna Music'] };
const ras = { id: 'unstoppable', band: 'raise-a-suilen', title: 'UNSTOPPABLE' };
const millsage = { id: 'odd-dice', band: 'millsage', title: 'Odd Dice' };
const other = { id: 'other-track', band: 'afterglow', title: 'Otoichie' };
const pool = [other, ras, ...mygo, millsage, poppin];

test('band-only song searches return every entry from that band in the active pool', () => {
  assert.deepEqual(searchSongEntries(pool, '  MyGo!!!!!!!!  '), { entries: mygo, bandOnly: true });
  assert.deepEqual(searchSongEntries(pool, 'マイゴ'), { entries: mygo, bandOnly: true });
  assert.deepEqual(searchSongEntries(pool, 'ミルサージュ'), { entries: [millsage], bandOnly: true });
  assert.deepEqual(searchSongEntries(pool, 'poppin-party'), { entries: [poppin], bandOnly: true });
  assert.deepEqual(searchSongEntries([other], 'MyGO!!!!!'), { entries: [], bandOnly: true });
});

test('band-prefixed searches rank titles and aliases only within the named band', () => {
  assert.deepEqual(searchSongEntries(pool, 'MyGo!!!! 音一会'), { entries: [otoichie, mygo[1]], bandOnly: false });
  assert.deepEqual(searchSongEntries(pool, 'ＭｙＧＯ！！！！　Ｏｔｏｉｃｈｉｅ'), { entries: [otoichie], bandOnly: false });
  assert.deepEqual(searchSongEntries(pool, 'Poppin’ Party Kizuna Music'), { entries: [poppin], bandOnly: false });
  assert.deepEqual(searchSongEntries(pool, 'RAISE  A SUILEN - unstop'), { entries: [ras], bandOnly: false });
  assert.deepEqual(searchSongEntries(pool, 'レイズ ア スイレン UNSTOPPABLE'), { entries: [ras], bandOnly: false });
  assert.deepEqual(searchSongEntries([other], 'MyGO!!!! Otoichie'), { entries: [], bandOnly: false });
});

test('title-only searches use the existing search ranking and ignore blank input', () => {
  assert.deepEqual(searchSongEntries(pool, 'Ｏｔｏｉｃｈｉｅ'), { entries: [other, otoichie], bandOnly: false });
  assert.deepEqual(searchSongEntries(pool, 'Kizuna'), { entries: [poppin], bandOnly: false });
  assert.deepEqual(searchSongEntries(pool, '  !!!  '), { entries: [], bandOnly: false });
});
