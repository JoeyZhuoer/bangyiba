import { BAND_NAMES } from '../../dist/bands.mjs';
import { characterPoolEntries } from '../../dist/song-pools.mjs';
import type { Entry } from './types';

export const STORAGE_KEY = 'bangyiba.rounds.v1';

export function readState() {
  try {
    const saved = JSON.parse(localStorage.getItem(STORAGE_KEY) || '{}');
    return saved && typeof saved === 'object' && !Array.isArray(saved) ? saved : {};
  } catch { return {}; }
}

export function legacyCharacterPool(saved: ReturnType<typeof readState>, characters: Entry[]) {
  const band = Object.hasOwn(BAND_NAMES, saved.characterBand) ? saved.characterBand : 'all';
  const round = saved.character;
  if (!round || band === 'all') return band;
  const ids = new Set(characterPoolEntries(characters, band).map((entry: Entry) => entry.id));
  // Older rounds could include guesses from other bands. Keep that history in the full pool.
  return Array.isArray(round.guesses) && [round.answerId, ...round.guesses].every(id => ids.has(id)) ? band : 'all';
}

export function previousCharacterPool(characters: Entry[]) {
  return legacyCharacterPool(readState(), characters);
}
