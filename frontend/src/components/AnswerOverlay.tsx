// Adapted from csgofriberg client/src/components/AnswerOverlay.tsx at 4ef158e (AGPL-3.0).
import { type ReactNode, useEffect, useId, useRef } from 'react';
import ModalPortal from './ModalPortal';

interface Props {
  open: boolean;
  title: string;
  name: string;
  details?: readonly { label: string; value: ReactNode }[];
  actions?: ReactNode;
  onClose?: () => void;
  tone?: 'success' | 'warning' | 'danger' | 'neutral' | 'win' | 'lose';
}

const focusableSelector = 'a[href], button:not(:disabled), input:not(:disabled), select:not(:disabled), [tabindex="0"]';

export default function AnswerOverlay({ open, title, name, details, actions, onClose, tone }: Props) {
  const card = useRef<HTMLDivElement>(null);
  const heading = useId();
  const close = useRef(onClose);
  close.current = onClose;

  useEffect(() => {
    if (!open || !card.current) return;
    const focusedBefore = document.activeElement;
    const container = card.current;
    const oldOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    container.focus();

    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape' && close.current) {
        event.preventDefault();
        close.current();
      }
      if (event.key !== 'Tab') return;
      const controls = [...container.querySelectorAll<HTMLElement>(focusableSelector)];
      const first = controls[0];
      const last = controls.at(-1);
      const focused = document.activeElement;
      if (!first || !last) {
        event.preventDefault();
      } else if (event.shiftKey && (focused === first || focused === container)) {
        event.preventDefault();
        last.focus();
      } else if (!event.shiftKey && focused === last) {
        event.preventDefault();
        first.focus();
      }
    };
    document.addEventListener('keydown', onKeyDown);
    return () => {
      document.body.style.overflow = oldOverflow;
      document.removeEventListener('keydown', onKeyDown);
      if (focusedBefore instanceof HTMLElement && focusedBefore.isConnected) focusedBefore.focus();
    };
  }, [open]);

  if (!open) return null;
  const style = tone === 'success' || tone === 'win' ? 'win' : 'lose';

  return (
    <ModalPortal>
      <div className="overlay" onMouseDown={(event) => {
        if (event.target === event.currentTarget) onClose?.();
      }}>
        <div
          className={`overlay-card overlay-card-${style}`}
          role="dialog"
          aria-modal="true"
          aria-labelledby={heading}
          tabIndex={-1}
          ref={card}
        >
          <h2 id={heading}>{title}</h2>
          {name && <p className="answer-name">{name}</p>}
          {!!details?.length && (
            <table className="player-info-table">
              <tbody>
                {details.map(({ label, value }) => (
                  <tr key={label}><td className="label">{label}</td><td className="value">{value}</td></tr>
                ))}
              </tbody>
            </table>
          )}
          <div className="btns">{actions}</div>
        </div>
      </div>
    </ModalPortal>
  );
}
