// Adapted from csgofriberg client/src/components/GuessBoard.tsx at 4ef158e (AGPL-3.0).
import { ArrowDown, ArrowUp } from 'lucide-react';
import { memo, type ReactNode } from 'react';

export type GuessLevel = 'correct' | 'close' | 'wrong' | 'higher' | 'lower';

export interface GuessCell {
  key: string;
  text: ReactNode;
  level?: GuessLevel;
  detail?: string;
}

export interface GuessRow {
  id: string;
  name: ReactNode;
  cells: readonly GuessCell[];
  correct?: boolean;
}

export interface GuessColumn {
  key: string;
  label: string;
}

const feedback = {
  correct: '相同', close: '接近', wrong: '不同', higher: '答案月份更晚', lower: '答案月份更早',
};

function Cell({ attr, label }: { attr?: GuessCell; label: string }) {
  const level = attr?.level;
  const direction = level === 'higher' || level === 'lower';
  const className = direction ? `wrong ${level}` : level;
  return (
    <td className={className} data-label={label} title={level ? feedback[level] : undefined}>
      {attr?.text}
      {direction && (
        <span className="dir" role="img" aria-label={feedback[level]}>
          {level === 'higher' ? <ArrowUp size={13} aria-hidden="true" /> : <ArrowDown size={13} aria-hidden="true" />}
        </span>
      )}
      {level && !direction && <span className="sr-only">，{feedback[level]}</span>}
      {attr?.detail && <span className="guess-cell-detail">{attr.detail}</span>}
    </td>
  );
}

function GuessBoard({ columns, guesses, animateLatest = false }: {
  columns: readonly GuessColumn[];
  guesses: readonly GuessRow[];
  animateLatest?: boolean;
}) {
  const nameColumn = columns.find(column => column.key === 'name' || column.key === 'guess');
  const details = columns.filter(column => column !== nameColumn);
  const nameLabel = nameColumn?.label ?? '猜测';
  return (
    <div className="game-table-wrap">
      <table className="game-table" aria-label="猜测记录">
        <thead>
          <tr>
            <th scope="col">{nameLabel}</th>
            {details.map(column => <th key={column.key} scope="col">{column.label}</th>)}
          </tr>
        </thead>
        <tbody>
          {guesses.map((guess, index) => {
            const latest = animateLatest && index === guesses.length - 1;
            return (
              <tr
                key={guess.id}
                className={`${latest ? 'row-latest' : ''} ${guess.correct && latest ? 'row-correct' : ''}`}
                style={latest ? undefined : { animation: 'none' }}
              >
                <td className={`name${guess.correct ? ' correct' : ''}`} data-label={nameLabel}>{guess.name}</td>
                {details.map(column => (
                  <Cell key={column.key} attr={guess.cells.find(cell => cell.key === column.key)} label={column.label} />
                ))}
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}

export default memo(GuessBoard);
