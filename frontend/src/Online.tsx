// SPDX-License-Identifier: AGPL-3.0-only
// Lobby cards, Countdown, and round-review markup adapted from csgofriberg
// client/src/pages/SingleLobby.tsx, MultiLobby.tsx, and MultiRoom.tsx at 4ef158e81cad607bbea1d52764a55a688a0fdc39.
// The data, actions, and presentation below have been modified for 邦一把.
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { FormEvent, ReactNode } from 'react';
import { Check, ChevronLeft, ChevronRight, Copy, Disc3, DoorOpen, Hourglass, Link2, LogIn, Play, Plus, Shuffle, Square, Swords, Timer, UsersRound } from 'lucide-react';
import Page from './components/Page';
import GuessInputBar from './components/GuessInputBar';
import { useGuessEffects } from './components/GuessEffects';
import GuessBoard, { ClueLegend } from './components/GuessBoard';
import TrackLadder from './components/TrackLadder';
import { BandGlyph, type BandTheme, CharacterAvatar } from './BandArtwork';
import AnswerOverlay from './components/AnswerOverlay';
import { type StampBubble, type StampEvent, StampFeed, StampPicker } from './components/Stamps';
import { STAMP_COOLDOWN_MS } from '../../dist/stamps.mjs';
import CharacterPoolPicker from './components/CharacterPoolPicker';
import ChoiceCard from './components/ChoiceCard';
import SongPoolPicker from './components/SongPoolPicker';
import { characterClueDetails, type CharacterFeedback } from './characterClues';
import type { Entry, QuizCatalog, QuizMode as Mode, Track } from './types';
import { ClipPlayer, TRACKS } from '../../dist/audio.mjs';
import { BAND_NAMES, INSTRUMENT_NAMES } from '../../dist/bands.mjs';
import { characterPoolEntries, characterPoolName, normalizeCharacterPool, playableSongCount, SONG_POOLS, songPoolEntries } from '../../dist/song-pools.mjs';

type Settings = { mode: Mode; bestOf: number; pool: string };
type Session = { token: string; code: string; queue: Settings | null; queueStarted: number | null };
type Feedback = Partial<CharacterFeedback> & { correct?: boolean };
type Guess = { entryId: string; feedback: Feedback };
type Person = { id: string; name: string; score: number };
type Settled = { number: number; winnerId: string | null; answerId: string; myGuesses?: Guess[]; opponentGuesses?: Guess[] };
type Round = {
  number: number; deadlineAt: number; nextRoundAt: number | null; clipLength: number | null;
  track: Track | null; tracks?: Track[]; guessLimit: number; myGuesses: Guess[]; opponentGuessCount: number;
  readyPlayerIds: string[]; winnerId: string | null; answerId?: string;
};
type Room = Settings & {
  code: string; selfId: string; hostId: string; serverNow: number; players: Person[];
  track: Track | 'random' | null;
  status: 'waiting' | 'playing' | 'between' | 'finished'; winnerId: string | null;
  reason: string | null; round: Round | null; history: Settled[]; stamps?: StampEvent[];
};
type Reply = { room?: Room; queued?: boolean; left?: boolean; error?: string };
type CellLevel = 'correct' | 'close' | 'wrong' | 'higher' | 'lower';

const STORAGE_KEY = 'bangyiba.online.v1';
const ROOM_CODE = /^[2-9A-HJ-NP-Z]{6}$/;
const BO_OPTIONS = [1, 3, 5, 7];
const MODES = { character: '猜角色', song: '分轨猜曲' };
const ERROR_LABELS: Record<string, string> = {
  active_room: '你已在另一个房间。',
  invalid_guess: '这项猜测不在题库里。',
  invalid_room_code: '请输入正确的 6 位房间码。',
  invalid_settings: '这个题池或赛制不可用。',
  no_characters: '这个题池没有可用角色。',
  no_song_tracks: '音轨准备中。',
  not_host: '由房主开始对局。',
  not_in_room: '你已离开这个房间。',
  room_full: '房间已满或对局已经开始。',
  room_not_found: '找不到这个房间，可能已经关闭。',
  room_waiting: '对局尚未开始。',
  stamp_cooldown: '表情发得太快了。',
  invalid_stamp: '这个表情不可用。',
  waiting_for_player: '等对手加入后即可开始。',
};
const CELL_LEVELS: Record<string, CellLevel> = {
  match: 'correct', close: 'close', miss: 'wrong', earlier: 'lower', later: 'higher',
};
const CHARACTER_COLUMNS = [
  { key: 'name', label: '猜测' }, { key: 'band', label: '乐队' },
  { key: 'instrument', label: '担当' }, { key: 'birthday', label: '生日' },
];
const SONG_COLUMNS = [{ key: 'name', label: '猜测' }, { key: 'result', label: '结果' }];

class OnlineError extends Error {
  status: number;
  constructor(code: string | undefined, status: number) {
    super((code && ERROR_LABELS[code]) || '连接失败，请再试一次。');
    this.status = status;
  }
}

function createToken() {
  if (crypto.randomUUID) return crypto.randomUUID();
  const bytes = crypto.getRandomValues(new Uint8Array(16));
  bytes[6] = (bytes[6] & 15) | 64;
  bytes[8] = (bytes[8] & 63) | 128;
  const hex = Array.from(bytes, byte => byte.toString(16).padStart(2, '0')).join('');
  return [hex.slice(0, 8), hex.slice(8, 12), hex.slice(12, 16), hex.slice(16, 20), hex.slice(20)].join('-');
}

function storedSession(): Session {
  let saved: Partial<Session> = {};
  try { saved = JSON.parse(localStorage.getItem(STORAGE_KEY) || '{}') ?? {}; } catch { /* Continue with a new session. */ }
  const savedPool = saved.queue?.pool ?? 'all';
  const pool = saved.queue?.mode === 'character' ? normalizeCharacterPool(savedPool) : savedPool;
  const queue = saved.queue && pool ? { ...saved.queue, pool } : null;
  return {
    token: saved.token || createToken(),
    code: saved.code && ROOM_CODE.test(saved.code) ? saved.code : '',
    queue,
    queueStarted: queue ? saved.queueStarted ?? Date.now() : null,
  };
}

function persistSession(session: Session) {
  try { localStorage.setItem(STORAGE_KEY, JSON.stringify(session)); } catch { /* Session remains in memory. */ }
}

function formatSeconds(value: number) {
  return `${Math.floor(value / 60)}:${String(value % 60).padStart(2, '0')}`;
}

function titleFor(entry?: Entry) { return entry?.zh ?? entry?.title ?? '—'; }

function birthdayFor(entry: Entry) {
  if (!entry.birthday) return '—';
  const [month, day] = entry.birthday.split('-').map(Number);
  return `${month} 月 ${day} 日`;
}

function instrumentsFor(entry: Entry) {
  return entry.instruments?.map(role => INSTRUMENT_NAMES[role] ?? role).join('、') || '—';
}

function guessRows(guesses: Guess[], entries: Map<string, Entry>, mode: Mode) {
  return guesses.map(({ entryId, feedback }) => {
    const entry = entries.get(entryId);
    const details = characterClueDetails(feedback);
    const cells = mode === 'character' ? [
      { key: 'band', text: entry ? BAND_NAMES[entry.band] ?? entry.band : '—', level: CELL_LEVELS[feedback.band ?? ''] },
      { key: 'instrument', text: entry ? instrumentsFor(entry) : '—', level: CELL_LEVELS[feedback.instrument ?? ''], detail: details.instrument },
      { key: 'birthday', text: entry ? birthdayFor(entry) : '—', level: CELL_LEVELS[feedback.birthday ?? ''], detail: details.birthday },
    ] : [{
      key: 'result', text: '', tag: feedback.correct ? '猜对了' : '猜错了',
      level: (feedback.correct ? 'correct' : 'wrong') as CellLevel,
    }];
    const correct = mode === 'song' ? feedback.correct : [feedback.band, feedback.instrument, feedback.birthday].every(level => level === 'match');
    const avatar = !entry ? undefined : mode === 'character' ? <CharacterAvatar entry={entry} size="sm" /> : <BandGlyph band={entry.band as BandTheme} />;
    return { id: entryId, name: titleFor(entry), avatar, cells, correct };
  });
}

function Countdown({ deadline, onExpire }: { deadline: number | null; onExpire?: () => void }) {
  const [left, setLeft] = useState(() => deadline ? Math.max(0, Math.ceil((deadline - performance.now()) / 1000)) : 0);
  const expired = useRef(false);
  useEffect(() => {
    expired.current = false;
    if (!deadline) { setLeft(0); return; }
    const tick = () => {
      const next = Math.max(0, Math.ceil((deadline - performance.now()) / 1000));
      setLeft(next);
      if (next === 0 && !expired.current) {
        expired.current = true;
        onExpire?.();
      }
    };
    tick();
    const interval = window.setInterval(tick, 250);
    return () => window.clearInterval(interval);
  }, [deadline, onExpire]);
  if (!deadline) return null;
  return <span className="countdown" data-urgent={left <= 15 || undefined} role="timer" aria-label="剩余时间"><Timer size={15} aria-hidden="true" />{formatSeconds(left)}</span>;
}

function QueueElapsed({ startedAt }: { startedAt: number }) {
  const secondsNow = () => Math.max(0, Math.floor((Date.now() - startedAt) / 1000));
  const [seconds, setSeconds] = useState(secondsNow);
  useEffect(() => {
    const tick = () => setSeconds(secondsNow());
    tick();
    const interval = window.setInterval(tick, 250);
    return () => window.clearInterval(interval);
  }, [startedAt]);
  return <time aria-label="匹配等待时间">{formatSeconds(seconds)}</time>;
}

function Replay({ room, entries }: { room: Room; entries: Map<string, Entry> }) {
  const [index, setIndex] = useState(0);
  const rounds = room.history;
  const round = rounds[index];
  if (!round) return null;
  const columns = room.mode === 'character' ? CHARACTER_COLUMNS : SONG_COLUMNS;
  const outcome = round.winnerId ? (round.winnerId === room.selfId ? '胜' : '负') : '平';
  const answer = entries.get(round.answerId);
  return (
    <section className="replay" aria-labelledby="replay-title">
      <header className="replay-head">
        <h2 id="replay-title">各局复盘</h2>
        <div className="replay-tabs" role="group" aria-label="选择局数">
          {rounds.map((item, itemIndex) => {
            const result = item.winnerId ? (item.winnerId === room.selfId ? 'win' : 'lose') : 'draw';
            return <button key={item.number} type="button" className="replay-tab" data-result={result}
              aria-pressed={itemIndex === index} onClick={() => setIndex(itemIndex)}
              aria-label={`第 ${item.number} 局，${result === 'win' ? '胜' : result === 'lose' ? '负' : '平'}`}>
              {item.number}
            </button>;
          })}
        </div>
        <div className="replay-pager">
          <button type="button" className="btn btn-ghost btn-sm btn-icon" aria-label="上一局记录" disabled={index === 0}
            onClick={() => setIndex(current => Math.max(0, current - 1))}><ChevronLeft size={18} aria-hidden="true" /></button>
          <button type="button" className="btn btn-ghost btn-sm btn-icon" aria-label="下一局记录" disabled={index === rounds.length - 1}
            onClick={() => setIndex(current => Math.min(rounds.length - 1, current + 1))}><ChevronRight size={18} aria-hidden="true" /></button>
        </div>
      </header>
      <div className="replay-round">
        {answer && (room.mode === 'character' ? <CharacterAvatar entry={answer} /> : <BandGlyph band={answer.band as BandTheme} />)}
        <div><span className="muted">第 {round.number} 局 / {rounds.length} · 答案</span><strong>{titleFor(answer)}</strong></div>
        <span className={`badge ${outcome === '胜' ? 'badge-win' : outcome === '负' ? 'badge-lose' : 'badge-draw'}`}>{outcome}</span>
      </div>
      {(round.myGuesses || round.opponentGuesses) && (
        <div className="replay-boards">
          {[{ label: '我的猜测', guesses: round.myGuesses }, { label: '对手猜测', guesses: round.opponentGuesses }].map(({ label, guesses }) => (
            <section key={label} aria-label={label}>
              <h3>{label}<span className="muted">{guesses?.length ?? 0} 次</span></h3>
              {guesses?.length ? (
                <GuessBoard columns={columns} guesses={guessRows(guesses, entries, room.mode)} animateLatest={false} label={label} />
              ) : <p className="muted replay-empty">无猜测记录</p>}
            </section>
          ))}
        </div>
      )}
    </section>
  );
}

export default function Online({ characters, songs, published, nav }: QuizCatalog & { nav?: ReactNode }) {
  const songPools = useMemo(() => (
    SONG_POOLS.map(pool => ({ ...pool, count: playableSongCount(songs.catalog, published, pool.id) }))
  ), [published, songs.catalog]);
  const hasSongTracks = songPools.some(pool => pool.count > 0);
  const [session, setSession] = useState(() => {
    const stored = storedSession();
    if (stored.queue?.mode === 'song' && !songPools.some(pool => pool.id === stored.queue?.pool && pool.count > 0)) {
      return { ...stored, queue: null, queueStarted: null };
    }
    return stored;
  });
  const remembered = useRef(session);
  const [mode, setMode] = useState<Mode>(() => session.queue?.mode ?? 'character');
  const [bestOf, setBestOf] = useState(() => session.queue?.bestOf ?? 3);
  const [characterPool, setCharacterPool] = useState<string | null>(() => session.queue?.mode === 'character' ? session.queue.pool : 'all');
  const [songPool, setSongPool] = useState(() => session.queue?.mode === 'song' ? session.queue.pool : 'all');
  const [room, setRoom] = useState<Room | null>(null);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState('');
  const [codeInput, setCodeInput] = useState('');
  const [deadline, setDeadline] = useState<number | null>(null);
  const [nextRoundAt, setNextRoundAt] = useState<number | null>(null);
  const [expired, setExpired] = useState(false);
  const [resultOpen, setResultOpen] = useState(false);
  const [audioState, setAudioState] = useState<'idle' | 'loading' | 'playing'>('idle');
  const [waveform, setWaveform] = useState<number[] | null>(null);
  const [progress, setProgress] = useState(0);
  const [keyboard, setKeyboard] = useState(false);
  const [bubbles, setBubbles] = useState<StampBubble[]>([]);
  const [stampCooling, setStampCooling] = useState(false);
  const seenStamps = useRef({ code: '', id: 0 });
  const action = useRef(false);
  const inviteRead = useRef(false);
  const matchButton = useRef<HTMLButtonElement>(null);
  const cancelButton = useRef<HTMLButtonElement>(null);
  const polling = useRef<AbortController | null>(null);
  const revision = useRef(0);
  const audioRevision = useRef(0);
  const animationFrame = useRef(0);
  const previousPhase = useRef('');
  const latestRoom = useRef<Room | null>(null);
  const token = session.token;

  const headers = useMemo(() => ({ Authorization: `Bearer ${token}` }), [token]);
  const player = useMemo(() => new ClipPlayer((url: string) => fetch(url, { headers, cache: 'no-store' })), [headers]);

  const remember = useCallback((next: Session) => {
    remembered.current = next;
    persistSession(next);
    setSession(next);
  }, []);
  useEffect(() => { persistSession(remembered.current); }, []);

  const resetRoom = useCallback(() => {
    latestRoom.current = null;
    setRoom(null);
    setBubbles([]);
    setResultOpen(false);
    remember({ ...remembered.current, code: '', queue: null, queueStarted: null });
  }, [remember]);

  const request = useCallback(async (name: string, data: object, signal?: AbortSignal): Promise<Reply> => {
    const response = await fetch(`/api/online/${name}`, {
      method: 'POST', cache: 'no-store', signal,
      headers: { ...headers, 'Content-Type': 'application/json' }, body: JSON.stringify(data),
    });
    const result: Reply = await response.json().catch(() => ({}));
    if (!response.ok) throw new OnlineError(result.error, response.status);
    return result;
  }, [headers]);

  const acceptRoom = useCallback((next: Room) => {
    const receipt = performance.now();
    const clockAnchor = Number.isFinite(next.serverNow) ? next.serverNow : Date.now();
    const previous = latestRoom.current;
    latestRoom.current = next;
    setRoom(next);
    // 只弹出新表情：换房间或刷新后，不重放 4 秒以前的旧表情。
    const seen = seenStamps.current;
    const stamps = next.stamps ?? [];
    const sameRoom = seen.code === next.code;
    const fresh = stamps.filter(stamp => sameRoom ? stamp.id > seen.id : clockAnchor - stamp.at < 4000);
    seenStamps.current = { code: next.code, id: Math.max(sameRoom ? seen.id : 0, ...stamps.map(stamp => stamp.id)) };
    if (fresh.length) {
      const shownAt = Date.now();
      setBubbles(list => [...list, ...fresh.map(stamp => ({
        ...stamp, side: stamp.from === next.selfId ? 'self' as const : 'other' as const, shownAt,
      }))].slice(-6));
    }
    const stageChanged = previous?.code !== next.code || previous?.round?.number !== next.round?.number || previous?.status !== next.status;
    if (next.round && stageChanged) {
      setDeadline(receipt + next.round.deadlineAt - clockAnchor);
      setNextRoundAt(next.round.nextRoundAt ? receipt + next.round.nextRoundAt - clockAnchor : null);
      setExpired(false);
    }
    const saved = remembered.current;
    if (saved.code !== next.code || saved.queue) {
      remember({ ...saved, code: next.code, queue: null, queueStarted: null });
    }
  }, [remember]);

  const operate = useCallback(async (name: string, payload: object) => {
    if (action.current) return false;
    action.current = true;
    revision.current += 1;
    polling.current?.abort();
    setBusy(true);
    setNotice('');
    try {
      const result = await request(name, payload);
      if (result.room) acceptRoom(result.room);
      else if (name === 'leave') {
        resetRoom();
        const url = new URL(location.href);
        if (url.searchParams.has('room')) {
          url.searchParams.delete('room');
          history.replaceState(history.state, '', url);
        }
        setCodeInput('');
      } else if (name === 'cancel') {
        remember({ ...remembered.current, queue: null, queueStarted: null });
      }
      return true;
    } catch (error) {
      if (name === 'queue') remember({ ...remembered.current, queue: null, queueStarted: null });
      setNotice(error instanceof OnlineError ? error.message : '连接失败，请再试一次。');
      return false;
    } finally {
      action.current = false;
      setBusy(false);
    }
  }, [acceptRoom, remember, request, resetRoom]);

  useEffect(() => {
    if (inviteRead.current) return;
    inviteRead.current = true;
    const code = new URLSearchParams(location.search).get('room')?.trim().toUpperCase() ?? '';
    const stored = remembered.current;
    if (ROOM_CODE.test(code) && !stored.code && !stored.queue) {
      setCodeInput(code);
      void operate('join', { code });
    }
  }, [operate]);

  const phase = room?.status;
  useEffect(() => {
    if (busy || action.current || (!session.code && !session.queue)) return;
    let timer = 0;
    let closed = false;
    const step = async () => {
      const currentRevision = revision.current;
      const controller = new AbortController();
      polling.current = controller;
      try {
        const response = session.code
          ? await request('room', { code: session.code }, controller.signal)
          : await request('queue', session.queue!, controller.signal);
        if (closed || currentRevision !== revision.current) return;
        if (response.room) acceptRoom(response.room);
        setNotice(message => message === '连接中断，正在重试。' ? '' : message);
      } catch (error) {
        if (closed || controller.signal.aborted || currentRevision !== revision.current) return;
        if (error instanceof OnlineError && error.status >= 400 && error.status < 500) {
          // 已结束的房间过期后保留复盘画面，只停止轮询。
          if (phase === 'finished') { closed = true; return; }
          resetRoom();
          setNotice(error.message);
          return;
        }
        setNotice('连接中断，正在重试。');
      } finally {
        if (!closed && currentRevision === revision.current) {
          timer = window.setTimeout(step, phase === 'playing' ? 680 : phase === 'finished' ? 2500 : 1150);
        }
      }
    };
    timer = window.setTimeout(step, !phase && session.code ? 0 : phase === 'playing' ? 680 : 1150);
    return () => {
      closed = true;
      window.clearTimeout(timer);
      polling.current?.abort();
    };
  }, [acceptRoom, busy, phase, request, resetRoom, session.code, session.queue]);

  const stopAudio = useCallback(() => {
    audioRevision.current += 1;
    player.stop();
    cancelAnimationFrame(animationFrame.current);
    setProgress(0);
    setAudioState('idle');
  }, [player]);
  useEffect(() => () => {
    player.dispose();
    cancelAnimationFrame(animationFrame.current);
    audioRevision.current += 1;
  }, [player]);
  const activeRound = room?.round;
  const activeTracks = activeRound?.tracks ?? (activeRound?.track ? [activeRound.track] : []);
  const trackStage = activeTracks.join(',');
  useEffect(() => { stopAudio(); setWaveform(null); }, [
    phase, activeRound?.number, activeRound?.clipLength, trackStage, expired, stopAudio,
  ]);

  useEffect(() => {
    const current = room ? `${room.code}:${phase}:${activeRound?.number ?? 0}` : '';
    const old = previousPhase.current;
    previousPhase.current = current;
    if (phase === 'finished' && current !== old && old.startsWith(`${room?.code}:`)) setResultOpen(true);
    else if (phase !== 'finished') setResultOpen(false);
  }, [room?.code, phase, activeRound?.number]);

  const expire = useCallback(() => setExpired(true), []);
  const opponent = room?.players.find(person => person.id !== room.selfId);
  const self = room?.players.find(person => person.id === room.selfId);
  const inSeries = phase === 'playing' || phase === 'between';
  const entries = useMemo(() => (
    room?.mode === 'song' ? songPoolEntries(songs.catalog, room.pool ?? 'all')
      : characterPoolEntries(characters, room?.pool ?? 'all')
  ), [characters, room?.mode, room?.pool, songs.catalog]);
  const poolName = room && (room.mode === 'character' ? characterPoolName(room.pool ?? 'all')
    : songPools.find(pool => pool.id === (room.pool ?? 'all'))?.name);
  const entriesById = useMemo(() => new Map(entries.map(entry => [entry.id, entry])), [entries]);
  const columns = room?.mode === 'song' ? SONG_COLUMNS : CHARACTER_COLUMNS;
  const answer = activeRound?.answerId ? entriesById.get(activeRound.answerId) : undefined;
  const waiting = phase === 'waiting';
  const playing = phase === 'playing';
  const queued = Boolean(session.queue);
  const connecting = Boolean(session.code && !room);
  const setup = !room && !queued && !connecting;
  const countCharacters = (pool: string) => characterPoolEntries(characters, pool).length;
  const pool = mode === 'character' ? (characterPool && countCharacters(characterPool) > 0 ? characterPool : null)
    : songPools.find(option => option.id === songPool && option.count > 0)?.id;
  const settings: Settings | null = pool ? { mode, bestOf, pool } : null;
  const alreadyReady = Boolean(room && activeRound?.readyPlayerIds.includes(room.selfId));
  const outcome = room && activeRound ? (
    (phase === 'finished' ? room.winnerId : activeRound.winnerId) === room.selfId ? '你赢了' :
      (phase === 'finished' ? room.winnerId : activeRound.winnerId) === null ? '平局' : '对手获胜'
  ) : '';
  const guesses = activeRound?.myGuesses ?? [];
  const fx = useGuessEffects();
  const lastGuess = useRef({ key: '', count: -1 });
  const guessKey = room && activeRound ? room.code + ':' + activeRound.number : '';
  useEffect(() => {
    const previous = lastGuess.current;
    lastGuess.current = { key: guessKey, count: guesses.length };
    // 只在同一局里自己的猜测变多时触发，刷新或换局不会补播。
    if (!guessKey || previous.key !== guessKey || guesses.length <= previous.count) return;
    const feedback = guesses.at(-1)?.feedback;
    if (feedback?.correct || (feedback && [feedback.band, feedback.instrument, feedback.birthday].every(level => level === 'match'))) fx.celebrate();
    else fx.miss();
  }, [guessKey, guesses, fx.celebrate, fx.miss]);
  const remaining = Math.max(0, (activeRound?.guessLimit ?? 0) - guesses.length);
  const submitLive = playing && !expired && remaining > 0;

  function join(event: FormEvent) {
    event.preventDefault();
    const code = codeInput.trim().toUpperCase();
    if (!ROOM_CODE.test(code)) { setNotice(ERROR_LABELS.invalid_room_code); return; }
    void operate('join', { code });
  }

  async function findMatch() {
    if (action.current || !settings) return;
    const keepFocus = document.activeElement === matchButton.current;
    const now = Date.now();
    remember({ ...remembered.current, queue: settings, queueStarted: now });
    await operate('queue', settings);
    if (keepFocus) requestAnimationFrame(() => cancelButton.current?.focus());
  }

  async function cancelMatch() {
    const keepFocus = document.activeElement === cancelButton.current;
    await operate('cancel', {});
    if (keepFocus) requestAnimationFrame(() => matchButton.current?.focus());
  }

  async function copy(value: string, label: string) {
    try {
      await navigator.clipboard.writeText(value);
      setNotice(label);
    } catch { setNotice(value); }
  }

  async function playAudio() {
    if (audioState !== 'idle') { stopAudio(); return; }
    if (!room || !activeRound?.clipLength || !playing || expired || !activeTracks.length) return;
    const next = ++audioRevision.current;
    const inputs = activeTracks.map(track => {
      const query = new URLSearchParams({ code: room.code, round: String(activeRound.number), track });
      return `/api/online/audio?${query}`;
    });
    setNotice('');
    setAudioState('loading');
    try {
      await player.play(inputs, activeRound.clipLength, (duration: number, heights: number[]) => {
        if (next !== audioRevision.current) return;
        setWaveform(heights);
        setAudioState('playing');
        const started = performance.now();
        const step = (now: number) => {
          if (next !== audioRevision.current) return;
          const fraction = Math.min(1, (now - started) / (duration * 1000));
          setProgress(fraction);
          if (fraction < 1) animationFrame.current = requestAnimationFrame(step);
        };
        animationFrame.current = requestAnimationFrame(step);
      }, () => { if (next === audioRevision.current) stopAudio(); });
    } catch {
      if (next !== audioRevision.current) return;
      stopAudio();
      setNotice('片段加载失败，请重试。');
    }
  }

  const leave = () => room && void operate('leave', { code: room.code });
  const characterMap = useMemo(() => new Map(characters.map(entry => [entry.id, entry])), [characters]);
  const dropBubble = useCallback((id: number) => setBubbles(list => list.filter(bubble => bubble.id !== id)), []);
  async function sendStamp(stampId: string) {
    const current = latestRoom.current;
    if (!current || stampCooling) return;
    setStampCooling(true);
    window.setTimeout(() => setStampCooling(false), STAMP_COOLDOWN_MS);
    try {
      const result = await request('stamp', { code: current.code, stampId });
      if (result.room && latestRoom.current?.code === current.code) acceptRoom(result.room);
    } catch (error) {
      if (!(error instanceof OnlineError && error.status === 429)) {
        setNotice(error instanceof OnlineError ? error.message : '连接失败，请再试一次。');
      }
    }
  }
  const canStamp = Boolean(room && room.players.length === 2);
  const leaveLabel = inSeries ? '认输离开' : '离开房间';
  const selectedGuesses = useMemo(() => new Set(guesses.map(guess => guess.entryId)), [guesses]);
  const barLevels = waveform ?? Array.from({ length: 52 }, (_item, index) =>
    14 + 67 * Math.abs(Math.sin(index * .61) * Math.cos(index * .23)));
  const scoreStatus = playing && activeRound ? <>
    <span className="guess-pips" aria-hidden="true">
      {Array.from({ length: activeRound.guessLimit }, (_, index) => <i key={index} data-state={index < guesses.length ? 'miss' : 'open'} />)}
    </span>
    <span className="guess-count">剩余 <strong>{remaining}</strong> 次</span>
    <span className="status-opponent"><UsersRound size={14} aria-hidden="true" />对手已猜 {activeRound.opponentGuessCount} 次</span>
    <Countdown deadline={deadline} onExpire={expire} />
  </> : undefined;
  const guessDock = playing && room && activeRound ? (
    <GuessInputBar key={`${room.code}:${activeRound.number}`} entries={entries} usedIds={selectedGuesses}
      disabled={!submitLive} placeholder={room.mode === 'song' ? '输入曲名' : '输入角色名或别名'}
      onFocusChange={setKeyboard}
      renderOption={entry => <>
        {room.mode === 'song' ? <BandGlyph band={entry.band as BandTheme} /> : <CharacterAvatar entry={entry} size="sm" />}
        <span className="option-name">{titleFor(entry)}</span>
        <span className="option-meta">{room.mode === 'song' ? BAND_NAMES[entry.band] : entry.jp}</span>
      </>}
      onPick={entry => operate('guess', { code: room.code, guessId: entry.id, roundNumber: activeRound.number })} />
  ) : undefined;
  const setupDock = setup && (
    <div className="dock-actions">
      <span className="dock-hint" data-warn={!settings}>
        {settings ? `${MODES[mode]} · BO${bestOf}` : '至少选择一支乐队'}
      </span>
      <button ref={matchButton} type="button" className="btn btn-lg btn-secondary" disabled={busy || !settings}
        onClick={() => void findMatch()}><Shuffle size={18} aria-hidden="true" />随机匹配</button>
      <button type="button" className="btn btn-lg btn-primary" disabled={busy || !settings}
        onClick={() => { if (settings) void operate('create', settings); }}><Plus size={18} aria-hidden="true" />创建房间</button>
    </div>
  );

  const isHost = Boolean(room && room.hostId === room.selfId);
  const settingsLine = room ? [
    MODES[room.mode], `BO${room.bestOf}`, poolName,
    room.mode === 'song' && room.track ? (room.track === 'random' ? '随机音轨' : TRACKS[room.track]) : '',
  ].filter((item): item is string => Boolean(item)) : [];
  const winsNeeded = room ? Math.ceil(room.bestOf / 2) : 0;
  const waitingDock = room && waiting && (
    <div className="dock-actions">
      <span className="dock-hint">{opponent ? '对手已就位' : '等待对手加入…'}</span>
      {isHost ? (
        <button className="btn btn-lg btn-primary" type="button" disabled={busy || !opponent} onClick={() => void operate('start', { code: room.code })}>
          <Play size={18} fill="currentColor" aria-hidden="true" />开始对局
        </button>
      ) : <span className="btn btn-lg btn-secondary is-static" role="status"><Hourglass size={18} aria-hidden="true" />等待房主开始</span>}
    </div>
  );
  const betweenDock = room && activeRound && phase === 'between' && (
    <div className="dock-actions">
      <span className="dock-hint">{nextRoundAt ? <>下一局 <Countdown deadline={nextRoundAt} /></> : '准备下一局'}</span>
      <button className="btn btn-lg btn-primary" type="button" disabled={busy || alreadyReady}
        onClick={() => void operate('ready', { code: room.code, roundNumber: activeRound.number })}>
        {alreadyReady ? <><Check size={18} aria-hidden="true" />已准备</> : '准备下一局'}
      </button>
    </div>
  );
  const answerMedia = (entry?: Entry, size: 'md' | 'lg' = 'md') => entry && (room?.mode === 'character'
    ? <CharacterAvatar entry={entry} size={size} /> : <BandGlyph band={entry.band as BandTheme} />);

  return (
    <Page title="联机对战" className={'online-page' + (playing ? ' game-page' : '') + fx.className} keyboard={keyboard && playing}
      dockStatus={playing && activeRound && <>
        <span>剩余 <strong>{remaining}</strong> 次</span>
        <span className="status-opponent">对手 {activeRound.opponentGuessCount} 次</span>
        <Countdown deadline={deadline} />
      </>}
      icon={<Swords size={18} aria-hidden="true" />}
      nav={nav} statusBar={scoreStatus} dock={guessDock || setupDock || waitingDock || betweenDock || undefined}
      actions={room && (<>
        {canStamp && <StampPicker characters={characterMap} onSend={stampId => void sendStamp(stampId)} cooling={stampCooling} />}
        <button className="btn btn-ghost btn-sm btn-caution" type="button" aria-label={leaveLabel} data-tip={leaveLabel} onClick={leave} disabled={busy}>
          <DoorOpen size={16} aria-hidden="true" /><span className="btn-text">{leaveLabel}</span>
        </button>
      </>)}>
      {fx.layer}
      {bubbles.length > 0 && <StampFeed bubbles={bubbles} characters={characterMap} onDone={dropBubble} />}
      {notice && <p className="notice" role="status">{notice}</p>}
      {connecting && <p className="page-loading" role="status"><span><span className="spinner" aria-hidden="true" /> 正在重连…</span></p>}
      {setup && (
        <div className="online-lobby">
          <header className="picker-intro">
            <h2>开一局</h2>
          </header>
          <form className="online-join" onSubmit={join}>
            <label htmlFor="online-code">有房间码？</label>
            <div className="online-join-row">
              <input id="online-code" className="input online-code-input" type="text" placeholder="6 位房间码" maxLength={6} autoComplete="off"
                autoCapitalize="characters" spellCheck={false} value={codeInput} enterKeyHint="go"
                onChange={event => setCodeInput(event.target.value.toUpperCase())} disabled={busy} />
              <button className="btn btn-secondary" type="submit" disabled={busy}><LogIn size={16} aria-hidden="true" />加入</button>
            </div>
          </form>
          <div className="online-rules">
            <fieldset className="picker-section" disabled={busy}>
              <legend>玩法</legend>
              <div className="choice-grid" data-cols="2">
                <ChoiceCard type="radio" name="online-mode" value="character" checked={mode === 'character'}
                  onChange={() => setMode('character')} media={<UsersRound size={22} />} title={MODES.character} meta="六次机会" />
                <ChoiceCard type="radio" name="online-mode" value="song" checked={mode === 'song'} disabled={!hasSongTracks}
                  onChange={() => setMode('song')} media={<Disc3 size={22} />} title={MODES.song}
                  meta={hasSongTracks ? '三次机会' : '音轨准备中'} />
              </div>
            </fieldset>
            <fieldset className="picker-section" disabled={busy}>
              <legend>赛制</legend>
              <div className="segmented bo-switch">
                {BO_OPTIONS.map(option => (
                  <label key={option}>
                    <input type="radio" name="online-bo" value={option} checked={bestOf === option} onChange={() => setBestOf(option)} />
                    BO{option}
                  </label>
                ))}
              </div>
            </fieldset>
          </div>
          <fieldset className="picker-section" disabled={busy}>
            <legend>{mode === 'character' ? '角色池' : '曲池'}</legend>
            {mode === 'character'
              ? <CharacterPoolPicker pool={characterPool} onChange={setCharacterPool} countEntries={countCharacters} characters={characters} disabled={busy} />
              : <SongPoolPicker pools={songPools} value={songPools.find(option => option.id === songPool && option.count > 0)?.id} onChange={setSongPool} disabled={busy} />}
          </fieldset>
        </div>
      )}
      {!room && session.queue && (
        <section className="queue-card" aria-labelledby="queue-title">
          <div className="queue-pulse" aria-hidden="true"><Swords size={30} /></div>
          <h2 id="queue-title" role="status">正在匹配对手…</h2>
          <p className="queue-settings">
            {MODES[session.queue.mode]} · BO{session.queue.bestOf} · {session.queue.mode === 'character'
              ? characterPoolName(session.queue.pool) : songPools.find(option => option.id === session.queue?.pool)?.name}
          </p>
          <p className="queue-elapsed">已等待 <QueueElapsed startedAt={session.queueStarted ?? Date.now()} /></p>
          <button ref={cancelButton} type="button" className="btn btn-secondary" disabled={busy} onClick={() => void cancelMatch()}>取消匹配</button>
        </section>
      )}
      {room && waiting && (
        <section className="room-card" aria-labelledby="room-title">
          <div className="room-code-block">
            <h2 id="room-title" className="room-label">房间码</h2>
            <p className="room-code" aria-label={'房间码 ' + room.code.split('').join(' ')}>{room.code}</p>
            <div className="room-share">
              <button className="btn btn-secondary btn-sm" type="button" onClick={() => void copy(room.code, '已复制房间码。')}>
                <Copy size={15} aria-hidden="true" />复制房间码
              </button>
              <button className="btn btn-secondary btn-sm" type="button" onClick={() => {
                const url = new URL(location.href);
                url.searchParams.set('room', room.code);
                url.hash = 'online';
                void copy(url.href, '已复制邀请链接。');
              }}><Link2 size={15} aria-hidden="true" />复制邀请链接</button>
            </div>
          </div>
          <ul className="room-settings" aria-label="房间设置">{settingsLine.map(item => <li key={item}>{item}</li>)}</ul>
          <div className="seats" aria-label="房间成员">
            <div className="seat" data-filled="true">
              <span className="seat-avatar" aria-hidden="true">你</span>
              <div><strong>你</strong><span className="muted">{isHost ? '房主' : '已加入'}</span></div>
            </div>
            <span className="seats-vs" aria-hidden="true">VS</span>
            <div className="seat" data-filled={Boolean(opponent)}>
              <span className="seat-avatar" aria-hidden="true">{opponent ? '对' : <span className="spinner" />}</span>
              <div><strong>{opponent ? '对手' : '等待对手'}</strong>
                <span className="muted">{opponent ? (isHost ? '已加入' : '房主') : '未加入'}</span></div>
            </div>
          </div>
          <p className="sr-only" role="status">{opponent ? '对手已加入' : '等待对手加入'}</p>
        </section>
      )}
      {room && activeRound && !waiting && (
        <section className="match" aria-label="联机对局">
          <div className="scoreboard" aria-label="比分">
            {[
              { name: '你', participant: self, side: 'self' },
              { name: '对手', participant: opponent, side: 'other' },
            ].map(({ name, participant, side }) => {
              const ready = Boolean(participant && activeRound.readyPlayerIds.includes(participant.id));
              return (
                <div key={name} className="score-side" data-side={side}>
                  <span className="score-name">{name}
                    {phase === 'between' && <span className="score-ready" data-ready={ready}>{ready ? '已准备' : '未准备'}</span>}
                  </span>
                  <strong className="score-value">{participant?.score ?? 0}</strong>
                  <span className="score-pips" aria-hidden="true">
                    {Array.from({ length: winsNeeded }, (_, index) => <i key={index} data-on={index < (participant?.score ?? 0) || undefined} />)}
                  </span>
                </div>
              );
            })}
            <div className="score-round">
              <strong>第 {activeRound.number} 局</strong>
              <span className="muted">{settingsLine.slice(0, 3).join(' · ')}</span>
            </div>
          </div>
          {room.mode === 'song' && playing && (
            <section className="song-stage" aria-label="听歌题目">
              <div className="song-player" data-playing={audioState === 'playing' || undefined}>
                <button type="button" className="song-play" onClick={() => void playAudio()} disabled={busy || expired}
                  aria-label={audioState === 'loading' ? '取消加载' : audioState === 'playing' ? '停止片段' : '播放片段'}>
                  {audioState === 'loading' ? <span className="spinner" aria-hidden="true" />
                    : audioState === 'playing' ? <Square size={22} fill="currentColor" aria-hidden="true" /> : <Play size={24} fill="currentColor" aria-hidden="true" />}
                </button>
                <div className="song-signal">
                  <div className="waveform" aria-hidden="true">{barLevels.map((height, index) => (
                    <i key={index} className={index / barLevels.length < progress ? 'heard' : undefined} style={{ height: `${height}%` }} />
                  ))}</div>
                  <TrackLadder stage={Math.max(0, activeTracks.length - 1)} seconds={activeRound.clipLength ?? undefined} />
                </div>
              </div>
            </section>
          )}
          {!playing && (
            <section className="round-result" data-tone={outcome === '你赢了' ? 'win' : outcome === '平局' ? 'draw' : 'lose'}
              key={`${room.code}:${phase}:${activeRound.number}`} aria-label="本局结果">
              {answerMedia(answer, 'lg')}
              <div>
                <span role="status" className="round-result-label">{phase === 'finished' ? '对局结束' : `第 ${activeRound.number} 局结束`} · {outcome}</span>
                <h2>{titleFor(answer)}</h2>
                {phase === 'finished' && room.reason === 'forfeit' && <p className="muted">有玩家离开了对局。</p>}
              </div>
              {phase === 'finished' && <button type="button" className="btn btn-secondary" onClick={leave} disabled={busy}>
                <DoorOpen size={16} aria-hidden="true" />返回大厅
              </button>}
            </section>
          )}
          {phase === 'finished' && room.history.length ? (
            <Replay key={room.code} room={room} entries={entriesById} />
          ) : guesses.length > 0 && (
            <GuessBoard columns={columns} guesses={guessRows(guesses, entriesById, room.mode)} animateLatest={playing} />
          )}
          {playing && guesses.length === 0 && <div className="game-empty">
            {room.mode === 'song' ? <Disc3 size={36} strokeWidth={1.5} aria-hidden="true" /> : <UsersRound size={36} strokeWidth={1.5} aria-hidden="true" />}
            {room.mode === 'character' && <ClueLegend />}
          </div>}
          <AnswerOverlay open={phase === 'finished' && resultOpen} title={outcome} name={titleFor(answer)} eyebrow="最后一局答案"
            media={answerMedia(answer, 'lg')}
            tone={room.winnerId === room.selfId ? 'success' : room.winnerId ? 'danger' : 'neutral'}
            details={[
              { label: '比分', value: `${self?.score ?? 0} : ${opponent?.score ?? 0}` },
              ...(answer && room.mode === 'character' ? [
                { label: '乐队', value: BAND_NAMES[answer.band] ?? answer.band },
                { label: '担当', value: instrumentsFor(answer) },
                { label: '生日', value: birthdayFor(answer) },
              ] : []),
            ]}
            onClose={() => setResultOpen(false)}
            actions={<button type="button" className="btn btn-primary" onClick={() => setResultOpen(false)}>查看各局复盘</button>} />
        </section>
      )}
    </Page>
  );
}
