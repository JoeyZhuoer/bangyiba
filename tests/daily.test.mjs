import assert from 'node:assert/strict';
import test from 'node:test';
import { dailyKey, newDailyRound } from '../dist/daily.mjs';

test('daily key rolls over at midnight in Singapore', () => {
  assert.equal(dailyKey(new Date('2026-11-24T15:59:59.999Z')), '2026-11-24');
  assert.equal(dailyKey(new Date('2026-11-24T16:00:00.000Z')), '2026-11-25');
  assert.equal(dailyKey(new Date('2026-12-31T16:00:00.000Z')), '2027-01-01');
});

test('daily answer stays the same for reordered and duplicated entries', () => {
  const entries = [{ id: 'rana' }, { id: 'nyamu' }, { id: 'tomori' }, { id: 'anon' }];
  const key = '2026-11-25';
  const round = newDailyRound(entries, key);
  assert.ok(entries.some(entry => entry.id === round.answerId));
  assert.deepEqual(round, { answerId: round.answerId, guesses: [], status: 'playing' });
  assert.deepEqual(newDailyRound([...entries].reverse(), key), round);
  assert.deepEqual(newDailyRound([...entries, { id: 'rana' }], key), round);
});

test('daily rounds skip invalid entries and are absent if none are eligible', () => {
  const invalid = [null, {}, { id: 100 }, { id: '' }, { id: '  ' }, { id: '../demo' }];
  assert.equal(newDailyRound([], '2026-11-25'), null);
  assert.equal(newDailyRound(invalid, '2026-11-25'), null);
  assert.deepEqual(newDailyRound([...invalid, { id: 'black-shout' }], '2026-11-25'), {
    answerId: 'black-shout', guesses: [], status: 'playing',
  });
});
