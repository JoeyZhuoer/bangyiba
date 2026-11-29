import { songTrackPaths } from './audio.mjs';
import { BAND_NAMES } from './bands.mjs';

const GROUP_BANDS = new Map([
  // https://bang-dream.bushimo.jp/character/mygo/
  ['bangdream', new Set([
    'poppin-party', 'afterglow', 'pastel-palettes', 'roselia', 'hello-happy-world',
    'morfonica', 'raise-a-suilen', 'mygo',
  ])],
  // https://bang-dream-on.bushimo.jp/
  ['our-notes', new Set(['mygo', 'ave-mujica', 'yumemita', 'millsage', 'ikka-dumb-rock'])],
]);

export const SONG_POOLS = [
  { id: 'all', name: '全曲池' },
  { id: 'bangdream', name: 'BanG Dream!' },
  { id: 'our-notes', name: 'Our Notes' },
  ...Object.entries(BAND_NAMES).map(([band, name]) => ({ id: band, name, band })),
];

const POOLS_BY_ID = new Map(SONG_POOLS.map(pool => [pool.id, pool]));
const BAND_IDS = Object.keys(BAND_NAMES);

export function isSongPool(id) {
  return normalizePool(id) !== null;
}

export function songPoolEntries(entries, poolId) {
  const selected = entriesInPool(entries, poolId);
  const unique = new Map(selected.map(entry => [entry.id, entry]));
  return unique.size === selected.length ? selected : [...unique.values()];
}

export function playableSongCount(entries, published, poolId) {
  return songPoolEntries(entries, poolId)
    .filter(entry => songTrackPaths(published, entry.id, entry.openingTrack)).length;
}

function poolBands(poolId) {
  if (poolId === 'all') return [...BAND_IDS];
  const group = GROUP_BANDS.get(poolId);
  if (group) return BAND_IDS.filter(band => group.has(band));
  if (typeof poolId !== 'string') return null;

  const parts = poolId.split('+');
  const selected = new Set(parts);
  if (selected.size !== parts.length || parts.some(band => !BAND_IDS.includes(band))) return null;
  return BAND_IDS.filter(band => selected.has(band));
}

function poolIdForBands(bands) {
  if (!Array.isArray(bands) || bands.length === 0) return null;
  const selected = new Set(bands);
  if ([...selected].some(band => !BAND_IDS.includes(band))) return null;
  if (selected.size === BAND_IDS.length) return 'all';

  for (const [id, members] of GROUP_BANDS) {
    if (selected.size === members.size && [...members].every(band => selected.has(band))) return id;
  }
  return BAND_IDS.filter(band => selected.has(band)).join('+');
}

function normalizePool(poolId) {
  return poolIdForBands(poolBands(poolId));
}

function entriesInPool(entries, poolId) {
  const bands = poolBands(poolId);
  if (!bands) return [];
  if (bands.length === BAND_IDS.length) return entries;
  return entries.filter(entry => bands.includes(entry.band));
}

function nameForPool(canonical) {
  if (!canonical) return '';
  return POOLS_BY_ID.get(canonical)?.name ?? canonical.split('+').map(band => BAND_NAMES[band]).join('、');
}

export function characterPoolName(poolId) {
  const canonical = normalizePool(poolId);
  return canonical === 'all' ? '全角色池' : nameForPool(canonical);
}

export function songPoolName(poolId) {
  return nameForPool(normalizePool(poolId));
}

export {
  entriesInPool as characterPoolEntries,
  normalizePool as normalizeCharacterPool, normalizePool as normalizeSongPool,
  poolBands as characterPoolBands, poolBands as songPoolBands,
  poolIdForBands as characterPoolId, poolIdForBands as songPoolId,
};
