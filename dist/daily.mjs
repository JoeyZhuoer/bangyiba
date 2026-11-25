import { createRound } from './game.mjs';

const SINGAPORE_OFFSET_MS = 8 * 60 * 60 * 1000;
const ENTRY_ID = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;

export function dailyKey(date = new Date()) {
  return new Date(date.getTime() + SINGAPORE_OFFSET_MS).toISOString().slice(0, 10);
}

export function newDailyRound(entries, key) {
  const ids = new Set();
  for (const entry of entries ?? []) {
    if (typeof entry?.id === 'string' && ENTRY_ID.test(entry.id)) ids.add(entry.id);
  }
  if (!ids.size) return null;
  const candidates = [...ids].sort().map(id => ({ id }));

  // Mix the FNV-1a hash so changing only the last digit also changes the high bits.
  let hash = 2166136261;
  for (const character of key) {
    hash = Math.imul(hash ^ character.charCodeAt(0), 16777619);
  }
  hash = Math.imul(hash ^ (hash >>> 16), 0x85ebca6b);
  hash = Math.imul(hash ^ (hash >>> 13), 0xc2b2ae35);
  hash ^= hash >>> 16;
  const random = () => (hash >>> 0) / 2 ** 32;
  return createRound(candidates, null, random);
}
