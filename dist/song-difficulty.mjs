import { BAND_WEIGHTS, SONG_WEIGHTS } from './song-weights.mjs';

const RECENT_SONG_WINDOW = 5;
const RECENT_SONG_FACTOR = 0.25;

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

  const alternatives = candidates.filter(song => song.id !== previousId);
  const eligible = alternatives.length > 0 ? alternatives : candidates;
  const recent = new Set(recentIds);
  const recencyFactor = ({ id }) => recent.has(id) ? RECENT_SONG_FACTOR : 1;
  if (normalizeSongDifficulty(difficulty) === 'veteran') {
    return recent.size ? pickByWeight(eligible, recencyFactor, random) : eligible[Math.floor(random() * eligible.length)];
  }

  const songsByBand = new Map();
  for (const song of eligible) {
    if (!songsByBand.has(song.band)) songsByBand.set(song.band, []);
    songsByBand.get(song.band).push(song);
  }

  const adjustedWeight = song => songWeight(song) * recencyFactor(song);
  const band = pickByWeight([...songsByBand.keys()], id => {
    const weight = Object.hasOwn(BAND_WEIGHTS, id) ? BAND_WEIGHTS[id] : 1;
    if (!recent.size) return weight;
    const songs = songsByBand.get(id);
    // Keep the approved band mix as the base, then reduce the probability carried by recent songs.
    const total = songs.reduce((sum, song) => sum + songWeight(song), 0);
    const adjustedTotal = songs.reduce((sum, song) => sum + adjustedWeight(song), 0);
    return weight * adjustedTotal / total;
  }, random);
  return pickByWeight(songsByBand.get(band), adjustedWeight, random);
}
