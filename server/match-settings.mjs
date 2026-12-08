import { normalizeCharacterPool, normalizeSongPool } from '../dist/song-pools.mjs';
import { BEST_OF_OPTIONS } from './duel.mjs';

export const DEFAULT_PLAYER_COUNT = 2;

export function matchKeyFor({ mode, bestOf, pool, difficulty, playerCount }) {
  const matchPool = mode === 'character' && pool === 'all' ? 'random' : pool;
  const key = [mode, bestOf, matchPool];
  if (difficulty === 'normal') key.push('normal');
  if (playerCount !== DEFAULT_PLAYER_COUNT) key.push(playerCount);
  return key.join('/');
}

export function gameSettings(mode, bestOf, pool, playerCount, difficulty) {
  if (!BEST_OF_OPTIONS.includes(bestOf) || ![2, 3, 4].includes(playerCount)) return null;
  if (mode === 'character' || mode === 'voice') {
    const normalized = normalizeCharacterPool(pool == null || pool === 'random' ? 'all' : pool);
    return normalized && { mode, bestOf, pool: normalized, playerCount };
  }
  if (mode === 'song') {
    const normalized = normalizeSongPool(pool ?? 'all');
    return normalized && { mode, bestOf, pool: normalized, playerCount, difficulty: difficulty === 'normal' ? 'normal' : 'veteran' };
  }
  return null;
}

export function queueSettings(matchKey) {
  if (typeof matchKey !== 'string' || !matchKey) return null;
  // Queue keys omit the default capacity and song difficulty to match existing clients.
  const [mode, bestOf, pool, suffix, capacity] = matchKey.split('/');
  const difficulty = suffix === 'normal' || suffix === 'veteran' ? suffix : undefined;
  const playerCount = Number((difficulty ? capacity : suffix) ?? DEFAULT_PLAYER_COUNT);
  return gameSettings(mode, Number(bestOf), pool, playerCount, difficulty);
}
