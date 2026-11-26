export const CLIP_LENGTHS = Object.freeze([2, 4, 8, 12]);

export function normalizeSearch(text) {
  return String(text ?? '')
    .normalize('NFKC')
    .toLowerCase()
    .normalize('NFD')
    .replace(/(\p{Script=Latin})\p{Mark}+/gu, '$1')
    .normalize('NFC')
    .replace(/[^\p{Letter}\p{Number}]/gu, '');
}

export function searchEntries(entries, query) {
  const needle = normalizeSearch(query);
  if (!needle) return [];

  return entries
    .map((entry) => {
      const names = [entry.zh, entry.jp, entry.title, ...(entry.aliases ?? [])]
        .map(normalizeSearch);
      const exact = names.includes(needle);
      const prefix = names.some((name) => name.startsWith(needle));
      const partial = names.some((name) => name.includes(needle));
      return { entry, rank: exact ? 0 : prefix ? 1 : partial ? 2 : Infinity };
    })
    .filter(({ rank }) => Number.isFinite(rank))
    .sort((first, second) => first.rank - second.rank)
    .map(({ entry }) => entry);
}

function numericClue(guessed, actual) {
  if (!Number.isFinite(guessed) || !Number.isFinite(actual)) return 'unknown';
  if (guessed === actual) return 'match';
  return actual > guessed ? 'higher' : 'lower';
}

function ageClue(guess, answer) {
  const exact = numericClue(guess.age, answer.age);
  if (exact !== 'unknown') return exact;

  const guessed = Number.isFinite(guess.age) ? [guess.age, guess.age] : guess.ageRange;
  const actual = Number.isFinite(answer.age) ? [answer.age, answer.age] : answer.ageRange;
  if (!guessed || !actual) return 'unknown';
  if (actual[0] > guessed[1]) return 'higher';
  if (actual[1] < guessed[0]) return 'lower';
  return 'close';
}

/**
 * @returns {{
 *   band: 'match' | 'miss',
 *   instrument: 'match' | 'close' | 'miss',
 *   birthday: 'match' | 'close' | 'earlier' | 'later',
 *   school: 'match' | 'miss' | 'unknown',
 *   age: 'match' | 'close' | 'higher' | 'lower' | 'unknown',
 *   height: 'match' | 'higher' | 'lower' | 'unknown',
 *   instrumentOverlap?: string[],
 *   birthdayDay?: 'earlier' | 'later',
 * }}
 */
export function characterComparison(guess, answer) {
  const guessedInstruments = new Set(guess.instruments);
  const answerInstruments = new Set(answer.instruments);
  const overlap = [...guessedInstruments].filter((item) => answerInstruments.has(item));
  const sameInstruments = overlap.length === guessedInstruments.size && overlap.length === answerInstruments.size;

  const [guessMonth, guessDay] = guess.birthday.split('-').map(Number);
  const [answerMonth, answerDay] = answer.birthday.split('-').map(Number);
  let birthday;
  if (guessMonth === answerMonth) {
    birthday = guessDay === answerDay ? 'match' : 'close';
  } else {
    birthday = answerMonth < guessMonth ? 'earlier' : 'later';
  }

  let school = 'unknown';
  if (guess.school && answer.school) school = guess.school === answer.school ? 'match' : 'miss';

  return {
    band: guess.band === answer.band ? 'match' : 'miss',
    instrument: sameInstruments ? 'match' : overlap.length > 0 ? 'close' : 'miss',
    birthday,
    school,
    age: ageClue(guess, answer),
    height: numericClue(guess.height, answer.height),
    ...(!sameInstruments && overlap.length > 0 && { instrumentOverlap: overlap }),
    ...(birthday === 'close' && { birthdayDay: answerDay < guessDay ? 'earlier' : 'later' }),
  };
}

export function songComparison(guess, answer) {
  const knowsAlbums = Array.isArray(guess.albums) && Array.isArray(answer?.albums);
  const sameBand = guess.band === answer?.band;
  const guessYear = guess.releaseYear;
  const answerYear = answer?.releaseYear;
  let year = 'unknown';
  if (Number.isInteger(guessYear) && Number.isInteger(answerYear)) {
    year = answerYear === guessYear ? 'match' : answerYear < guessYear ? 'earlier' : 'later';
  }
  return {
    correct: guess.id === answer?.id,
    band: guess.band && answer?.band ? (sameBand ? 'match' : 'miss') : 'unknown',
    album: knowsAlbums ? (sameBand && guess.albums.some(album => answer.albums.includes(album)) ? 'match' : 'miss') : 'unknown',
    year,
  };
}

export function createRound(entries, previousId, random = Math.random) {
  if (!entries.length) return null;

  const alternatives = entries.filter(({ id }) => id !== previousId);
  const candidates = alternatives.length ? alternatives : entries;
  const answer = candidates[Math.floor(random() * candidates.length)];
  return { answerId: answer.id, guesses: [], status: 'playing' };
}

export function submitGuess(round, id, limit) {
  if (id === '' || id == null || round?.guesses?.includes(id)) return round;
  return recordGuess(round, id, limit);
}

export function skipSongGuess(round, limit) {
  return recordGuess(round, null, limit);
}

function recordGuess(round, id, limit) {
  if (round?.status !== 'playing' || !Number.isInteger(limit) || round.guesses.length >= limit) return round;
  const guesses = [...round.guesses, id];
  let status = 'playing';
  if (id === round.answerId) {
    status = 'won';
  } else if (guesses.length === limit) {
    status = 'lost';
  }
  return { ...round, guesses, status };
}

export function revealRound(round) {
  if (round?.status !== 'playing') return round;
  return { ...round, status: 'revealed' };
}
