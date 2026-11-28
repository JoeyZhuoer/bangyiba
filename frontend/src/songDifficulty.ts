import type { SongDifficulty } from './types';

export const SONG_DIFFICULTY_LABELS = {
  normal: '正常难度',
  veteran: '老资历难度',
} as const;

export function songHash(difficulty: SongDifficulty, pool?: string) {
  const path = pool ? '#song/' + pool : '#song';
  return path + '?difficulty=' + difficulty;
}
