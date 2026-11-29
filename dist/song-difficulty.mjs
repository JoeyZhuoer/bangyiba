import { BAND_WEIGHTS, SONG_WEIGHTS } from './song-weights.mjs';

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

export function chooseSong(candidates, { difficulty, previousId, random = Math.random } = {}) {
  if (candidates.length === 0) return null;

  const alternatives = candidates.filter(song => song.id !== previousId);
  const eligible = alternatives.length > 0 ? alternatives : candidates;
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
  return pickByWeight(songsByBand.get(band), ({ id }) =>
    Object.hasOwn(SONG_WEIGHTS, id) ? SONG_WEIGHTS[id] : 2, random);
}
