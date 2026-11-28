import { BAND_NAMES } from './bands.mjs';
import { normalizeSearch, searchEntries } from './game.mjs';

const BAND_VARIANTS = {
  'poppin-party': ['ポッピンパーティ', 'ポッピンパーティー', 'ポピパ'],
  afterglow: ['アフターグロウ', 'アフグロ'],
  'pastel-palettes': ['パステルパレット', 'パスパレ'],
  roselia: ['ロゼリア'],
  'hello-happy-world': ['ハロー、ハッピーワールド！', 'ハロハピ'],
  morfonica: ['モルフォニカ', 'モニカ'],
  'raise-a-suilen': ['レイズ ア スイレン', 'RAS'],
  mygo: ['マイゴ'],
  'ave-mujica': ['アヴェムジカ', 'アベムジカ'],
  yumemita: ['夢限大みゅーたいぷ', 'むげんだいみゅーたいぷ', '夢限大MewType', 'MewType'],
  millsage: ['ミルサージュ'],
  'ikka-dumb-rock': ['いっかだんらん', 'Ikka Dumb Rock!'],
};

const bandByName = new Map(Object.entries(BAND_NAMES).flatMap(([id, name]) =>
  [id, name, ...(BAND_VARIANTS[id] ?? [])].map(alias => [normalizeSearch(alias), id]),
));

export function searchSongEntries(entries, query) {
  const text = String(query ?? '').normalize('NFKC').trim();
  const exactBand = bandByName.get(normalizeSearch(text));
  if (exactBand) return { entries: entries.filter(song => song.band === exactBand), bandOnly: true };

  const words = text.split(/\s+/u);
  for (let count = words.length - 1; count > 0; count -= 1) {
    const band = bandByName.get(normalizeSearch(words.slice(0, count).join(' ')));
    if (band) {
      const eligible = entries.filter(song => song.band === band);
      return { entries: searchEntries(eligible, words.slice(count).join(' ')), bandOnly: false };
    }
  }
  return { entries: searchEntries(entries, text), bandOnly: false };
}
