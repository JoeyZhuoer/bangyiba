import assert from 'node:assert/strict';
import test from 'node:test';
import {
  CLIP_LENGTHS,
  characterComparison,
  createRound,
  normalizeSearch,
  revealRound,
  searchEntries,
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
  assert.deepEqual(characterComparison({
    ...answer, instruments: ['vocals', 'guitar', 'guitar'], birthday: '6-27',
  }, answer), { band: 'match', instrument: 'match', birthday: 'match' });
  assert.deepEqual(characterComparison({
    band: 'Poppin’Party', instruments: ['guitar'], birthday: '06-03',
  }, answer), {
    band: 'miss', instrument: 'close', birthday: 'close',
    instrumentOverlap: ['guitar'], birthdayDay: 'later',
  });
  assert.deepEqual(characterComparison({
    ...answer, instruments: ['drums'], birthday: '12-01',
  }, answer), { band: 'match', instrument: 'miss', birthday: 'earlier' });
  assert.equal(characterComparison({ ...answer, birthday: '05-31' }, answer).birthday, 'later');
});

test('partial role hints contain only distinct shared roles, and same-month dates compare the day', () => {
  const answer = { band: 'other', instruments: ['guitar', 'vocals', 'violin'], birthday: '07-05' };
  const guess = { band: 'guess', instruments: ['vocals', 'drums', 'guitar', 'vocals'], birthday: '07-23' };
  assert.deepEqual(characterComparison(guess, answer), {
    band: 'miss', instrument: 'close', birthday: 'close',
    instrumentOverlap: ['vocals', 'guitar'], birthdayDay: 'earlier',
  });
  assert.deepEqual(characterComparison({
    ...guess, instruments: ['bass'], birthday: '07-05',
  }, answer), { band: 'miss', instrument: 'miss', birthday: 'match' });
});

test('new rounds avoid the previous answer where an alternative exists', () => {
  assert.equal(createRound([], null), null);
  assert.deepEqual(createRound([{ id: 'a' }, { id: 'b' }, { id: 'c' }], 'a', () => 0.9), {
    answerId: 'c', guesses: [], status: 'playing',
  });
  assert.equal(createRound([{ id: 'a' }], 'a', () => 0).answerId, 'a');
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
