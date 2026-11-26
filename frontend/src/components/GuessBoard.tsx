// Adapted from csgofriberg client/src/components/GuessBoard.tsx at 4ef158e (AGPL-3.0).
import { ArrowDown, ArrowUp, Check, Minus, X } from 'lucide-react';
import { type CSSProperties, memo, type ReactNode } from 'react';

export type GuessLevel = 'correct' | 'close' | 'wrong' | 'higher' | 'lower' | 'unknown';

export interface GuessCell {
  key: string;
  text: ReactNode;
  level?: GuessLevel;
  /** 覆盖线索标签的短文字，例如分轨题的“猜对”“猜错”。 */
  tag?: string;
  detail?: string;
}

export interface GuessRow {
  id: string;
  name: ReactNode;
  avatar?: ReactNode;
  cells: readonly GuessCell[];
  correct?: boolean;
}

export interface GuessColumn {
  key: string;
  label: string;
}

/** 颜色之外的短文字与符号，色弱和读屏都能分辨线索。 */
export const CLUE_LABELS: Record<GuessLevel, string> = {
  correct: '相同', close: '接近', wrong: '不同', higher: '更晚', lower: '更早', unknown: '未知',
};
const CLUE_SPOKEN: Record<GuessLevel, string> = {
  correct: '相同', close: '部分接近', wrong: '不同', higher: '答案更晚', lower: '答案更早', unknown: '无法比较',
};

export function ClueMark({ level, text }: { level: GuessLevel; text?: string }) {
  const icon = level === 'correct' ? <Check size={12} strokeWidth={3} />
    : level === 'wrong' ? <X size={12} strokeWidth={3} />
      : level === 'higher' ? <ArrowUp size={12} strokeWidth={3} />
        : level === 'lower' ? <ArrowDown size={12} strokeWidth={3} />
          : level === 'unknown' ? <Minus size={12} strokeWidth={3} />
            : <span className="clue-approx">≈</span>;
  return <span className="clue-tag" data-level={level} aria-hidden="true">{icon}{text ?? CLUE_LABELS[level]}</span>;
}

export function ClueLegend({ levels = ['correct', 'close', 'wrong', 'higher', 'lower'] }: { levels?: readonly GuessLevel[] }) {
  return (
    <p className="clue-legend">
      <span className="sr-only">线索说明：</span>
      {levels.map(level => <span key={level} data-level={level}><ClueMark level={level} /></span>)}
    </p>
  );
}

function Cell({ attr, label }: { attr?: GuessCell; label: string }) {
  const level = attr?.level;
  const spoken = attr?.tag && (level === 'higher' || level === 'lower') ? '答案' + attr.tag : attr?.tag;
  return (
    <td className="guess-cell" data-level={level} data-label={label} data-empty={!attr || undefined}>
      <span className="guess-cell-label" aria-hidden="true">{label}</span>
      <span className="guess-cell-value">{attr?.text}</span>
      {level && <><ClueMark level={level} text={attr?.tag} /><span className="sr-only">，{spoken ?? CLUE_SPOKEN[level]}</span></>}
      {attr?.detail && <span className="guess-cell-detail">{attr.detail}</span>}
    </td>
  );
}

function GuessBoard({ columns, guesses, animateLatest = false, label = '猜测记录' }: {
  columns: readonly GuessColumn[];
  guesses: readonly GuessRow[];
  animateLatest?: boolean;
  label?: string;
}) {
  const nameColumn = columns.find(column => column.key === 'name' || column.key === 'guess');
  const details = columns.filter(column => column !== nameColumn);
  const nameLabel = nameColumn?.label ?? '猜测';
  return (
    <div className="guess-board" data-clue-cols={details.length} style={{ '--clue-cols': details.length } as CSSProperties}>
      <table className="guess-table" aria-label={label}>
        <thead>
          <tr>
            <th scope="col"><span className="sr-only">第几次</span></th>
            <th scope="col">{nameLabel}</th>
            {details.map(column => <th key={column.key} scope="col">{column.label}</th>)}
          </tr>
        </thead>
        <tbody>
          {guesses.map((guess, index) => {
            const latest = animateLatest && index === guesses.length - 1;
            return (
              <tr key={guess.id} className="guess-row" data-latest={latest || undefined} data-correct={guess.correct || undefined}>
                <td className="guess-index" aria-label={`第 ${index + 1} 次`}>{index + 1}</td>
                <th scope="row" className="guess-name">
                  {guess.avatar}
                  <span>{guess.name}</span>
                  {guess.correct && <span className="guess-hit"><Check size={14} strokeWidth={3} aria-hidden="true" />答案</span>}
                </th>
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
