import { Smile, X } from 'lucide-react';
import { useEffect, useId, useRef, useState } from 'react';
import { STAMPS } from '../../../dist/stamps.mjs';
import { bandColors, CharacterAvatar } from '../BandArtwork';
import type { Entry } from '../types';
import ModalPortal from './ModalPortal';

export type StampEvent = { id: number; from: string; stampId: string; at: number };
type Bubble = StampEvent & { side: 'self' | 'other'; shownAt: number };
const BY_ID = new Map(STAMPS.map(stamp => [stamp.id, stamp]));
const SHOW_MS = 3200;

/** 表情贴纸：角色头像加一句短语，白色描边，像贴纸一样略微倾斜。 */
export function Stamp({ stampId, characters, size = 'md' }: { stampId: string; characters: ReadonlyMap<string, Entry>; size?: 'sm' | 'md' }) {
  const stamp = BY_ID.get(stampId);
  const character = stamp && characters.get(stamp.character);
  if (!stamp || !character) return null;
  return (
    <span className="stamp" data-size={size} style={bandColors(character.band)}>
      <CharacterAvatar entry={character} size={size === 'sm' ? 'md' : 'lg'} />
      <span className="stamp-text">{stamp.text}</span>
    </span>
  );
}

/** 顶部栏里的表情按钮和弹出面板。发送后自动收起，冷却期间按钮暂时不可用。 */
export function StampPicker({ characters, onSend, cooling }: {
  characters: ReadonlyMap<string, Entry>;
  onSend: (stampId: string) => void;
  cooling: boolean;
}) {
  const [open, setOpen] = useState(false);
  const panel = useRef<HTMLDivElement>(null);
  const button = useRef<HTMLButtonElement>(null);
  const id = useId();

  useEffect(() => {
    if (!open) return;
    panel.current?.querySelector<HTMLButtonElement>('button:not(:disabled)')?.focus();
    const close = (event: PointerEvent | KeyboardEvent) => {
      if (event instanceof KeyboardEvent) {
        if (event.key !== 'Escape') return;
        setOpen(false);
        button.current?.focus();
        return;
      }
      const target = event.target as Node;
      if (!panel.current?.contains(target) && !button.current?.contains(target)) setOpen(false);
    };
    document.addEventListener('pointerdown', close);
    document.addEventListener('keydown', close);
    return () => {
      document.removeEventListener('pointerdown', close);
      document.removeEventListener('keydown', close);
    };
  }, [open]);

  return <>
    <button ref={button} type="button" className="btn btn-ghost btn-sm stamp-toggle" aria-expanded={open} aria-controls={id}
      aria-label="发送表情" data-tip="发送表情" onClick={() => setOpen(value => !value)}>
      <Smile size={16} aria-hidden="true" /><span className="btn-text">表情</span>
    </button>
    {open && <ModalPortal>
      <div ref={panel} id={id} className="stamp-panel" role="dialog" aria-label="选择表情">
        <div className="stamp-panel-head">
          <strong>表情</strong>
          <button type="button" className="btn btn-ghost btn-sm btn-icon" aria-label="收起表情" onClick={() => setOpen(false)}>
            <X size={16} aria-hidden="true" />
          </button>
        </div>
        <div className="stamp-grid">
          {STAMPS.map(stamp => (
            <button key={stamp.id} type="button" className="stamp-choice" disabled={cooling} aria-label={'发送表情：' + stamp.text}
              onClick={() => { onSend(stamp.id); setOpen(false); button.current?.focus(); }}>
              <Stamp stampId={stamp.id} characters={characters} size="sm" />
            </button>
          ))}
        </div>
      </div>
    </ModalPortal>}
  </>;
}

/** 收到的表情在发送者一侧弹出几秒，读屏会播报“对手：好耶！”。 */
export function StampFeed({ bubbles, characters, onDone }: {
  bubbles: readonly Bubble[];
  characters: ReadonlyMap<string, Entry>;
  onDone: (id: number) => void;
}) {
  useEffect(() => {
    const timers = bubbles.map(bubble => window.setTimeout(() => onDone(bubble.id), Math.max(0, SHOW_MS - (Date.now() - bubble.shownAt))));
    return () => timers.forEach(timer => window.clearTimeout(timer));
  }, [bubbles, onDone]);
  return (
    <ModalPortal>
      <div className="stamp-feed" aria-live="polite">
        {bubbles.map(bubble => (
          <div key={bubble.id} className="stamp-bubble" data-side={bubble.side}>
            <span className="stamp-bubble-who">{bubble.side === 'self' ? '你' : '对手'}</span>
            <Stamp stampId={bubble.stampId} characters={characters} />
            <span className="sr-only">{(bubble.side === 'self' ? '你' : '对手') + '：' + (BY_ID.get(bubble.stampId)?.text ?? '')}</span>
          </div>
        ))}
      </div>
    </ModalPortal>
  );
}

export type { Bubble as StampBubble };
