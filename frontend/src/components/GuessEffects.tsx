import { type CSSProperties, useCallback, useEffect, useRef, useState } from 'react';
import ModalPortal from './ModalPortal';

type Burst = { key: number; pieces: Piece[] };
type Piece = { id: number; dx: number; dy: number; rot: number; delay: number; size: number; shape: 'star' | 'dot' | 'bar'; color: string };

const COLORS = ['var(--accent)', 'var(--band-alt)', '#ffd84d', '#ffffff', 'var(--clue-correct)'];
const SHAPES: Piece['shape'][] = ['star', 'star', 'dot', 'bar'];

function makePieces(count: number): Piece[] {
  return Array.from({ length: count }, (_, id) => {
    const angle = (-160 + Math.random() * 140) * Math.PI / 180;
    const distance = 160 + Math.random() * 260;
    return {
      id,
      dx: Math.cos(angle) * distance,
      dy: Math.sin(angle) * distance,
      rot: (Math.random() - 0.5) * 720,
      delay: Math.random() * 90,
      size: 8 + Math.random() * 10,
      shape: SHAPES[id % SHAPES.length],
      color: COLORS[id % COLORS.length],
    };
  });
}

/**
 * 猜对时撒彩纸和星星，猜错时输入框抖动、屏幕边缘闪红。
 * 返回的 className 加在页面根元素上，layer 渲染在页面里。
 */
export function useGuessEffects() {
  const [burst, setBurst] = useState<Burst | null>(null);
  const [wrong, setWrong] = useState(0);
  const sequence = useRef(0);
  const burstTimer = useRef(0);
  const missTimer = useRef(0);

  useEffect(() => () => {
    window.clearTimeout(burstTimer.current);
    window.clearTimeout(missTimer.current);
  }, []);

  const celebrate = useCallback(() => {
    if (matchMedia('(prefers-reduced-motion: reduce)').matches) return;
    window.clearTimeout(burstTimer.current);
    setBurst({ key: ++sequence.current, pieces: makePieces(42) });
    burstTimer.current = window.setTimeout(() => setBurst(null), 1600);
  }, []);

  const miss = useCallback(() => {
    if (matchMedia('(prefers-reduced-motion: reduce)').matches) return;
    window.clearTimeout(missTimer.current);
    setWrong(++sequence.current);
    missTimer.current = window.setTimeout(() => setWrong(0), 520);
  }, []);

  const layer = <>
    {burst && <ModalPortal>
      <div className="fx-burst" key={burst.key} aria-hidden="true">
        <span className="fx-glow" />
        {burst.pieces.map(piece => (
          <i key={piece.id} className="fx-piece" data-shape={piece.shape} style={{
            '--dx': piece.dx + 'px', '--dy': piece.dy + 'px', '--rot': piece.rot + 'deg',
            '--delay': piece.delay + 'ms', '--size': piece.size + 'px', '--color': piece.color,
          } as CSSProperties} />
        ))}
      </div>
    </ModalPortal>}
    {wrong > 0 && <ModalPortal><div className="fx-wrong-flash" key={wrong} aria-hidden="true" /></ModalPortal>}
  </>;

  return { celebrate, miss, layer, className: wrong ? ' fx-wrong' : '' };
}
