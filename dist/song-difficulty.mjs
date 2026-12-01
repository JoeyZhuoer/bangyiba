import { BAND_WEIGHTS, SONG_WEIGHTS } from './song-weights.mjs';

const RECENT_SONG_WINDOW = 5;

export function recentSongIds(previousId, priorIds) {
  const history = Array.isArray(priorIds) ? priorIds : [];
  return (previousId ? [previousId, ...history] : history).slice(0, RECENT_SONG_WINDOW);
}

export function isSongDifficulty(value) {
  return value === 'normal' || value === 'veteran';
}

export function normalizeSongDifficulty(value) {
  return isSongDifficulty(value) ? value : 'normal';
}

function pickByWeight(entries, getWeight, random) {
  const weights = entries.map(getWeight);
  const total = weights.reduce((sum, weight) => sum + weight, 0);
  let remaining = total * random();
  for (let index = 0; index < entries.length; index++) {
    remaining -= weights[index];
    if (remaining < 0) return entries[index];
  }
  return entries.at(-1);
}

function songWeight({ id }) {
  return Object.hasOwn(SONG_WEIGHTS, id) ? SONG_WEIGHTS[id] : 2;
}

export function chooseSong(candidates, { difficulty, previousId, recentIds = [], random = Math.random } = {}) {
  if (candidates.length === 0) return null;

  const fresh = recentIds.length ? candidates.filter(song => !recentIds.includes(song.id)) : candidates;
  if (fresh.length === 0) {
    // The first occurrence is the most recent play, including histories with repeats.
    return candidates.reduce((oldest, song) =>
      recentIds.indexOf(song.id) > recentIds.indexOf(oldest.id) ? song : oldest);
  }
  const alternatives = fresh.filter(song => song.id !== previousId);
  const eligible = alternatives.length > 0 ? alternatives : fresh;
  if (normalizeSongDifficulty(difficulty) === 'veteran') {
    return eligible[Math.floor(random() * eligible.length)];
  }

  const songsByBand = new Map();
  for (const song of eligible) {
    if (!songsByBand.has(song.band)) songsByBand.set(song.band, []);
    songsByBand.get(song.band).push(song);
  }

  const band = pickByWeight([...songsByBand.keys()], id =>
    Object.hasOwn(BAND_WEIGHTS, id) ? BAND_WEIGHTS[id] : 1, random);
  return pickByWeight(songsByBand.get(band), songWeight, random);
}
