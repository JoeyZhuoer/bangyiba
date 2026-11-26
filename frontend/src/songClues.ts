import { BAND_NAMES } from '../../dist/bands.mjs';
import type { songComparison } from '../../dist/game.mjs';
import type { GuessCell, GuessLevel } from './components/GuessBoard';
import type { Entry } from './types';

export type SongFeedback = ReturnType<typeof songComparison>;

export const SONG_CLUE_COLUMNS = [
  { key: 'band', label: '乐队' }, { key: 'album', label: '专辑' }, { key: 'year', label: '发行年份' },
] as const;

const LEVELS: Record<string, GuessLevel> = {
  match: 'correct', miss: 'wrong', earlier: 'lower', later: 'higher', unknown: 'unknown',
};

function valuesFor(entry?: Entry) {
  return {
    band: entry ? BAND_NAMES[entry.band] ?? entry.band : '未知',
    album: entry?.albums ? entry.albums.join('、') || '未收录专辑' : '未知',
    year: entry?.releaseYear ? String(entry.releaseYear) : '未知',
  };
}

export function songClueCells(entry: Entry | undefined, feedback: Partial<SongFeedback>): GuessCell[] {
  const values = valuesFor(entry);
  return SONG_CLUE_COLUMNS.map(({ key }) => ({
    key, text: values[key], level: LEVELS[feedback[key] ?? 'unknown'],
  }));
}

export function songAnswerDetails(entry: Entry) {
  const values = valuesFor(entry);
  return SONG_CLUE_COLUMNS.map(({ key, label }) => ({ label, value: values[key] }));
}
