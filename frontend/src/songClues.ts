import type { songComparison } from '../../dist/game.mjs';
import type { GuessCell, GuessLevel } from './components/GuessBoard';
import { localBandName, translate, type Language, type Messages } from './i18n';
import type { Entry } from './types';

export type SongFeedback = ReturnType<typeof songComparison>;

export const SONG_CLUE_COLUMNS = [
  { key: 'band', label: '乐队' }, { key: 'album', label: '专辑' }, { key: 'year', label: '发行年份' },
] as const;

const LEVELS: Record<string, GuessLevel> = {
  match: 'correct', miss: 'wrong', earlier: 'lower', later: 'higher', unknown: 'unknown',
};
const messages: Messages = {
  '{album}（精选集）': ['{album}（ベスト盤）', '{album} (compilation)'],
  '游戏首发': ['ゲーム先行収録', 'In-game debut'],
  '单曲': ['シングル', 'Single'],
};

function valuesFor(entry: Entry | undefined, language: Language) {
  const unknown = translate(language, '未知');
  let album = unknown;
  if (entry?.albums?.length) album = entry.albums.join(language === 'en' ? ', ' : '、');
  else if (entry?.debutCompilation) album = translate(language, '{album}（精选集）', { album: entry.debutCompilation }, messages);
  else if (entry?.gameRelease) album = translate(language, '游戏首发', undefined, messages);
  else if (entry?.albums) album = translate(language, '单曲', undefined, messages);
  return {
    band: entry ? localBandName(entry.band, language) : unknown,
    album,
    year: entry?.releaseYear ? String(entry.releaseYear) : unknown,
  };
}

export function songClueCells(entry: Entry | undefined, feedback: Partial<SongFeedback>, language: Language = 'zh'): GuessCell[] {
  const values = valuesFor(entry, language);
  const showAlbumFeedback = !(feedback.correct && entry?.albums?.length === 0)
    && !(entry?.gameRelease && !entry.albums?.length);
  return SONG_CLUE_COLUMNS.map(({ key }) => ({
    key,
    text: values[key],
    level: key === 'album' && !showAlbumFeedback ? undefined : LEVELS[feedback[key] ?? 'unknown'],
  }));
}

export function songAnswerDetails(entry: Entry, language: Language = 'zh') {
  const values = valuesFor(entry, language);
  return SONG_CLUE_COLUMNS.map(({ key, label }) => ({ label: translate(language, label), value: values[key] }));
}
