import assert from 'node:assert/strict';
import test from 'node:test';
import {
  CLIP_LENGTHS,
  characterComparison,
  createRound,
  normalizeSearch,
  revealRound,
  searchEntries,
  skipSongGuess,
  songComparison,
  submitGuess,
} from '../dist/game.mjs';

test('search folds width, accents, punctuation and spacing', () => {
  assert.equal(normalizeSearch(' Ｒ・Ｉ・Ó・Ｔ ！'), 'riot');
  assert.equal(normalizeSearch('ﾊﾞﾝﾄﾞ'), 'バンド');
  assert.equal(normalizeSearch('——'), '');
});

test('search ranks exact names or aliases ahead of prefix and substring matches', () => {
  const partial = { title: 'Special Riot Live' };
  const prefix = { title: 'Riot Session' };
  const exact = { title: 'Single', aliases: ['R・I・O・T'] };
  const character = { zh: '长崎素世', jp: '長崎そよ', aliases: ['そよりん'] };
  const entries = [partial, prefix, exact, character];

  assert.deepEqual(searchEntries(entries, 'ＲＩＯＴ'), [exact, prefix, partial]);
  assert.deepEqual(searchEntries(entries, '崎素'), [character]);
  assert.deepEqual(searchEntries(entries, '長崎そよ'), [character]);
  assert.deepEqual(searchEntries(entries, 'そよりん'), [character]);
  assert.deepEqual(searchEntries(entries, '!!!'), []);
});

test('character hints compare full instrument sets and show answer birthday direction', () => {
  const answer = { band: 'MyGO!!!!!', instruments: ['guitar', 'vocals'], birthday: '06-27' };
  const unpublished = { school: 'unknown', age: 'unknown', height: 'unknown' };
  assert.deepEqual(characterComparison({
    ...answer, instruments: ['vocals', 'guitar', 'guitar'], birthday: '6-27',
  }, answer), { band: 'match', instrument: 'match', birthday: 'match', ...unpublished });
  assert.deepEqual(characterComparison({
    band: 'Poppin’Party', instruments: ['guitar'], birthday: '06-03',
  }, answer), {
    band: 'miss', instrument: 'close', birthday: 'close',
    instrumentOverlap: ['guitar'], birthdayDay: 'later', ...unpublished,
  });
  assert.deepEqual(characterComparison({
    ...answer, instruments: ['drums'], birthday: '12-01',
  }, answer), { band: 'match', instrument: 'miss', birthday: 'earlier', ...unpublished });
  assert.equal(characterComparison({ ...answer, birthday: '05-31' }, answer).birthday, 'later');
});

test('partial role hints contain only distinct shared roles, and same-month dates compare the day', () => {
  const answer = { band: 'other', instruments: ['guitar', 'vocals', 'violin'], birthday: '07-05' };
  const guess = { band: 'guess', instruments: ['vocals', 'drums', 'guitar', 'vocals'], birthday: '07-23' };
  assert.deepEqual(characterComparison(guess, answer), {
    band: 'miss', instrument: 'close', birthday: 'close',
    instrumentOverlap: ['vocals', 'guitar'], birthdayDay: 'earlier',
    school: 'unknown', age: 'unknown', height: 'unknown',
  });
  assert.deepEqual(characterComparison({
    ...guess, instruments: ['bass'], birthday: '07-05',
  }, answer), { band: 'miss', instrument: 'miss', birthday: 'match', school: 'unknown', age: 'unknown', height: 'unknown' });
});

test('school, age and height hints compare only known values and point toward the answer', () => {
  const base = { band: 'other', instruments: ['guitar'], birthday: '07-05' };
  const answer = { ...base, school: 'School A', age: 17, height: 155 };
  const guess = { ...base, school: 'School B', age: 15, height: 165 };
  function clues(guess, answer) {
    const { school, age, height } = characterComparison(guess, answer);
    return { school, age, height };
  }
  assert.deepEqual(clues(guess, answer), { school: 'miss', age: 'higher', height: 'lower' });
  assert.deepEqual(clues(answer, guess), { school: 'miss', age: 'lower', height: 'higher' });
  assert.deepEqual(clues(answer, answer), { school: 'match', age: 'match', height: 'match' });
  assert.deepEqual(clues(base, answer), { school: 'unknown', age: 'unknown', height: 'unknown' });
  assert.deepEqual(clues(answer, { ...base, school: null, age: null, height: null }), {
    school: 'unknown', age: 'unknown', height: 'unknown',
  });
});

test('estimated age ranges show a direction only when the ages cannot overlap', () => {
  const profile = { band: 'mygo', instruments: ['guitar'], birthday: '07-05' };
  const younger = { ...profile, age: null, ageRange: [15, 16] };
  const older = { ...profile, ageRange: [17, 18] };
  const overlap = { ...profile, ageRange: [16, 17] };

  assert.equal(characterComparison(younger, older).age, 'higher');
  assert.equal(characterComparison(older, younger).age, 'lower');
  assert.equal(characterComparison(younger, overlap).age, 'close');
  assert.equal(characterComparison(younger, { ...profile, age: 16 }).age, 'close');
  assert.equal(characterComparison({ ...profile, age: 14 }, younger).age, 'higher');
  assert.equal(characterComparison(younger, profile).age, 'unknown');
});

test('new rounds avoid the previous answer where an alternative exists', () => {
  assert.equal(createRound([], null), null);
  assert.deepEqual(createRound([{ id: 'a' }, { id: 'b' }, { id: 'c' }], 'a', () => 0.9), {
    answerId: 'c', guesses: [], status: 'playing',
  });
  assert.equal(createRound([{ id: 'a' }], 'a', () => 0).answerId, 'a');
});

test('song clues compare original album membership and first release year without returning answer values', () => {
  const answer = { id: 'a', band: 'mygo', albums: ['First', 'Second'], releaseYear: 2024 };
  const guess = { id: 'b', band: 'mygo', albums: ['Second'], releaseYear: 2023 };
  assert.deepEqual(songComparison(guess, answer), {
    correct: false, band: 'match', album: 'match', year: 'later',
  });
  assert.deepEqual(songComparison({ ...guess, band: 'roselia' }, answer), {
    correct: false, band: 'miss', album: 'miss', year: 'later',
  });
  assert.equal(songComparison({ ...guess, albums: [] }, answer).album, 'miss');
  assert.equal(songComparison({ id: 'c', band: 'mygo' }, answer).album, 'unknown');
  assert.equal(songComparison(answer, answer).year, 'match');
});

test('repeated skips consume one attempt each and never act as a named guess', () => {
  const fresh = createRound([{ id: 'answer' }]);
  assert.equal(submitGuess(fresh, null, 2), fresh);
  const once = skipSongGuess(fresh, 2);
  assert.deepEqual(once.guesses, [null]);
  assert.equal(once.status, 'playing');
  const twice = skipSongGuess(once, 2);
  assert.deepEqual(twice.guesses, [null, null]);
  assert.equal(twice.status, 'lost');
  assert.equal(skipSongGuess(twice, 2), twice);
});

test('duplicate and terminal submissions do not consume an attempt', () => {
  const fresh = createRound([{ id: 'a' }]);
  const first = submitGuess(fresh, 'b', 2);
  assert.deepEqual(fresh.guesses, []);
  assert.strictEqual(submitGuess(first, 'b', 2), first);
  assert.strictEqual(submitGuess(first, '', 2), first);
  assert.strictEqual(submitGuess(first, 'a', 0), first);

  const won = submitGuess(first, 'a', 2);
  assert.deepEqual(won, { answerId: 'a', guesses: ['b', 'a'], status: 'won' });
  assert.strictEqual(submitGuess(won, 'c', 3), won);
  assert.strictEqual(revealRound(won), won);

  const lost = submitGuess(first, 'c', 2);
  assert.deepEqual(lost, { answerId: 'a', guesses: ['b', 'c'], status: 'lost' });
  assert.strictEqual(submitGuess(lost, 'a', 3), lost);

  const revealed = revealRound(first);
  assert.equal(revealed.status, 'revealed');
  assert.strictEqual(submitGuess(revealed, 'a', 2), revealed);
});

test('music clips progress through the published duration limits', () => {
  assert.deepEqual(CLIP_LENGTHS, [2, 4, 8, 12]);
});
