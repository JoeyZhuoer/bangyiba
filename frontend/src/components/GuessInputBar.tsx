// Adapted from csgofriberg client/src/components/GuessInputBar.tsx at 4ef158e (AGPL-3.0).
import { type FormEvent, type ReactNode, useCallback, useEffect, useId, useMemo, useRef, useState } from 'react';
import { Search, SendHorizontal } from 'lucide-react';
import { searchCharacterEntries, searchSongEntries } from '../../../dist/catalog-search.mjs';
import { localBandName, useI18n, type Messages } from '../i18n';
import BandFilter from './BandFilter';
import type { QuizMode } from '../types';

export interface GuessEntry {
  id: string;
  band?: string;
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
  disabled?: boolean;
  submitDisabled?: boolean;
  lazySubmit?: boolean;
  filterBands?: boolean;
  placeholder?: string;
  buttonText?: string;
  usedIds?: ReadonlySet<string> | readonly string[];
  renderOption?: (entry: T) => ReactNode;
  searchMode?: QuizMode;
}

const messages: Messages = {
  '输入名字或别名': ['名前または別名を入力', 'Enter a name or alias'],
  '输入曲名或乐队名': ['曲名またはバンド名を入力', 'Enter a song or band'],
  '筛选乐队': ['バンドで絞り込む', 'Filter by band'],
  '全部乐队': ['全バンド', 'All bands'],
  '猜测未提交，请重试。': ['回答を送信できません。再試行してください。', 'Could not submit your guess. Try again.'],
  '没有可选的匹配项。': ['一致する候補がありません。', 'No matching choices.'],
  '请选择一项后提交。': ['候補を選んで送信してください。', 'Choose a result before submitting.'],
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
  disabled,
  submitDisabled = false,
  lazySubmit = false,
  placeholder = '输入名字或别名',
  buttonText = '提交',
  usedIds,
  renderOption,
  searchMode,
  filterBands = searchMode === 'song' || searchMode === 'character',
}: Props<T>) {
  const { language, t } = useI18n(messages);
  const inputLabel = t(searchMode === 'song' && placeholder === '输入曲名' ? '输入曲名或乐队名' : placeholder);
  const [text, setText] = useState('');
  const [band, setBand] = useState('');
  const [items, setItems] = useState<T[]>([]);
  const [active, setActive] = useState(0);
  const [open, setOpen] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [feedback, setFeedback] = useState('');
  const input = useRef<HTMLInputElement>(null);
  const list = useRef<HTMLUListElement>(null);
  const listId = useId();
  const textRef = useRef('');
  const selected = useRef<T | undefined>(undefined);
  const tabCycling = useRef(false);
  const explicitNavigation = useRef(false);
  const requiresSelection = useRef(false);
  const focused = useRef(false);
  const composing = useRef(false);
  const pending = useRef(false);
  const refocusAfterSubmit = useRef(false);
  const excluded = useMemo(() => new Set(usedIds), [usedIds]);
  const allowedBands = useMemo(() => {
    if (!filterBands) return [];
    return [...new Set(entries.flatMap(entry => entry.band ? [entry.band] : []))]
      .map(id => ({ id, label: localBandName(id, language) }))
      .sort((a, b) => a.label.localeCompare(b.label, language));
  }, [entries, filterBands, language]);
  const activeBand = allowedBands.some(option => option.id === band) ? band : '';
  const canSubmit = !disabled && !submitDisabled && !submitting;

  const applyQuery = useCallback((query: string, resetActive = true, searchBand = activeBand) => {
    if (resetActive) {
      tabCycling.current = false;
      explicitNavigation.current = false;
    }
    const hasQuery = Boolean(query.trim());
    if (!hasQuery && !searchBand) {
      requiresSelection.current = false;
      setItems([]);
      setOpen(false);
      return;
    }
    const search = searchMode === 'song' ? searchSongEntries : searchCharacterEntries;
    const result = search(entries, hasQuery ? query : searchBand, { band: searchBand });
    requiresSelection.current = Boolean(result.requiresSelection);
    const matches = (result.entries as T[]).filter(entry => !excluded.has(entry.id));
    const next = result.bandOnly ? matches : matches.slice(0, 8);
    setItems(next);
    setActive(current => resetActive ? 0 : Math.min(current, Math.max(0, next.length - 1)));
    setOpen(wasOpen => focused.current && (searchMode === 'song' || next.length > 0) && (resetActive || wasOpen));
  }, [activeBand, entries, excluded, searchMode]);

  useEffect(() => {
    if (!composing.current) applyQuery(textRef.current, false);
  }, [applyQuery]);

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
    explicitNavigation.current = false;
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
    if (!canSubmit || pending.current || composing.current) return;
    const submittedText = textRef.current;
    const submittedEntry = selected.current;
    refocusAfterSubmit.current = refocus;
    pending.current = true;
    setSubmitting(true);
    setFeedback('');
    try {
      const accepted = await operation();
      if (accepted === false || textRef.current !== submittedText || selected.current !== submittedEntry) return;
      textRef.current = '';
      selected.current = undefined;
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

  const putSelection = (item: T) => {
    if (disabled || pending.current || excluded.has(item.id)) return;
    const name = searchMode === 'song' ? item.title ?? displayName(item) : displayName(item);
    selected.current = item;
    textRef.current = name;
    setText(name);
    setFeedback('');
  };

  const choose = (item: T) => {
    if (lazySubmit || submitDisabled) {
      putSelection(item);
      input.current?.focus();
      setOpen(false);
    } else {
      pick(item);
    }
  };

  const submit = (event: FormEvent) => {
    event.preventDefault();
    if (!canSubmit || composing.current || pending.current || !textRef.current.trim()) return;
    const selectedId = selected.current?.id;
    const selectedEntry = selectedId && entries.find(entry => entry.id === selectedId);
    const validSelection = selectedEntry && !excluded.has(selectedEntry.id) && (!activeBand || selectedEntry.band === activeBand);
    if (!validSelection && requiresSelection.current && !explicitNavigation.current && items.length) {
      input.current?.focus();
      setOpen(true);
      setFeedback('请选择一项后提交。');
      return;
    }
    const item = validSelection ? selectedEntry : items[active];
    if (item) {
      pick(item);
    } else {
      setOpen(false);
      setFeedback('没有可选的匹配项。');
    }
  };

  const listVisible = open && !disabled && !submitting;
  const listOpen = listVisible && items.length > 0;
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
              onClick={() => choose(item)}
            >
              {renderOption ? renderOption(item) : <span className="option-name">{displayName(item)}</span>}
            </li>
          ))}
        </ul>
      )}
      {listVisible && !listOpen && <div className="autocomplete-list autocomplete-empty" role="status">
        {t('没有可选的匹配项。')}
      </div>}
      <form className="guess-form" onSubmit={submit}>
        {allowedBands.length > 0 && <BandFilter options={allowedBands} value={activeBand} disabled={disabled}
          label={t('筛选乐队')} allLabel={t('全部乐队')} onChange={nextBand => {
            if (nextBand && selected.current?.band !== nextBand) selected.current = undefined;
            setBand(nextBand);
            setFeedback('');
            input.current?.focus();
            applyQuery(textRef.current, true, nextBand);
          }} />}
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
            selected.current = undefined;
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
            if (searchMode === 'song' || activeBand) applyQuery(textRef.current);
            else if (items.length) setOpen(true);
            onFocusChange?.(true);
          }}
          onBlur={() => {
            focused.current = false;
            tabCycling.current = false;
            explicitNavigation.current = false;
            onFocusChange?.(false);
            setOpen(false);
          }}
          onKeyDown={event => {
            if (composing.current || event.nativeEvent.isComposing || event.keyCode === 229) return;
            if (event.key === 'Escape' && listVisible) {
              event.preventDefault();
              tabCycling.current = false;
              explicitNavigation.current = false;
              setOpen(false);
              return;
            }
            if (!items.length) return;
            if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
              event.preventDefault();
              if (listOpen) {
                const direction = event.key === 'ArrowDown' ? 1 : -1;
                tabCycling.current = false;
                explicitNavigation.current = true;
                selected.current = undefined;
                setFeedback('');
                setActive(index => (index + direction + items.length) % items.length);
              }
              setOpen(true);
            } else if (event.key === 'Enter' && listOpen && (submitDisabled || !textRef.current.trim())) {
              event.preventDefault();
              choose(items[active]);
            } else if (event.key === 'Tab' && listOpen && textRef.current.trim() && !tabCycling.current && !event.shiftKey &&
                (!requiresSelection.current || explicitNavigation.current)) {
              event.preventDefault();
              tabCycling.current = true;
              putSelection(items[active]);
            }
          }}
          enterKeyHint={submitDisabled ? 'done' : 'send'}
        />
        </span>
        <button
          className="btn btn-primary guess-submit"
          type="submit"
          disabled={!canSubmit || !text.trim()}
          onMouseDown={event => event.preventDefault()}
        >
          {submitting ? <span className="spinner" aria-hidden="true" /> : <SendHorizontal size={18} aria-hidden="true" />}
          <span className="guess-submit-text">{t(submitting ? '提交中…' : buttonText)}</span>
        </button>
        {onSkip && <button className="btn btn-secondary guess-skip" type="button" disabled={!canSubmit}
          onMouseDown={event => event.preventDefault()}
          onClick={() => void commit(onSkip, '跳过未提交，请重试。', focused.current)}>
          {t('跳过')}
        </button>}
      </form>
      {feedback && <div className="guess-input-feedback" role="status" aria-live="polite">{t(feedback)}</div>}
    </>
  );
}
