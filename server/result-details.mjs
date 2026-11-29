const ACCOUNT_PREFIX = 'account:';

function entryId(value) {
  return typeof value === 'string' && value.length > 0 ? value : null;
}

function guessIds(guesses) {
  return Array.isArray(guesses) ? guesses.map(guess => entryId(guess?.entryId ?? guess)) : [];
}

export function soloResultDetail(state) {
  if (!['won', 'lost', 'revealed'].includes(state?.status)) return null;
  return {
    players: [{ name: null, self: true, score: null }],
    rounds: [{
      number: 1,
      answerId: entryId(state.answerId),
      winner: state.status === 'won' ? 0 : null,
      guesses: [guessIds(state.guesses)],
    }],
  };
}

export async function onlineResultNames(db, players) {
  const accountIds = players.filter(player => player.id.startsWith(ACCOUNT_PREFIX))
    .map(player => player.id.slice(ACCOUNT_PREFIX.length));
  if (accountIds.length === 0) return new Map();
  const placeholders = accountIds.map(() => '?').join(', ');
  const { results } = await db.prepare(`SELECT id, username FROM accounts WHERE id IN (${placeholders})`)
    .bind(...accountIds).all();
  return new Map(results.map(({ id, username }) => [ACCOUNT_PREFIX + id, username]));
}

export function onlineResultDetail(duel, playerId, accountNames = new Map()) {
  if (duel?.status !== 'finished' || !Array.isArray(duel.players)) return null;
  const { players } = duel;
  const seatForId = new Map(players.map(({ id }, index) => [id, index]));
  if (!seatForId.has(playerId)) return null;
  const settled = Array.isArray(duel.history) && duel.history.length
    ? duel.history
    : duel.round?.status === 'ended' ? [duel.round] : [];
  return {
    ...(Number.isInteger(duel.bestOf) && { bestOf: duel.bestOf }),
    players: players.map(player => ({
      name: accountNames.get(player.id) ?? null,
      self: player.id === playerId,
      score: Number.isInteger(player.score) ? player.score : null,
      ...(player.forfeited && { forfeited: true }),
    })),
    rounds: settled.map((round, index) => ({
      number: Number.isInteger(round.number) ? round.number : index + 1,
      answerId: entryId(round.answerId),
      winner: seatForId.get(round.winnerId) ?? null,
      guesses: players.map(({ id }) => guessIds(round.guesses?.[id])),
    })),
  };
}
