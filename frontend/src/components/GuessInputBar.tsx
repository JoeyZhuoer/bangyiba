// Adapted from csgofriberg client/src/components/GuessInputBar.tsx at 4ef158e (AGPL-3.0).
import { type FormEvent, type ReactNode, useCallback, useEffect, useId, useMemo, useRef, useState } from 'react';
import { Search, SendHorizontal } from 'lucide-react';
import { searchEntries } from '../../../dist/game.mjs';
import { searchSongEntries } from '../../../dist/song-search.mjs';
import { useI18n, type Messages } from '../i18n';
import type { QuizMode } from '../types';

export interface GuessEntry {
  id: string;
  zh?: string;
  jp?: string;
  title?: string;
  aliases?: readonly string[];
}

interface Props<T extends GuessEntry> {
  entries: readonly T[];
  onPick: (entry: T) => boolean | void | Promise<boolean | void>;
  onSkip?: () => boolean | void | Promise<boolean | void>;
  onFocusChange?: (focused: boolean) => void;
  statusText?: ReactNode;
  disabled?: boolean;
  placeholder?: string;
  buttonText?: string;
  usedIds?: ReadonlySet<string> | readonly string[];
  renderOption?: (entry: T) => ReactNode;
  searchMode?: QuizMode;
}

const messages: Messages = {
  '输入名字或别名': ['名前または別名を入力', 'Enter a name or alias'],
  '输入曲名或乐队名': ['曲名またはバンド名を入力', 'Enter a song or band'],
  '猜测未提交，请重试。': ['回答を送信できません。再試行してください。', 'Could not submit your guess. Try again.'],
  '没有可选的匹配项。': ['一致する候補がありません。', 'No matching choices.'],
  '提交中…': ['送信中…', 'Submitting…'],
  '跳过未提交，请重试。': ['スキップを送信できません。再試行してください。', 'Could not skip. Try again.'],
};

function displayName(entry: GuessEntry) {
  return entry.zh ?? entry.title ?? entry.jp ?? entry.id;
}

export default function GuessInputBar<T extends GuessEntry>({
  entries,
  onPick,
  onSkip,
  onFocusChange,
  statusText,
  disabled,
  placeholder = '输入名字或别名',
  buttonText = '提交',
  usedIds,
  renderOption,
  searchMode,
}: Props<T>) {
  const { t } = useI18n(messages);
  const inputLabel = t(searchMode === 'song' && placeholder === '输入曲名' ? '输入曲名或乐队名' : placeholder);
  const [text, setText] = useState('');
  const [items, setItems] = useState<T[]>([]);
  const [active, setActive] = useState(0);
  const [open, setOpen] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [feedback, setFeedback] = useState('');
  const input = useRef<HTMLInputElement>(null);
  const list = useRef<HTMLUListElement>(null);
  const listId = useId();
  const textRef = useRef('');
  const tabCycling = useRef(false);
  const focused = useRef(false);
  const composing = useRef(false);
  const pending = useRef(false);
  const refocusAfterSubmit = useRef(false);
  const excluded = useMemo(() => new Set(usedIds), [usedIds]);

  const applyQuery = useCallback((query: string, resetActive = true) => {
    if (resetActive) tabCycling.current = false;
    if (!query.trim()) {
      setItems([]);
      setOpen(false);
      return;
    }
    const result = searchMode === 'song' ? searchSongEntries(entries, query)
      : { entries: searchEntries(entries, query), bandOnly: false };
    const matches = (result.entries as T[]).filter(entry => !excluded.has(entry.id));
    const next = result.bandOnly ? matches : matches.slice(0, 8);
    setItems(next);
    setActive(current => resetActive ? 0 : Math.min(current, Math.max(0, next.length - 1)));
    setOpen(wasOpen => focused.current && next.length > 0 && (resetActive || wasOpen));
  }, [entries, excluded, searchMode]);

  useEffect(() => { applyQuery(textRef.current, false); }, [applyQuery]);

  useEffect(() => {
    if (!open) return;
    list.current?.children[active]?.scrollIntoView({ block: 'nearest' });
  }, [active, open]);

  useEffect(() => {
    if (submitting || disabled || !refocusAfterSubmit.current) return;
    refocusAfterSubmit.current = false;
    input.current?.focus();
  }, [disabled, submitting]);

  useEffect(() => {
    if (!disabled) return;
    refocusAfterSubmit.current = false;
    focused.current = false;
    tabCycling.current = false;
    setOpen(false);
    const currentInput = input.current;
    if (document.activeElement === currentInput) currentInput?.blur();
  }, [disabled]);

  useEffect(() => {
    const focusInputOnEnter = (event: KeyboardEvent) => {
      if (event.key !== 'Enter' || event.defaultPrevented || event.isComposing || pending.current || disabled ||
          document.querySelector('[aria-modal="true"], dialog[open]')) return;
      const target = event.target;
      if (target instanceof HTMLElement &&
          target.closest('input, textarea, select, button, a, [contenteditable], [role="button"]')) return;
      event.preventDefault();
      input.current?.focus();
    };
    window.addEventListener('keydown', focusInputOnEnter);
    return () => window.removeEventListener('keydown', focusInputOnEnter);
  }, [disabled]);

  const commit = async (operation: () => boolean | void | Promise<boolean | void>, error: string, refocus: boolean) => {
    if (disabled || pending.current || composing.current) return;
    const submittedText = textRef.current;
    refocusAfterSubmit.current = refocus;
    pending.current = true;
    setSubmitting(true);
    setFeedback('');
    try {
      const accepted = await operation();
      if (accepted === false || textRef.current !== submittedText) return;
      textRef.current = '';
      tabCycling.current = false;
      setText('');
      setItems([]);
      setOpen(false);
    } catch {
      setFeedback(error);
    } finally {
      pending.current = false;
      setSubmitting(false);
    }
  };

  const pick = (item: T) => {
    if (!excluded.has(item.id)) void commit(() => onPick(item), '猜测未提交，请重试。', true);
  };

  const submit = (event: FormEvent) => {
    event.preventDefault();
    if (disabled || composing.current || pending.current) return;
    const item = items[active];
    if (item) {
      void pick(item);
    } else if (text.trim()) {
      setFeedback('没有可选的匹配项。');
    }
  };

  const listOpen = open && !disabled && !submitting;
  const message = feedback || statusText;
  return (
    <>
      {listOpen && (
        <ul className="autocomplete-list" role="listbox" id={listId} ref={list} aria-label={inputLabel}>
          {items.map((item, index) => (
            <li
              key={item.id}
              id={`${listId}-opt-${index}`}
              role="option"
              aria-selected={index === active}
              className={index === active ? 'active' : ''}
              onMouseDown={event => event.preventDefault()}
              onClick={() => void pick(item)}
            >
              {renderOption ? renderOption(item) : <span className="option-name">{displayName(item)}</span>}
            </li>
          ))}
        </ul>
      )}
      <form className="guess-form" onSubmit={submit}>
        <span className="guess-field">
        <Search className="guess-field-icon" size={18} aria-hidden="true" />
        <input
          ref={input}
          className="input guess-input"
          value={text}
          disabled={disabled}
          placeholder={inputLabel}
          aria-label={inputLabel}
          autoComplete="off"
          spellCheck={false}
          maxLength={100}
          role="combobox"
          aria-expanded={listOpen}
          aria-controls={listOpen ? listId : undefined}
          aria-autocomplete="list"
          aria-activedescendant={listOpen && items.length ? `${listId}-opt-${active}` : undefined}
          onChange={event => {
            const query = event.target.value;
            textRef.current = query;
            setText(query);
            setFeedback('');
            if (!composing.current) applyQuery(query);
          }}
          onCompositionStart={() => { composing.current = true; }}
          onCompositionEnd={event => {
            composing.current = false;
            applyQuery(event.currentTarget.value);
          }}
          onFocus={() => {
            focused.current = true;
            if (items.length) setOpen(true);
            onFocusChange?.(true);
          }}
          onBlur={() => {
            focused.current = false;
            tabCycling.current = false;
            onFocusChange?.(false);
            setOpen(false);
          }}
          onKeyDown={event => {
            if (composing.current || event.nativeEvent.isComposing || event.keyCode === 229 || !items.length) return;
            if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
              event.preventDefault();
              if (listOpen) {
                const direction = event.key === 'ArrowDown' ? 1 : -1;
                tabCycling.current = false;
                setActive(index => (index + direction + items.length) % items.length);
              }
              setOpen(true);
            } else if (event.key === 'Escape' && listOpen) {
              event.preventDefault();
              tabCycling.current = false;
              setOpen(false);
            } else if (event.key === 'Tab' && listOpen && !tabCycling.current && !event.shiftKey) {
              event.preventDefault();
              const completed = displayName(items[active]);
              tabCycling.current = true;
              textRef.current = completed;
              setText(completed);
            }
          }}
          enterKeyHint="send"
        />
        </span>
        <button
          className="btn btn-primary guess-submit"
          type="submit"
          disabled={disabled || submitting || !text.trim()}
          onMouseDown={event => event.preventDefault()}
        >
          {submitting ? <span className="spinner" aria-hidden="true" /> : <SendHorizontal size={18} aria-hidden="true" />}
          <span className="guess-submit-text">{t(submitting ? '提交中…' : buttonText)}</span>
        </button>
        {onSkip && <button className="btn btn-secondary guess-skip" type="button" disabled={disabled || submitting}
          onMouseDown={event => event.preventDefault()}
          onClick={() => void commit(onSkip, '跳过未提交，请重试。', focused.current)}>
          {t('跳过')}
        </button>}
      </form>
      {message && <div className="guess-input-feedback" role="status" aria-live="polite">{t(message)}</div>}
    </>
  );
}
