import { Check, ChevronUp, Layers3 } from 'lucide-react';
import { type KeyboardEvent, useEffect, useId, useRef, useState } from 'react';
import { BandGlyph, type BandTheme } from '../BandArtwork';

export interface BandOption { id: string; label: string }

/**
 * 自绘的乐队筛选下拉，替代原生 <select>。
 * 按钮显示当前乐队标志，列表向上展开（输入栏贴在页面底部），支持方向键、Enter/空格选择和 Esc 收起。
 */
export default function BandFilter({ options, value, onChange, disabled, label, allLabel }: {
  options: readonly BandOption[];
  value: string;
  onChange: (band: string) => void;
  disabled?: boolean;
  label: string;
  allLabel: string;
}) {
  const choices: BandOption[] = [{ id: '', label: allLabel }, ...options];
  const selectedIndex = Math.max(0, choices.findIndex(option => option.id === value));
  const current = choices[selectedIndex];
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState(selectedIndex);
  const root = useRef<HTMLDivElement>(null);
  const button = useRef<HTMLButtonElement>(null);
  const list = useRef<HTMLUListElement>(null);
  const id = useId();
  const visible = open && !disabled;
  const activeIndex = Math.min(active, choices.length - 1);

  useEffect(() => {
    if (disabled) setOpen(false);
  }, [disabled]);

  useEffect(() => {
    if (!visible) return;
    list.current?.focus();
    const close = (event: PointerEvent) => {
      if (!root.current?.contains(event.target as Node)) setOpen(false);
    };
    document.addEventListener('pointerdown', close);
    return () => document.removeEventListener('pointerdown', close);
  }, [visible]);

  useEffect(() => {
    if (visible) list.current?.children[activeIndex]?.scrollIntoView({ block: 'nearest' });
  }, [activeIndex, visible]);

  function show() {
    setActive(selectedIndex);
    setOpen(true);
  }

  function choose(index: number) {
    setOpen(false);
    button.current?.focus();
    const option = choices[index];
    if (option && option.id !== value) onChange(option.id);
  }

  function onButtonKey(event: KeyboardEvent<HTMLButtonElement>) {
    if (event.key === 'ArrowUp' || event.key === 'ArrowDown') {
      event.preventDefault();
      show();
    }
  }

  function onListKey(event: KeyboardEvent<HTMLUListElement>) {
    const last = choices.length - 1;
    const keys: Record<string, () => void> = {
      ArrowDown: () => setActive(index => Math.min(last, index + 1)),
      ArrowUp: () => setActive(index => Math.max(0, index - 1)),
      Home: () => setActive(0),
      End: () => setActive(last),
      Enter: () => choose(activeIndex),
      ' ': () => choose(activeIndex),
      Escape: () => { setOpen(false); button.current?.focus(); },
    };
    if (event.key === 'Tab' && event.shiftKey) {
      event.preventDefault();
      setOpen(false);
      button.current?.focus();
      return;
    }
    const action = keys[event.key];
    if (!action) return;
    event.preventDefault();
    action();
  }

  const glyph = (band: string) => band ? <BandGlyph band={band as BandTheme} /> : <Layers3 size={16} aria-hidden="true" />;

  return (
    <div ref={root} className="band-filter" data-open={visible || undefined}
      onBlur={event => {
        if (event.relatedTarget && !event.currentTarget.contains(event.relatedTarget)) setOpen(false);
      }}>
      <button ref={button} type="button" className="band-filter-button" disabled={disabled}
        aria-haspopup="listbox" aria-expanded={visible} aria-controls={visible ? id : undefined}
        aria-label={label + '：' + current.label}
        onClick={() => (visible ? setOpen(false) : show())} onKeyDown={onButtonKey}>
        <span className="band-filter-glyph">{glyph(current.id)}</span>
        <span className="band-filter-label">{current.label}</span>
        <ChevronUp className="band-filter-chevron" size={16} aria-hidden="true" />
      </button>
      {visible && (
        <ul ref={list} id={id} className="band-filter-list" role="listbox" tabIndex={-1} aria-label={label}
          aria-activedescendant={`${id}-${activeIndex}`} onKeyDown={onListKey}>
          {choices.map((option, index) => (
            <li key={option.id || 'all'} id={`${id}-${index}`} role="option" aria-selected={index === selectedIndex}
              data-active={index === activeIndex || undefined}
              onMouseDown={event => event.preventDefault()} onMouseEnter={() => setActive(index)} onClick={() => choose(index)}>
              <span className="band-filter-glyph">{glyph(option.id)}</span>
              <span className="band-filter-option">{option.label}</span>
              {index === selectedIndex && <Check size={16} aria-hidden="true" />}
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
