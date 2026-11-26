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

/**
 * @returns {{
 *   band: 'match' | 'miss',
 *   instrument: 'match' | 'close' | 'miss',
 *   birthday: 'match' | 'close' | 'earlier' | 'later',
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

  return {
    band: guess.band === answer.band ? 'match' : 'miss',
    instrument: sameInstruments ? 'match' : overlap.length > 0 ? 'close' : 'miss',
    birthday,
    ...(!sameInstruments && overlap.length > 0 && { instrumentOverlap: overlap }),
    ...(birthday === 'close' && { birthdayDay: answerDay < guessDay ? 'earlier' : 'later' }),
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
  if (round?.status !== 'playing' || id === '' || id == null) return round;
  if (!Number.isInteger(limit) || round.guesses.length >= limit || round.guesses.includes(id)) {
    return round;
  }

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
