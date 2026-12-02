import assert from 'node:assert/strict';
import test from 'node:test';
import { readFileSync } from 'node:fs';
import { searchSongEntries } from '../dist/song-search.mjs';
import { searchCharacterEntries } from '../dist/catalog-search.mjs';

const otoichie = { id: 'otoichie', band: 'mygo', title: '音一会', aliases: ['Otoichie'] };
const mygo = [otoichie, ...Array.from({ length: 12 }, (_, index) => ({
  id: `mygo-${index}`, band: 'mygo', title: index ? `Title ${index}` : '音一会 live',
}))];
const poppin = { id: 'kizuna-music', band: 'poppin-party', title: 'キズナミュージック♪', aliases: ['Kizuna Music'] };
const ras = { id: 'unstoppable', band: 'raise-a-suilen', title: 'UNSTOPPABLE' };
const millsage = { id: 'odd-dice', band: 'millsage', title: 'Odd Dice' };
const other = { id: 'other-track', band: 'afterglow', title: 'Otoichie' };
const pool = [other, ras, ...mygo, millsage, poppin];
// Representative titles and aliases from the deployed song-pack data.
const shusa = { id: 'afterglow-1798865381', band: 'afterglow', title: '独創収差', aliases: ['Dokusô-Shûsa'] };
const kiseki = { id: 'kiseki', band: 'roselia', title: '軌跡', aliases: ['Kiseki', '轨迹'] };
const noroshi = { id: 'noroshi', band: 'mygo', title: '無路矢', aliases: ['Noroshi', '无路矢'] };
const hiroimichi = { id: 'hiroimichi', band: 'mygo', title: '歩拾道', aliases: [] };
const blackBirthday = { id: 'black-birthday', band: 'ave-mujica', title: '黒のバースデイ', aliases: ['Black Birthday', 'Kuro no Birthday', '黑色生日'] };
const musica = { id: 'musica-caelestis', band: 'ave-mujica', title: '天球(そら)のMúsica', aliases: ['Musica Caelestis', 'Sora no Música', '天球のMúsica', '天球的Música'] };
const multilingual = [...pool, shusa, kiseki, noroshi, hiroimichi, blackBirthday, musica];

test('band-only song searches return every entry from that band in the active pool', () => {
  assert.deepEqual(searchSongEntries(pool, '  MyGo!!!!!!!!  '), { entries: mygo, bandOnly: true });
  assert.deepEqual(searchSongEntries(pool, 'マイゴ'), { entries: mygo, bandOnly: true });
  assert.deepEqual(searchSongEntries(pool, 'ミルサージュ'), { entries: [millsage], bandOnly: true });
  assert.deepEqual(searchSongEntries(pool, 'ﾐﾙさーじゅ'), { entries: [millsage], bandOnly: true });
  assert.deepEqual(searchSongEntries(pool, 'poppin-party'), { entries: [poppin], bandOnly: true });
  assert.deepEqual(searchSongEntries([other], 'MyGO!!!!!'), { entries: [], bandOnly: true });
});

test('band-prefixed searches rank titles and aliases only within the named band', () => {
  assert.deepEqual(searchSongEntries(pool, 'MyGo!!!! 音一会'), { entries: [otoichie, mygo[1]], bandOnly: false });
  assert.deepEqual(searchSongEntries(pool, 'ＭｙＧＯ！！！！：音一會'), { entries: [otoichie, mygo[1]], bandOnly: false });
  assert.deepEqual(searchSongEntries(pool, 'ＭｙＧＯ！！！！　Ｏｔｏｉｃｈｉｅ'), { entries: [otoichie], bandOnly: false });
  assert.deepEqual(searchSongEntries(pool, 'Poppin’ Party Kizuna Music'), { entries: [poppin], bandOnly: false });
  assert.deepEqual(searchSongEntries(pool, 'RAISE  A SUILEN - unstop'), { entries: [ras], bandOnly: false });
  assert.deepEqual(searchSongEntries(pool, 'レイズ ア スイレン UNSTOPPABLE'), { entries: [ras], bandOnly: false });
  assert.deepEqual(searchSongEntries(multilingual, 'ろぜりあ／軌蹟'), { entries: [kiseki], bandOnly: false });
  assert.deepEqual(searchSongEntries([other], 'MyGO!!!! Otoichie'), { entries: [], bandOnly: false });
});

test('song search folds width, accents, kana scripts, and historical or Chinese glyphs', () => {
  const cases = [
    ['音一會', otoichie],
    ['軌蹟', kiseki],
    ['无路矢', noroshi],
    ['ＤＯＫＵＳＯ　ＳＨＵＳＡ', shusa],
    ['きずな、みゅーじっく', poppin],
    ['ｷｽﾞﾅﾐｭｰｼﾞｯｸ', poppin],
    ['黑のばすでい', blackBirthday],
    ['天球的ＭＵＳＩＣＡ', musica],
  ];
  for (const [query, expected] of cases) assert.equal(searchSongEntries(multilingual, query).entries[0], expected, query);
});

test('titles and known aliases rank before wider matches and human-readable IDs', () => {
  const alternate = { id: 'different-alt', band: 'mygo', title: '別の歌', aliases: ['音一會'] };
  const prefixed = { id: 'prefix-alt', band: 'mygo', title: '音一會ライブ' };
  assert.deepEqual(searchSongEntries([prefixed, otoichie, alternate], '音一會').entries, [alternate, otoichie, prefixed]);
  const titled = { id: 'other-literal', band: 'afterglow', title: 'Hiroimichi Live' };
  assert.deepEqual(searchSongEntries([hiroimichi, titled], 'Hiroimichi').entries, [titled, hiroimichi]);
  assert.deepEqual(searchSongEntries(multilingual, 'ＭｙＧＯ　Ｈｉｒｏｉｍｉ').entries, [hiroimichi]);
  assert.deepEqual(searchSongEntries(multilingual, '1798865381').entries, []);
});

test('title-only searches use the existing search ranking and ignore blank input', () => {
  assert.deepEqual(searchSongEntries(pool, 'Ｏｔｏｉｃｈｉｅ'), { entries: [other, otoichie], bandOnly: false });
  assert.deepEqual(searchSongEntries(pool, 'Kizuna'), { entries: [poppin], bandOnly: false });
  assert.deepEqual(searchSongEntries(pool, '  !!!  '), { entries: [], bandOnly: false });
});

test('approved translations and romanizations find the original song and preserve title priority', () => {
  const rarity = { id: 'yumemita-dongara-gasshan', band: 'yumemita', title: 'どんがらがっしゃん' };
  const translated = { id: 'different', band: 'afterglow', title: '稀里哗啦' };
  const initials = { id: 'poppin-party-1801908143', band: 'poppin-party', title: 'イニシャル' };
  const entries = [rarity, translated, initials, poppin];
  assert.deepEqual(searchSongEntries(entries, '稀里哗啦').entries, [translated, rarity]);
  assert.deepEqual(searchSongEntries(entries, '梦限大MewType 稀里嘩啦').entries, [rarity]);
  assert.deepEqual(searchSongEntries(entries, 'Dongara Gasshan').entries, [rarity]);
  assert.deepEqual(searchSongEntries(entries, '羈絆音樂').entries, [poppin]);
  assert.deepEqual(searchSongEntries(entries, 'Kizuna Myūjikku').entries, [poppin]);
  assert.deepEqual(searchSongEntries(entries, '印尼蝦').entries, [initials]);
  assert.deepEqual(searchSongEntries(entries, '印尼').entries, []);
});

test('scoped and overlapping community song terms use the active band and require explicit selection', () => {
  const experience = { id: 'tokimeki-experience', band: 'poppin-party', title: 'ときめきエクスペリエンス！' };
  const sakura = { id: 'poppin-party-1800157645', band: 'poppin-party', title: 'SAKURA MEMORIES' };
  const tanebi = { id: 'funeuta', band: 'mygo', title: '焚音打' };
  const melody = { id: 'melody', band: 'mygo', title: '迷路日々' };
  const entries = [experience, sakura, tanebi, melody];
  assert.deepEqual(searchSongEntries(entries, '掉线神曲'), { entries: [experience, sakura], bandOnly: false, requiresSelection: true });
  assert.deepEqual(searchSongEntries(entries, '教程曲').entries, []);
  assert.deepEqual(searchSongEntries(entries, 'Poppin’Party 教程曲').entries, [experience]);
  assert.deepEqual(searchSongEntries(entries, '教程曲', { band: 'poppin-party' }).entries, [experience]);
  assert.deepEqual(searchSongEntries(entries, '教程曲', { band: 'mygo' }).entries, []);
  assert.deepEqual(searchSongEntries(entries, 'Tanebi').entries, [tanebi]);
  assert.deepEqual(searchSongEntries(entries, 'Funeuta').entries, []);
  assert.deepEqual(searchSongEntries(entries, 'MyGO 团歌'), { entries: [tanebi], bandOnly: false, requiresSelection: true });
  assert.deepEqual(searchSongEntries(entries, '迷路日日').entries, [melody]);
});

test('generic chapter-song names require a band scope', () => {
  const popipaSecond = { id: 'poppin-party-1800432497', band: 'poppin-party', title: '二重の虹' };
  const afterglowSecond = { id: 'afterglow-1800386365', band: 'afterglow', title: 'ツナグ、ソラモヨウ' };
  const entries = [popipaSecond, afterglowSecond];
  assert.deepEqual(searchSongEntries(entries, '二章').entries, []);
  assert.deepEqual(searchSongEntries(entries, 'Afterglow 二章').entries, [afterglowSecond]);
  assert.deepEqual(searchSongEntries(entries, '二章', { band: 'poppin-party' }).entries, [popipaSecond]);
});

test('role nicknames, scoped terms and ambiguous initials remain separate from displayed character names', () => {
  const entries = JSON.parse(readFileSync(new URL('../dist/data/characters.json', import.meta.url)));
  const match = (query, options) => searchCharacterEntries(entries, query, options);
  const ids = result => result.entries.map(entry => entry.id);
  assert.deepEqual(ids(match('燈燈')), ['tomori']);
  assert.deepEqual(ids(match('圣爱音')), ['anon']);
  assert.deepEqual(ids(match('ksm')), ['kasumi']);
  assert.deepEqual(ids(match('小白')), []);
  assert.deepEqual(ids(match('Morfonica 小白')), ['mashiro']);
  assert.deepEqual(ids(match('小白', { band: 'morfonica' })), ['mashiro']);
  assert.deepEqual(ids(match('冰川双子')), []);
  const ambiguous = match('ＹＫＮ');
  assert.deepEqual(ids(ambiguous).sort(), ['rana', 'yukina']);
  assert.equal(ambiguous.requiresSelection, true);
  assert.deepEqual(ids(match('MyGO ykn')), ['rana']);
  assert.equal(match('MyGO ykn').requiresSelection, undefined);
  assert.equal(match('Miku').requiresSelection, true);
  assert.equal(match('Miku Mahashi').requiresSelection, undefined);
});
