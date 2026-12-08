// SPDX-License-Identifier: AGPL-3.0-only
// Lobby cards, Countdown, and round-review markup adapted from csgofriberg
// client/src/pages/SingleLobby.tsx, MultiLobby.tsx, and MultiRoom.tsx at 4ef158e81cad607bbea1d52764a55a688a0fdc39.
// The data, actions, and presentation below have been modified for 邦一把.
import { Fragment, useCallback, useEffect, useId, useLayoutEffect, useMemo, useRef, useState } from 'react';
import type { FormEvent, ReactNode } from 'react';
import { Check, ChevronLeft, ChevronRight, Copy, Disc3, DoorOpen, Hourglass, Link2, LogIn, Play, Plus, Shuffle, Square, Swords, Timer, UsersRound } from 'lucide-react';
import Page from './components/Page';
import GuessInputBar from './components/GuessInputBar';
import { useGuessEffects } from './components/GuessEffects';
import GuessBoard, { ClueLegend } from './components/GuessBoard';
import TrackLadder from './components/TrackLadder';
import VoiceAvatar from './components/VoiceAvatar';
import { BandGlyph, type BandTheme, CharacterAvatar } from './BandArtwork';
import AnswerOverlay from './components/AnswerOverlay';
import AudioSpectrum, { type AudioSpectrumState } from './components/AudioSpectrum';
import FeverPlayback, { FeverSkipDock, type FeverWindow } from './components/FeverPlayback';
import MatchVoice from './components/MatchVoice';
import { ResultVoiceButton, useResultVoice } from './components/ResultVoice';
import { type StampBubble, type StampEvent, STAMP_MESSAGES, StampFeed, StampPicker } from './components/Stamps';
import { STAMP_COOLDOWN_MS } from '../../dist/stamps.mjs';
import CharacterPoolPicker from './components/CharacterPoolPicker';
import GameModePicker from './components/GameModePicker';
import SongDifficultyPicker from './components/SongDifficultyPicker';
import SongPoolPicker from './components/SongPoolPicker';
import { formatPercent } from './accountClient';
import { ensureGuestToken, GUEST_SESSION_KEY, guestHeaders, newGuestToken } from './guestSession';
import { GAME_MODE_LABELS, localBandName, localEntryName, localPoolName, useI18n, type Language, type Translator } from './i18n';
import { ONLINE_MESSAGES } from './onlineMessages';
import { CHARACTER_COLUMNS, characterAnswerDetails, characterClueCells, type CharacterFeedback } from './characterClues';
import { songAnswerDetails, songClueCells, SONG_CLUE_COLUMNS, type SongFeedback } from './songClues';
import { voiceAnswerDetails, voiceClueCells, VOICE_COLUMNS, VOICE_LEGEND, type VoiceFeedback } from './voiceClues';
import { SONG_DIFFICULTY_LABELS } from './songDifficulty';
import { sitePath } from './sitePath';
import { InviteFriendButton, PostMatchFriends } from './SocialRoomActions';
import type { Entry, QuizCatalog, QuizMode as Mode, SongDifficulty, Track } from './types';
import { ClipPlayer, TRACKS } from '../../dist/audio.mjs';
import { characterPoolEntries, normalizeCharacterPool, normalizeSongPool, playableSongCount, SONG_POOLS, songPoolEntries } from '../../dist/song-pools.mjs';

type PlayerCount = 2 | 3 | 4;
type Settings = { mode: Mode; bestOf: number; pool: string; difficulty?: SongDifficulty; playerCount?: PlayerCount };
type QueuedPlayer = PlayerStats & { seat: number; isSelf: boolean };
type QueueProgress = { waiting: number; playerCount: PlayerCount; isHost: boolean; canStart: boolean; players?: QueuedPlayer[] };
type Session = { token: string; code: string; queue: Settings | null; queueStarted: number | null };
type Guess = { entryId: string | null; feedback: Partial<CharacterFeedback | SongFeedback | VoiceFeedback> };
type Person = { id: string; name: string; username?: string; score: number; forfeited?: boolean };
type Settled = {
  number: number; winnerId: string | null; answerId: string; myGuesses?: Guess[]; opponentGuesses?: Guess[];
  opponents?: { id: string; guesses: Guess[] }[];
};
type SongTiming = {
  stage: number; playAt: number | null; answerAt: number | null; deadlineAt: number | null;
  readyPlayerIds: string[]; answered: boolean;
};
type SongClock = { playAt: number; answerAt: number; deadlineAt: number };
type ClockSample = { code: string; offset: number; latency: number };
type Round = {
  number: number; deadlineAt: number | null; nextRoundAt: number | null; clipLength: number | null;
  track: Track | null; tracks?: Track[]; guessLimit: number; myGuesses: Guess[]; opponentGuessCount: number;
  opponents?: { id: string; guessCount: number; guesses?: Guess[] }[];
  readyPlayerIds: string[]; winnerId: string | null; reason: string | null; answerId?: string; songTiming?: SongTiming;
  fever?: FeverWindow;
};
type PlayerStats = {
  username: string | null; soloAccuracy: number | null; soloWinRate: number | null;
  onlineWinRate: number | null; soloGames: number; onlineGames: number;
};
type IntroPlayer = PlayerStats & { id: string };
type RoomIntro = { autoStartAt: number | null; players: IntroPlayer[] };
type Room = Settings & {
  code: string; selfId: string; hostId: string; serverNow: number; players: Person[];
  track: Track | 'random' | null;
  status: 'waiting' | 'playing' | 'between' | 'finished'; winnerId: string | null;
  reason: string | null; round: Round | null; history: Settled[]; intro?: RoomIntro;
  stamps?: StampEvent[]; stampUntil?: number;
};
type Reply = { room?: Room; stamp?: StampEvent; queued?: boolean; progress?: QueueProgress; settings?: Settings; left?: boolean; error?: string };

const ROOM_CODE = /^[2-9A-HJ-NP-Z]{6}$/;
const BO_OPTIONS = [1, 3, 5, 7];
const PLAYER_COUNTS: PlayerCount[] = [2, 3, 4];
const ERROR_LABELS: Record<string, string> = {
  active_room: '你已在另一个房间。',
  invalid_guess: '这项猜测不在题库里。',
  invalid_room_code: '请输入正确的 6 位房间码。',
  invalid_settings: '这个题池或赛制不可用。',
  queue_offer_unavailable: '这场随机匹配已结束。',
  queue_not_found: '当前匹配已失效。',
  queue_not_ready: '至少两名玩家才能提前开局。',
  queue_not_host: '由匹配发起人提前开局。',
  no_characters: '这个题池没有可用角色。',
  no_voice_actors: '这个题库暂无可出题的声优。',
  no_song_tracks: '音轨准备中。',
  not_host: '由房主开始对局。',
  not_in_room: '你已离开这个房间。',
  room_full: '房间已满或对局已经开始。',
  room_not_found: '找不到这个房间，可能已经关闭。',
  room_waiting: '对局尚未开始。',
  stamp_closed: '这场对局的表情已关闭。',
  stamp_cooldown: '表情发得太快了。',
  invalid_stamp: '这个表情不可用。',
  unauthorized: '登录已过期，请重新登录。',
  waiting_for_player: '等房间坐满后即可开始。',
};
const MESSAGES = { ...ONLINE_MESSAGES, ...STAMP_MESSAGES };
const RECENT_STAMP_MS = 4_000;
const SONG_COLUMNS = [...SONG_CLUE_COLUMNS, { key: 'result', label: '结果' }];
const PLAYER_STATS = [
  ['soloAccuracy', '单人正确率'], ['soloWinRate', '单人胜率'], ['onlineWinRate', '联机胜率'],
] as const;

class OnlineError extends Error {
  status: number;
  constructor(code: string | undefined, status: number) {
    super((code && ERROR_LABELS[code]) || '连接失败，请再试一次。');
    this.status = status;
  }
}

function validPlayerCount(value: unknown): PlayerCount {
  return value === 3 || value === 4 ? value : 2;
}

function storedSession(storageKey: string, signedIn: boolean): Session {
  let saved: Partial<Session> = {};
  try { saved = JSON.parse(localStorage.getItem(storageKey) || '{}') ?? {}; } catch { /* Continue with a new session. */ }
  const savedPool = saved.queue?.pool ?? 'all';
  const mode = saved.queue?.mode;
  const pool = mode === 'song' ? normalizeSongPool(savedPool) : normalizeCharacterPool(savedPool);
  const queue = saved.queue && pool && mode && Object.hasOwn(GAME_MODE_LABELS, mode) ? {
    ...saved.queue, pool, playerCount: validPlayerCount(saved.queue.playerCount),
    difficulty: saved.queue.mode === 'song' ? (saved.queue.difficulty === 'normal' ? 'normal' : 'veteran') : undefined,
  } : null;
  return {
    token: signedIn ? '' : ensureGuestToken() ?? newGuestToken(),
    code: saved.code && ROOM_CODE.test(saved.code) ? saved.code : '',
    queue,
    queueStarted: queue ? saved.queueStarted ?? Date.now() : null,
  };
}

function persistSession(storageKey: string, session: Session) {
  try { localStorage.setItem(storageKey, JSON.stringify(session)); } catch { /* Session remains in memory. */ }
}

function formatSeconds(value: number) {
  return `${Math.floor(value / 60)}:${String(value % 60).padStart(2, '0')}`;
}

function titleFor(entry: Entry | undefined, language: Language) { return localEntryName(entry, language) || '—'; }

function playerName(person: Person, t: Translator) {
  if (person.username) return person.username;
  const number = /^玩家 (\d+)$/.exec(person.name)?.[1];
  return number ? t('玩家 {number}', { number }) : person.name;
}

function entryMedia(entry: Entry | undefined, mode: Mode, size?: 'sm' | 'md' | 'lg') {
  if (!entry) return undefined;
  if (mode === 'song') return <BandGlyph band={entry.band as BandTheme} />;
  if (mode === 'voice') return <VoiceAvatar entry={entry} size={size} />;
  return <CharacterAvatar entry={entry} size={size} />;
}

function guessRows(guesses: Guess[], entries: Map<string, Entry>, mode: Mode, language: Language, t: Translator, answerId?: string) {
  return guesses.map(({ entryId, feedback }, index) => {
    if (entryId === null) return { id: 'skip-' + index, name: t('已跳过'), cells: [] };
    const entry = entries.get(entryId);
    const songFeedback = feedback as Partial<SongFeedback>;
    const correct = mode === 'character' ? entryId === answerId : songFeedback.correct;
    const cells = mode === 'character' ? characterClueCells(entry, feedback as Partial<CharacterFeedback>, language)
      : mode === 'voice' ? voiceClueCells(entry, feedback as Partial<VoiceFeedback>, language) : [
      ...songClueCells(entry, songFeedback, language),
      { key: 'result', text: '', tag: t(correct ? '猜对了' : '猜错了'),
        level: correct ? 'correct' as const : 'wrong' as const },
    ];
    return { id: entryId, name: titleFor(entry, language), avatar: entryMedia(entry, mode, 'sm'), cells, correct };
  });
}

function Countdown({ deadline, onExpire, urgent = true }: { deadline: number | null; onExpire?: () => void; urgent?: boolean }) {
  const { t } = useI18n(ONLINE_MESSAGES);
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
  return <span className="countdown" data-urgent={urgent && left <= 15 || undefined} role="timer" aria-label={t('剩余时间')}><Timer size={15} aria-hidden="true" />{formatSeconds(left)}</span>;
}

function useSongPhase(clock: SongClock | null) {
  const [, refresh] = useState(0);
  useEffect(() => {
    if (!clock) return;
    let timer = 0;
    const scheduleBoundary = () => {
      const now = performance.now();
      const boundary = [clock.playAt, clock.answerAt, clock.deadlineAt].find(time => time > now);
      if (boundary === undefined) return;
      timer = window.setTimeout(() => {
        refresh(revision => revision + 1);
        scheduleBoundary();
      }, Math.ceil(boundary - now));
    };
    scheduleBoundary();
    return () => window.clearTimeout(timer);
  }, [clock]);
  if (!clock) return 'waiting';
  const now = performance.now();
  if (now < clock.playAt) return 'preparing';
  if (now < clock.answerAt) return 'listening';
  if (now < clock.deadlineAt) return 'answering';
  return 'elapsed';
}

function songPrompt(phase: ReturnType<typeof useSongPhase>, selfReady: boolean, answered: boolean, multiplayer: boolean) {
  switch (phase) {
    case 'waiting': return multiplayer
      ? selfReady ? '等待其他玩家开启音频' : '所有玩家开启音频后开始'
      : selfReady ? '等待对手开启音频' : '双方开启音频后开始';
    case 'preparing': return '即将播放';
    case 'listening': return '播放中';
    case 'answering': return answered ? '已作答' : '请作答';
    case 'elapsed': return '等待同步';
  }
}

function QueueElapsed({ startedAt }: { startedAt: number }) {
  const { t } = useI18n(ONLINE_MESSAGES);
  const secondsNow = () => Math.max(0, Math.floor((Date.now() - startedAt) / 1000));
  const [seconds, setSeconds] = useState(secondsNow);
  useEffect(() => {
    const tick = () => setSeconds(secondsNow());
    tick();
    const interval = window.setInterval(tick, 250);
    return () => window.clearInterval(interval);
  }, [startedAt]);
  return <time aria-label={t('匹配等待时间')}>{formatSeconds(seconds)}</time>;
}

type StatsPlayer = { key: string; name: string; isSelf: boolean; record?: PlayerStats };

function PlayerStatsTable({ players, waiting = false }: { players: StatsPlayer[]; waiting?: boolean }) {
  const { t, language } = useI18n(ONLINE_MESSAGES);
  const id = useId();
  const versus = !waiting && players.length === 2;
  const columns = versus ? [players[0], null, players[1]] : [null, ...players];

  return <table className={waiting ? 'matchup-table queue-roster' : 'matchup-table'}>
      <caption className="sr-only">{t('玩家战绩')}</caption>
      <thead><tr>
        {columns.map(person => {
          if (!person) return <th key="stats" scope="col" className="matchup-center">
            {versus && <span className="matchup-vs" aria-hidden="true">VS</span>}
            <span className="sr-only">{t('战绩')}</span>
          </th>;
          const { key, name, isSelf, record } = person;
          return <th key={key} scope="col" id={`${id}-${key}`}>
            <strong className="matchup-name">
              {name}
              {isSelf && <span className="matchup-you">{t('你')}</span>}
            </strong>
            {record && record.soloGames + record.onlineGames > 0 && <span className="matchup-sample">
              {t('单人 {solo} 局 · 联机 {online} 场', { solo: record.soloGames, online: record.onlineGames })}
            </span>}
          </th>;
        })}
      </tr></thead>
      <tbody>{PLAYER_STATS.map(([key, label]) => {
        const stat = `${id}-${key}`;
        return <tr key={key}>
          {columns.map(person => {
            if (!person) return <th key="stats" scope="row" id={stat}>{t(label)}</th>;
            const value = person.record?.[key] ?? null;
            return <td key={person.key} headers={`${id}-${person.key} ${stat}`} data-missing={value == null || undefined}>
              {formatPercent(value, language)}
            </td>;
          })}
        </tr>;
      })}</tbody>
    </table>;
}

function MatchIntro({ roomCode, intro, players, selfId, settings, autoStartAt }: {
  roomCode: string; intro: RoomIntro; players: Person[]; selfId: string; settings: string[]; autoStartAt: number | null;
}) {
  const { t } = useI18n(ONLINE_MESSAGES);
  const records = new Map(intro.players.map(player => [player.id, player]));
  const comparison = players.map(person => {
    const record = records.get(person.id);
    return { key: person.id, name: record?.username ?? playerName(person, t), isSelf: person.id === selfId, record };
  });

  return <section className="matchup stage-enter" data-multiplayer={players.length > 2 || undefined} aria-label={t('赛前对比')}>
    <ul className="room-settings" aria-label={t('房间设置')}>{settings.map(item => <li key={item}>{item}</li>)}</ul>
    <PlayerStatsTable players={comparison} />
    {autoStartAt !== null && intro.autoStartAt !== null && <div className="matchup-countdown">
      <span>{t('自动开局')}</span><Countdown deadline={autoStartAt} urgent={false} />
      <MatchVoice key={`${roomCode}:${intro.autoStartAt}`} matchKey={`${roomCode}:${intro.autoStartAt}`} deadline={autoStartAt} />
    </div>}
  </section>;
}

function Replay({ room, entries }: { room: Room; entries: Map<string, Entry> }) {
  const { t, language } = useI18n(ONLINE_MESSAGES);
  const [index, setIndex] = useState(0);
  const rounds = room.history;
  const round = rounds[index];
  if (!round) return null;
  const columns = room.mode === 'song' ? SONG_COLUMNS : room.mode === 'voice' ? VOICE_COLUMNS : CHARACTER_COLUMNS;
  const outcome = round.winnerId ? (round.winnerId === room.selfId ? '胜' : '负') : '平';
  const answer = entries.get(round.answerId);
  const opponents = room.players.filter(person => person.id !== room.selfId);
  const boards = [
    { id: room.selfId, label: t('我的猜测'), guesses: round.myGuesses },
    ...opponents.map((person, index) => ({
      id: person.id,
      label: opponents.length === 1 && !person.username ? t('对手猜测') : t('{player} 的猜测', { player: playerName(person, t) }),
      guesses: round.opponents?.find(item => item.id === person.id)?.guesses ?? (index === 0 ? round.opponentGuesses : undefined),
    })),
  ];
  return (
    <section className="replay" aria-labelledby="replay-title">
      <header className="replay-head">
        <h2 id="replay-title">{t('各局复盘')}</h2>
        <div className="replay-tabs" role="group" aria-label={t('选择局数')}>
          {rounds.map((item, itemIndex) => {
            const result = item.winnerId ? (item.winnerId === room.selfId ? 'win' : 'lose') : 'draw';
            return <button key={item.number} type="button" className="replay-tab" data-result={result}
              aria-pressed={itemIndex === index} onClick={() => setIndex(itemIndex)}
              aria-label={t('第 {number} 局，{result}', { number: item.number, result: t(result === 'win' ? '胜' : result === 'lose' ? '负' : '平') })}>
              {item.number}
            </button>;
          })}
        </div>
        <div className="replay-pager">
          <button type="button" className="btn btn-ghost btn-sm btn-icon" aria-label={t('上一局记录')} disabled={index === 0}
            onClick={() => setIndex(current => Math.max(0, current - 1))}><ChevronLeft size={18} aria-hidden="true" /></button>
          <button type="button" className="btn btn-ghost btn-sm btn-icon" aria-label={t('下一局记录')} disabled={index === rounds.length - 1}
            onClick={() => setIndex(current => Math.min(rounds.length - 1, current + 1))}><ChevronRight size={18} aria-hidden="true" /></button>
        </div>
      </header>
      <div className="replay-round">
        {entryMedia(answer, room.mode)}
        <div><span className="muted">{t('第 {number} 局 / {total} · 答案', { number: round.number, total: rounds.length })}</span><strong>{titleFor(answer, language)}</strong></div>
        <span className={`badge ${outcome === '胜' ? 'badge-win' : outcome === '负' ? 'badge-lose' : 'badge-draw'}`}>{t(outcome)}</span>
      </div>
      {boards.some(board => board.guesses) && (
        <div className="replay-boards">
          {boards.map(({ id, label, guesses }) => (
            <section key={id} aria-label={label}>
              <h3>{label}<span className="muted">{t('{count} 次', { count: guesses?.length ?? 0 })}</span></h3>
              {guesses?.length ? (
                <GuessBoard columns={columns} guesses={guessRows(guesses, entries, room.mode, language, t, round.answerId)} animateLatest={false} label={label} />
              ) : <p className="muted replay-empty">{t('无猜测记录')}</p>}
            </section>
          ))}
        </div>
      )}
    </section>
  );
}

export default function Online({ characters, voices, songs, published, nav, accountId, onRoomActivityChange }: QuizCatalog & {
  nav?: ReactNode; accountId?: string; onRoomActivityChange?: (active: boolean) => void;
}) {
  const { t, language } = useI18n(MESSAGES);
  const countSongs = useMemo(() => {
    const counts = new Map<string, number>();
    return (poolId: string) => {
      const known = counts.get(poolId);
      if (known !== undefined) return known;
      const count = playableSongCount(songs.catalog, published, poolId);
      counts.set(poolId, count);
      return count;
    };
  }, [published, songs.catalog]);
  const songPools = useMemo(() => (
    SONG_POOLS.map(pool => ({ ...pool, count: countSongs(pool.id) }))
  ), [countSongs]);
  const hasSongTracks = songPools.some(pool => pool.count > 0);
  const storageKey = accountId ? `${GUEST_SESSION_KEY}.${accountId}` : GUEST_SESSION_KEY;
  const [session, setSession] = useState(() => {
    const stored = storedSession(storageKey, Boolean(accountId));
    if (stored.queue?.mode === 'song' && !countSongs(stored.queue.pool)) {
      return { ...stored, queue: null, queueStarted: null };
    }
    return stored;
  });
  const remembered = useRef(session);
  const [mode, setMode] = useState<Mode>(() => session.queue?.mode ?? 'character');
  const [bestOf, setBestOf] = useState(() => session.queue?.bestOf ?? 3);
  const [playerCount, setPlayerCount] = useState(() => validPlayerCount(session.queue?.playerCount));
  const [characterPool, setCharacterPool] = useState<string | null>(() => session.queue?.mode === 'character' ? session.queue.pool : 'all');
  const [voicePool, setVoicePool] = useState<string | null>(() => session.queue?.mode === 'voice' ? session.queue.pool : 'all');
  const [songPool, setSongPool] = useState<string | null>(() => session.queue?.mode === 'song' ? session.queue.pool : 'all');
  const [difficulty, setDifficulty] = useState<SongDifficulty>(() => session.queue?.mode === 'song'
    ? session.queue.difficulty ?? 'veteran' : 'normal');
  const [room, setRoom] = useState<Room | null>(null);
  const [queueProgress, setQueueProgress] = useState<QueueProgress | null>(null);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState('');
  const [codeInput, setCodeInput] = useState('');
  const [deadline, setDeadline] = useState<number | null>(null);
  const [nextRoundAt, setNextRoundAt] = useState<number | null>(null);
  const [autoStartAt, setAutoStartAt] = useState<number | null>(null);
  const [songClock, setSongClock] = useState<SongClock | null>(null);
  const [feverClock, setFeverClock] = useState<FeverWindow | null>(null);
  const [expired, setExpired] = useState(false);
  const [resultOpen, setResultOpen] = useState(false);
  const [audioState, setAudioState] = useState<AudioSpectrumState>('idle');
  const [audioUnlocked, setAudioUnlocked] = useState(false);
  const [audioUnlocking, setAudioUnlocking] = useState(false);
  const [audioFailed, setAudioFailed] = useState(false);
  const [audioRetry, setAudioRetry] = useState(0);
  const [keyboard, setKeyboard] = useState(false);
  const [bubbles, setBubbles] = useState<StampBubble[]>([]);
  const [stampCooling, setStampCooling] = useState(false);
  const [stampEndsAt, setStampEndsAt] = useState<number | null>(null);
  const seenStamps = useRef({ code: '', ids: new Map<number, number>() });
  const stampRequest = useRef<AbortController | null>(null);
  const stampTimer = useRef(0);
  const action = useRef(false);
  const inviteRead = useRef(false);
  const matchButton = useRef<HTMLButtonElement>(null);
  const cancelButton = useRef<HTMLButtonElement>(null);
  const polling = useRef<AbortController | null>(null);
  const revision = useRef(0);
  const audioRevision = useRef(0);
  const previousPhase = useRef('');
  const latestRoom = useRef<Room | null>(null);
  const clockSample = useRef<ClockSample>(null);
  const token = session.token;
  const { play: playResultVoice, stop: stopResultVoice, blocked: resultVoiceBlocked, retry: retryResultVoice } = useResultVoice();

  const headers = useMemo(() => guestHeaders(accountId ? null : token), [accountId, token]);
  const player = useMemo(() => new ClipPlayer((url: string, { signal }: { signal: AbortSignal }) =>
    fetch(url, { headers, cache: 'no-store', signal })), [headers]);
  const setAudioScope = useCallback((scope: string | null) => {
    if (player.setCacheScope(scope)) audioRevision.current += 1;
  }, [player]);

  const remember = useCallback((next: Session) => {
    remembered.current = next;
    persistSession(storageKey, next);
    setSession(next);
  }, [storageKey]);
  useEffect(() => { persistSession(storageKey, remembered.current); }, [storageKey]);

  const abortStamp = useCallback(() => {
    stampRequest.current?.abort();
    stampRequest.current = null;
    window.clearTimeout(stampTimer.current);
  }, []);
  useEffect(() => abortStamp, [abortStamp]);

  const resetRoom = useCallback(() => {
    abortStamp();
    seenStamps.current = { code: '', ids: new Map() };
    setBubbles([]);
    setStampCooling(false);
    setStampEndsAt(null);
    setAudioScope(null);
    stopResultVoice();
    latestRoom.current = null;
    clockSample.current = null;
    setRoom(null);
    setSongClock(null);
    setFeverClock(null);
    setAutoStartAt(null);
    setResultOpen(false);
    remember({ ...remembered.current, code: '', queue: null, queueStarted: null });
  }, [abortStamp, remember, setAudioScope, stopResultVoice]);

  const request = useCallback(async (name: string, data: object, signal?: AbortSignal) => {
    const sentAt = performance.now();
    const body = name === 'queue' || name === 'queue-offer' ? { ...data, includeProgress: true } : data;
    const response = await fetch(sitePath(`api/online/${name}`), {
      method: 'POST', cache: 'no-store', signal,
      headers: { ...headers, 'Content-Type': 'application/json' }, body: JSON.stringify(body),
    });
    const result: Reply = await response.json().catch(() => ({}));
    if (!response.ok) throw new OnlineError(result.error, response.status);
    const receivedAt = performance.now();
    return { ...result, receivedAt, latency: receivedAt - sentAt };
  }, [headers]);

  const acceptStamps = useCallback((code: string, selfId: string, stamps: StampEvent[], serverNow: number) => {
    const sameRoom = seenStamps.current.code === code;
    const ids = sameRoom ? seenStamps.current.ids : new Map<number, number>();
    seenStamps.current = { code, ids };
    const newerThan = serverNow - RECENT_STAMP_MS;
    for (const [id, at] of ids) {
      if (at < newerThan) ids.delete(id);
    }
    const shownAt = Date.now();
    const fresh: StampBubble[] = [];
    for (const stamp of stamps) {
      if (stamp.at < newerThan || ids.has(stamp.id)) continue;
      ids.set(stamp.id, stamp.at);
      fresh.push({ ...stamp, side: stamp.from === selfId ? 'self' : 'other', shownAt });
    }
    if (!sameRoom || fresh.length) setBubbles(current => [...(sameRoom ? current : []), ...fresh].slice(-6));
  }, []);

  const acceptRoom = useCallback((next: Room, receivedAt: number, latency: number) => {
    const clockAnchor = Number.isFinite(next.serverNow) ? next.serverNow : Date.now();
    const previous = latestRoom.current;
    const fever = next.round?.fever;
    setAudioScope(next.mode === 'song' && next.round && (next.status === 'playing' || fever)
      ? `${next.selfId}:${next.code}:${next.round.number}${fever ? ':fever' : ''}` : null);
    latestRoom.current = next;
    const samePlayer = previous?.code === next.code && previous.selfId === next.selfId;
    const sameRound = samePlayer && previous.round?.number === next.round?.number;
    const previousFever = previous?.round?.fever;
    if (!sameRound) stopResultVoice();
    const feverClosed = samePlayer && previousFever && (!sameRound || !fever);
    const settled = feverClosed ? previous.round
      : !fever && sameRound && previous.status === 'playing' && next.status !== 'playing' ? next.round : null;
    if (next.mode !== 'voice' && settled?.reason === 'correct' && settled.winnerId
      && next.players.some(player => player.id === next.selfId && !player.forfeited)) {
      const won = settled.winnerId === next.selfId;
      const band = won && next.mode === 'song'
        ? songs.catalog.find(entry => entry.id === settled.answerId)?.band ?? null : undefined;
      playResultVoice(won ? 'success' : 'failure', { band, delayMs: feverClosed ? 150 : 0 });
    }
    setRoom(next);
    setQueueProgress(null);
    if (previous?.code !== next.code) {
      abortStamp();
      setStampCooling(false);
    }
    acceptStamps(next.code, next.selfId, next.stamps ?? [], clockAnchor);
    const roundChanged = previous?.code !== next.code || previous?.round?.number !== next.round?.number || previous?.status !== next.status;
    if (next.round && roundChanged) {
      setDeadline(next.round.deadlineAt === null ? null : receivedAt + next.round.deadlineAt - clockAnchor);
      setNextRoundAt(next.round.nextRoundAt ? receivedAt + next.round.nextRoundAt - clockAnchor : null);
      setExpired(false);
    }
    if (clockSample.current?.code !== next.code || latency < clockSample.current.latency) {
      clockSample.current = { code: next.code, offset: receivedAt - latency / 2 - clockAnchor, latency };
    }
    if (!sameRound || fever?.startAt !== previousFever?.startAt || fever?.endAt !== previousFever?.endAt) {
      const { offset } = clockSample.current;
      setFeverClock(fever ? { ...fever, startAt: fever.startAt + offset, endAt: fever.endAt + offset } : null);
    }
    if (previous?.code !== next.code || previous?.stampUntil !== next.stampUntil) {
      setStampEndsAt(next.stampUntil == null ? null : next.stampUntil + clockSample.current.offset);
    }
    const autoStart = next.intro?.autoStartAt;
    if (previous?.code !== next.code || previous?.intro?.autoStartAt !== autoStart) {
      setAutoStartAt(autoStart == null ? null : autoStart + clockSample.current.offset);
    }
    const timing = next.round?.songTiming;
    const priorTiming = previous?.round?.songTiming;
    if (roundChanged || priorTiming?.stage !== timing?.stage || priorTiming?.playAt !== timing?.playAt) {
      if (next.status === 'playing' && timing?.playAt != null && timing.answerAt != null && timing.deadlineAt != null) {
        const { offset } = clockSample.current;
        setSongClock({ playAt: timing.playAt + offset, answerAt: timing.answerAt + offset, deadlineAt: timing.deadlineAt + offset });
      } else {
        setSongClock(null);
      }
    }
    const saved = remembered.current;
    if (saved.code !== next.code || saved.queue) {
      remember({ ...saved, code: next.code, queue: null, queueStarted: null });
    }
  }, [abortStamp, acceptStamps, playResultVoice, remember, setAudioScope, songs.catalog, stopResultVoice]);

  const operate = useCallback(async (name: string, payload: object) => {
    if (action.current) return false;
    action.current = true;
    revision.current += 1;
    polling.current?.abort();
    setBusy(true);
    setNotice('');
    try {
      const previousRound = latestRoom.current?.round;
      const result = await request(name, payload);
      if (result.queued) setQueueProgress(result.progress ?? null);
      if (result.room) {
        acceptRoom(result.room, result.receivedAt, result.latency);
        if ((name === 'guess' || name === 'skip') && previousRound
          && result.room.round?.number === previousRound.number
          && result.room.round.myGuesses.length === previousRound.myGuesses.length) return false;
      } else if (name === 'queue-offer' && result.queued && result.settings) {
        const settings = result.settings;
        setMode(settings.mode);
        setBestOf(settings.bestOf);
        setPlayerCount(validPlayerCount(settings.playerCount));
        if (settings.mode === 'song') {
          setDifficulty(settings.difficulty ?? 'veteran');
          setSongPool(settings.pool);
        } else {
          const setPool = settings.mode === 'voice' ? setVoicePool : setCharacterPool;
          setPool(settings.pool);
        }
        remember({ ...remembered.current, code: '', queue: settings, queueStarted: Date.now() });
      } else if (name === 'leave') {
        resetRoom();
        const url = new URL(location.href);
        if (url.searchParams.has('room')) {
          url.searchParams.delete('room');
          history.replaceState(history.state, '', url);
        }
        setCodeInput('');
      } else if (name === 'cancel') {
        setQueueProgress(null);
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
    const url = new URL(location.href);
    const code = url.searchParams.get('room')?.trim().toUpperCase() ?? '';
    const stored = remembered.current;
    if (ROOM_CODE.test(code)) {
      if (code !== stored.code || stored.queue) {
        setCodeInput(code);
        void operate('join', { code });
      }
      return;
    }
    const matchKey = url.searchParams.get('match');
    if (matchKey) {
      url.searchParams.delete('match');
      history.replaceState(history.state, '', url);
      void operate('queue-offer', { matchKey });
    }
  }, [operate]);

  const phase = room?.status;
  const hasFever = Boolean(room?.round?.fever);
  const inRoom = phase === 'waiting' || phase === 'playing' || phase === 'between' || hasFever;
  useEffect(() => {
    onRoomActivityChange?.(inRoom);
    return () => onRoomActivityChange?.(false);
  }, [inRoom, onRoomActivityChange]);
  useEffect(() => {
    if (stampEndsAt === null) return;
    const timer = window.setTimeout(() => setStampEndsAt(null), Math.max(0, stampEndsAt - performance.now()));
    return () => window.clearTimeout(timer);
  }, [stampEndsAt]);

  useEffect(() => {
    if (busy || action.current || (phase === 'finished' && !hasFever && stampEndsAt === null) || (!session.code && !session.queue)) return;
    let timer = 0;
    let closed = false;
    const fastDeadline = feverClock?.endAt ?? autoStartAt;
    const pollDelay = () => fastDeadline === null ? (phase === 'playing' ? 680 : 1150)
      : Math.min(680, Math.max(180, fastDeadline - performance.now()));
    const step = async () => {
      const currentRevision = revision.current;
      const controller = new AbortController();
      polling.current = controller;
      try {
        const response = session.code
          ? await request('room', { code: session.code }, controller.signal)
          : await request('queue', session.queue!, controller.signal);
        if (closed || currentRevision !== revision.current) return;
        if (response.room) acceptRoom(response.room, response.receivedAt, response.latency);
        if (response.queued) setQueueProgress(response.progress ?? null);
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
          timer = window.setTimeout(step, pollDelay());
        }
      }
    };
    timer = window.setTimeout(step, !phase && session.code ? 0 : pollDelay());
    return () => {
      closed = true;
      window.clearTimeout(timer);
      polling.current?.abort();
    };
  }, [acceptRoom, autoStartAt, busy, hasFever, feverClock?.endAt, phase, request, resetRoom, session.code, session.queue, stampEndsAt]);

  const stopAudio = useCallback(() => {
    audioRevision.current += 1;
    player.stop();
    setAudioState('idle');
  }, [player]);
  useEffect(() => () => {
    audioRevision.current += 1;
    player.dispose();
  }, [player]);
  const activeRound = room?.round;
  const roomCode = room?.code;
  const roundNumber = activeRound?.number;
  const clipLength = activeRound?.clipLength;
  const songTiming = activeRound?.songTiming;
  const timedStage = songTiming?.stage;
  const songPhase = useSongPhase(songClock);
  const activeTracks = activeRound?.tracks ?? (activeRound?.track ? [activeRound.track] : []);
  const trackStage = activeTracks.join(',');
  useLayoutEffect(() => { stopAudio(); setAudioFailed(false); }, [
    roomCode, phase, roundNumber, clipLength, trackStage, timedStage, expired, stopAudio,
  ]);

  const beginAudio = useCallback(async (
    code: string, round: number, seconds: number, tracks: string, timing?: { stage: number; playAt: number },
  ) => {
    const current = latestRoom.current;
    if (current?.code !== code || current.status !== 'playing' || current.round?.number !== round
      || current.round.songTiming?.stage !== timing?.stage) return;
    const next = ++audioRevision.current;
    const inputs = tracks.split(',').map(track => {
      const query = new URLSearchParams({ code, round: String(round), track });
      if (timing) query.set('stage', String(timing.stage));
      return { url: sitePath(`api/online/audio?${query}`), cacheKey: track };
    });
    setAudioState('loading');
    setAudioFailed(false);
    setNotice(message => message === '片段加载失败，请重试。' ? '' : message);
    try {
      await player.play(inputs, seconds, () => {
        if (next !== audioRevision.current) return;
        stopResultVoice();
        setAudioUnlocked(true);
        setAudioState('playing');
      }, () => {
        if (next !== audioRevision.current) return;
        setAudioState('complete');
      }, timing && { delay: () => (timing.playAt - performance.now()) / 1000 });
    } catch {
      if (next !== audioRevision.current) return;
      stopAudio();
      if (timing) setAudioFailed(true);
      else setNotice('片段加载失败，请重试。');
    }
  }, [player, stopAudio, stopResultVoice]);

  useEffect(() => {
    if (phase !== 'playing' || !songClock || !audioUnlocked || !roomCode || !roundNumber || !timedStage || !clipLength ||
      !trackStage || performance.now() >= songClock.answerAt) return;
    void beginAudio(roomCode, roundNumber, clipLength, trackStage, { stage: timedStage, playAt: songClock.playAt });
    return stopAudio;
  }, [audioRetry, audioUnlocked, beginAudio, clipLength, phase, roomCode, roundNumber, songClock, stopAudio, timedStage, trackStage]);

  useEffect(() => {
    const current = room ? `${room.code}:${phase}:${activeRound?.number ?? 0}:${hasFever ? 'fever' : ''}` : '';
    const old = previousPhase.current;
    previousPhase.current = current;
    if (phase === 'finished' && !hasFever && current !== old && old.startsWith(`${room?.code}:`)) setResultOpen(true);
    else if (phase !== 'finished' || hasFever) setResultOpen(false);
  }, [room?.code, phase, activeRound?.number, hasFever]);

  const expire = useCallback(() => setExpired(true), []);
  const opponents = room?.players.filter(person => person.id !== room.selfId) ?? [];
  const self = room?.players.find(person => person.id === room.selfId);
  const participants = self ? [self, ...opponents] : opponents;
  const capacity = validPlayerCount(room?.playerCount);
  const full = participants.length >= capacity;
  const opponentCounts = new Map(activeRound?.opponents?.map(person => [person.id, person.guessCount]));
  const inSeries = phase === 'playing' || phase === 'between';
  const entries = useMemo(() => (
    room?.mode === 'song' ? songPoolEntries(songs.catalog, room.pool ?? 'all')
      : characterPoolEntries(room?.mode === 'voice' ? voices : characters, room?.pool ?? 'all')
  ), [characters, voices, room?.mode, room?.pool, songs.catalog]);
  const entriesById = useMemo(() => new Map(entries.map(entry => [entry.id, entry])), [entries]);
  const columns = room?.mode === 'song' ? SONG_COLUMNS : room?.mode === 'voice' ? VOICE_COLUMNS : CHARACTER_COLUMNS;
  const answer = activeRound?.answerId ? entriesById.get(activeRound.answerId) : undefined;
  const waiting = phase === 'waiting';
  const intro = waiting ? room?.intro : undefined;
  const playing = phase === 'playing';
  const queued = Boolean(session.queue);
  const queueCapacity = queueProgress?.playerCount ?? validPlayerCount(session.queue?.playerCount);
  const queuePlayers = queueProgress?.players;
  const connecting = Boolean(session.code && !room);
  const setup = !room && !queued && !connecting;
  const actorPool = mode === 'voice' ? voicePool : characterPool;
  const setActorPool = mode === 'voice' ? setVoicePool : setCharacterPool;
  const countActors = (pool: string) => characterPoolEntries(mode === 'voice' ? voices : characters, pool).length;
  const songCount = songPool ? countSongs(songPool) : 0;
  const pool = mode === 'song' ? (songCount > 0 ? songPool : null)
    : (actorPool && countActors(actorPool) > 0 ? actorPool : null);
  const settings: Settings | null = pool ? { mode, bestOf, playerCount, pool, difficulty: mode === 'song' ? difficulty : undefined } : null;
  const alreadyReady = Boolean(room && activeRound?.readyPlayerIds.includes(room.selfId));
  const feverPlayers = hasFever ? participants.filter(person => !person.forfeited) : [];
  const outcome = room && activeRound ? (
    (phase === 'finished' ? room.winnerId : activeRound.winnerId) === room.selfId ? '你赢了' :
      (phase === 'finished' ? room.winnerId : activeRound.winnerId) === null ? '平局' : '对手获胜'
  ) : '';
  const winnerId = phase === 'finished' ? room?.winnerId : activeRound?.winnerId;
  const winner = participants.find(person => person.id === winnerId);
  const outcomeLabel = outcome === '对手获胜' && winner && (capacity > 2 || (phase === 'finished' && winner.username))
    ? t('{player} 获胜', { player: playerName(winner, t) }) : t(outcome);
  const guesses = activeRound?.myGuesses ?? [];
  const fx = useGuessEffects();
  const lastGuess = useRef({ key: '', count: -1 });
  const guessKey = room && activeRound ? room.code + ':' + activeRound.number : '';
  useEffect(() => {
    const previous = lastGuess.current;
    lastGuess.current = { key: guessKey, count: guesses.length };
    // 只在同一局里自己的猜测变多时触发，刷新或换局不会补播。
    if (!guessKey || previous.key !== guessKey || guesses.length <= previous.count) return;
    const guess = guesses.at(-1);
    if (!guess?.entryId) return;
    if (guess.entryId === activeRound?.answerId || ('correct' in guess.feedback && guess.feedback.correct === true)) fx.celebrate();
    else fx.miss();
  }, [activeRound?.answerId, guessKey, guesses, fx.celebrate, fx.miss]);
  const remaining = Math.max(0, (activeRound?.guessLimit ?? 0) - guesses.length);
  const canAttempt = playing && !self?.forfeited
    && (songTiming ? (songPhase === 'listening' || songPhase === 'answering') && !songTiming.answered : !expired && remaining > 0);
  const editGuess = songTiming ? playing && !self?.forfeited && !songTiming.answered && songPhase !== 'elapsed' : canAttempt;
  const selfAudioReady = !!room && !!songTiming?.readyPlayerIds.includes(room.selfId);
  const needsAudio = !audioUnlocked || !selfAudioReady;
  const canRetryAudio = audioFailed && (songPhase === 'preparing' || songPhase === 'listening');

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
    setQueueProgress(null);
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
    if (audioState === 'loading' || audioState === 'playing') { stopAudio(); return; }
    if (!roomCode || !roundNumber || !clipLength || !playing || expired || !trackStage) return;
    await beginAudio(roomCode, roundNumber, clipLength, trackStage);
  }

  async function activateSongAudio() {
    if (!roomCode || !roundNumber || !songTiming || audioUnlocking || busy) return;
    setAudioUnlocking(true);
    setNotice('');
    try {
      await player.unlock();
      setAudioUnlocked(true);
      if (!selfAudioReady) await operate('audio-ready', { code: roomCode, roundNumber });
      else if (canRetryAudio) setAudioRetry(value => value + 1);
    } catch {
      setNotice('无法开启音频，请重试。');
    } finally {
      setAudioUnlocking(false);
    }
  }

  const leave = () => room && void operate('leave', { code: room.code });
  const submitRoundChoice = (entry: Entry | null) => {
    if (!room || !activeRound || !canAttempt) return false;
    if (songTiming) {
      const now = performance.now();
      if (!songClock || now < songClock.playAt || now >= songClock.deadlineAt) return false;
      void player.unlock().then(() => setAudioUnlocked(true), () => {});
    }
    const choice = { code: room.code, roundNumber: activeRound.number, songStage: timedStage };
    return entry ? operate('guess', { ...choice, guessId: entry.id }) : operate('skip', choice);
  };
  const characterMap = useMemo(() => new Map(characters.map(entry => [entry.id, entry])), [characters]);
  const dropBubble = useCallback((id: number) => setBubbles(list => list.filter(bubble => bubble.id !== id)), []);
  const canStamp = Boolean(room && self && !self.forfeited
    && participants.filter(person => !person.forfeited).length >= 2
    && (phase !== 'finished' || stampEndsAt !== null));

  async function sendStamp(stampId: string) {
    const current = latestRoom.current;
    if (!current || !canStamp || stampCooling || stampRequest.current) return;
    const requestController = new AbortController();
    stampRequest.current = requestController;
    setStampCooling(true);
    try {
      const { stamp } = await request('stamp', { code: current.code, stampId }, requestController.signal);
      if (!requestController.signal.aborted && stamp && latestRoom.current?.code === current.code) {
        acceptStamps(current.code, current.selfId, [stamp], stamp.at);
      }
    } catch (error) {
      if (!requestController.signal.aborted) {
        setNotice(error instanceof OnlineError ? error.message : '连接失败，请再试一次。');
      }
    } finally {
      if (stampRequest.current === requestController) {
        stampRequest.current = null;
        stampTimer.current = window.setTimeout(() => setStampCooling(false), STAMP_COOLDOWN_MS);
      }
    }
  }
  const leaveLabel = inSeries ? '认输离开' : '离开房间';
  const selectedGuesses = useMemo(() => new Set(guesses.map(guess => guess.entryId).filter(id => id !== null)), [guesses]);
  const songCountdown = songPhase === 'answering' ? songClock?.deadlineAt : songPhase === 'listening' ? songClock?.answerAt : songClock?.playAt;
  const scoreStatus = playing && activeRound ? <>
    {songTiming ? <span className="guess-count">{t('第 {number} 段', { number: songTiming.stage })}</span> : <>
      <span className="guess-pips" aria-hidden="true">
        {Array.from({ length: activeRound.guessLimit }, (_, index) => <i key={index} data-state={index < guesses.length ? 'miss' : 'open'} />)}
      </span>
      <span className="guess-count">{t('剩余 {count} 次', { count: remaining })}</span>
    </>}
    {capacity === 2 && <span className="status-opponent"><UsersRound size={14} aria-hidden="true" />{t(
      songTiming ? '对手已作答 {count} 次' : '对手已猜 {count} 次', { count: activeRound.opponentGuessCount },
    )}</span>}
    {songTiming ? <Countdown key={songPhase} deadline={songPhase === 'elapsed' ? null : songCountdown ?? null} urgent={songPhase === 'answering'} />
      : <Countdown deadline={deadline} onExpire={expire} />}
  </> : undefined;
  const guessDock = playing && room && activeRound ? (
    <GuessInputBar key={`${room.code}:${activeRound.number}`} entries={entries} usedIds={selectedGuesses}
      searchMode={room.mode} disabled={!editGuess} submitDisabled={busy || !canAttempt} lazySubmit={room.mode === 'song'}
      placeholder={room.mode === 'song' ? '输入曲名' : room.mode === 'voice' ? '输入声优名' : '输入角色名或别名'}
      onFocusChange={setKeyboard}
      renderOption={entry => <>
        {entryMedia(entry, room.mode, 'sm')}
        <span className="option-name">{titleFor(entry, language)}</span>
        <span className="option-meta">{room.mode !== 'character' ? localBandName(entry.band, language) : language !== 'ja' && entry.jp}</span>
      </>}
      onSkip={room.mode === 'song' ? () => submitRoundChoice(null) : undefined}
      onPick={submitRoundChoice} />
  ) : undefined;
  const setupDock = setup && (
    <div className="dock-actions">
      <span className="dock-hint" data-warn={!settings}>
        {settings ? `${t(GAME_MODE_LABELS[mode])} · BO${bestOf} · ${t('{count} 人', { count: playerCount })}` : t('至少选择一支乐队')}
      </span>
      <button ref={matchButton} type="button" className="btn btn-lg btn-secondary" disabled={busy || !settings}
        onClick={() => void findMatch()}><Shuffle size={18} aria-hidden="true" />{t('随机匹配')}</button>
      <button type="button" className="btn btn-lg btn-primary" disabled={busy || !settings}
        onClick={() => { if (settings) void operate('create', settings); }}><Plus size={18} aria-hidden="true" />{t('创建房间')}</button>
    </div>
  );

  const isHost = Boolean(room && room.hostId === room.selfId);
  const settingsSummary = (item: Settings) => [
    t(GAME_MODE_LABELS[item.mode]), `BO${item.bestOf}`, t('{count} 人', { count: validPlayerCount(item.playerCount) }),
    localPoolName(item.pool ?? 'all', item.mode, language),
    ...(item.mode === 'song' ? [t(SONG_DIFFICULTY_LABELS[item.difficulty ?? 'veteran'])] : []),
  ];
  const roomSummary = room ? settingsSummary(room) : [];
  const settingsLine = room?.mode === 'song' && room.track
    ? [...roomSummary, t(room.track === 'random' ? '随机音轨' : TRACKS[room.track])] : roomSummary;
  const winsNeeded = room ? Math.ceil(room.bestOf / 2) : 0;
  const waitingDock = room && waiting && intro?.autoStartAt == null && (
    <div className="dock-actions">
      {!full && <span className="dock-hint">{t('等待玩家加入…')}</span>}
      {isHost ? (
        <button className="btn btn-lg btn-primary" type="button" disabled={busy || !full} onClick={() => void operate('start', { code: room.code })}>
          <Play size={18} fill="currentColor" aria-hidden="true" />{t('开始对局')}
        </button>
      ) : <span className="btn btn-lg btn-secondary is-static" role="status"><Hourglass size={18} aria-hidden="true" />{t('等待房主开始')}</span>}
    </div>
  );
  const betweenDock = room && activeRound && phase === 'between' && !hasFever && (
    <div className="dock-actions">
      <span className="dock-hint">{nextRoundAt ? <>{t('下一局')} <Countdown deadline={nextRoundAt} /></> : t('准备下一局')}</span>
      <button className="btn btn-lg btn-primary" type="button" disabled={busy || alreadyReady}
        onClick={() => void operate('ready', { code: room.code, roundNumber: activeRound.number })}>
        {alreadyReady ? <><Check size={18} aria-hidden="true" />{t('已准备')}</> : t('准备下一局')}
      </button>
    </div>
  );
  const feverDock = room && activeRound?.fever && feverClock && (
    <FeverSkipDock onSkip={() => void operate('ready', { code: room.code, roundNumber: activeRound.number })}
      confirmed={alreadyReady} disabled={busy || self?.forfeited || expired} />
  );
  const resultScrollKey = room && activeRound && (phase === 'between' || phase === 'finished')
    ? `${room.code}:${activeRound.number}:${phase}` : undefined;

  return (
    <Page title={t('联机对战')} className={'online-page' + (playing ? ' game-page' : '') + fx.className} keyboard={keyboard && playing} animate={false}
      scrollTopKey={resultScrollKey}
      icon={<Swords size={18} aria-hidden="true" />}
      nav={nav} statusBar={scoreStatus} dock={feverDock || guessDock || setupDock || waitingDock || betweenDock || undefined}
      actions={room && <>
        {canStamp && <StampPicker characters={characterMap} onSend={stampId => void sendStamp(stampId)} cooling={stampCooling} />}
        <button className="btn btn-ghost btn-sm btn-caution" type="button" aria-label={t(leaveLabel)} data-tip={t(leaveLabel)} onClick={leave} disabled={busy}>
          <DoorOpen size={16} aria-hidden="true" /><span className="btn-text">{t(leaveLabel)}</span>
        </button>
      </>}>
      {fx.layer}
      {room && <StampFeed bubbles={bubbles} characters={characterMap} onDone={dropBubble}
        players={participants.map(person => ({ id: person.id, name: playerName(person, t) }))} />}
      {notice && <p className="notice" role="status">{t(notice)}</p>}
      {connecting && <p className="page-loading" role="status"><span><span className="spinner" aria-hidden="true" /> {t('正在重连…')}</span></p>}
      {setup && (
        <div className="game-lobby stage-enter">
          <header className="picker-intro">
            <h2>{t('开一局')}</h2>
          </header>
          <form className="online-join" onSubmit={join}>
            <label htmlFor="online-code">{t('有房间码？')}</label>
            <div className="online-join-row">
              <input id="online-code" className="input online-code-input" type="text" placeholder={t('6 位房间码')} maxLength={6} autoComplete="off"
                autoCapitalize="characters" spellCheck={false} value={codeInput} enterKeyHint="go"
                onChange={event => setCodeInput(event.target.value.toUpperCase())} disabled={busy} />
              <button className="btn btn-secondary" type="submit" disabled={busy}><LogIn size={16} aria-hidden="true" />{t('加入')}</button>
            </div>
          </form>
          <div className="lobby-rules">
            <div className="online-mode-options">
              <GameModePicker value={mode} onChange={setMode} hasSongTracks={hasSongTracks} hasVoiceActors={voices.length > 0} disabled={busy} />
              {mode === 'song' && <SongDifficultyPicker value={difficulty} onChange={setDifficulty} disabled={busy} />}
            </div>
            <div className="online-room-options">
              <fieldset className="picker-section" disabled={busy}>
                <legend>{t('赛制')}</legend>
                <div className="segmented bo-switch">
                  {BO_OPTIONS.map(option => (
                    <label key={option}>
                      <input type="radio" name="online-bo" value={option} checked={bestOf === option} onChange={() => setBestOf(option)} />
                      BO{option}
                    </label>
                  ))}
                </div>
              </fieldset>
              <fieldset className="picker-section" disabled={busy}>
                <legend>{t('人数')}</legend>
                <div className="segmented bo-switch">
                  {PLAYER_COUNTS.map(option => <label key={option}>
                    <input type="radio" name="online-player-count" value={option} checked={playerCount === option}
                      onChange={() => setPlayerCount(option)} />
                    {t('{count} 人', { count: option })}
                  </label>)}
                </div>
              </fieldset>
            </div>
          </div>
          <fieldset className="picker-section" disabled={busy}>
            <legend>{t(mode === 'song' ? '曲池' : mode === 'voice' ? '声优池' : '角色池')}</legend>
            {mode === 'song'
              ? <SongPoolPicker pools={songPools} value={songPool} count={songCount} onChange={setSongPool} disabled={busy} />
              : <CharacterPoolPicker pool={actorPool} onChange={setActorPool} countEntries={countActors}
                  mode={mode} entries={mode === 'voice' ? voices : characters} disabled={busy} />}
          </fieldset>
        </div>
      )}
      {!room && session.queue && (
        <section className="queue-card stage-enter" aria-labelledby="queue-title">
          <div className="queue-pulse" aria-hidden="true"><Swords size={30} /></div>
          <h2 id="queue-title" role="status">{t(queueCapacity === 2 ? '正在匹配对手…' : '正在匹配玩家…')}</h2>
          <p className="queue-settings">
            {settingsSummary(session.queue).join(' · ')}
          </p>
          <p className="room-capacity" role="status">{t('{joined}/{capacity} 人已加入', {
            joined: queueProgress?.waiting ?? 1, capacity: queueCapacity,
          })}</p>
          <p className="queue-elapsed">{t('已等待')} <QueueElapsed startedAt={session.queueStarted ?? Date.now()} /></p>
          {queuePlayers && queuePlayers.length > 0 && <PlayerStatsTable waiting players={queuePlayers.map(player => ({
            key: String(player.seat), name: player.username ?? t('游客 {number}', { number: player.seat }),
            isSelf: player.isSelf, record: player,
          }))} />}
          <div className="queue-actions">
            {queueCapacity > 2 && queueProgress?.isHost && <button type="button" className="btn btn-primary"
              disabled={busy || !queueProgress.canStart} onClick={() => void operate('start-queue', {})}>
              <Play size={16} fill="currentColor" aria-hidden="true" />{t('提前开局')}
            </button>}
            <button ref={cancelButton} type="button" className="btn btn-secondary" disabled={busy}
              onClick={() => void cancelMatch()}>{t('取消匹配')}</button>
          </div>
        </section>
      )}
      {room && intro && self && full && <MatchIntro roomCode={room.code} intro={intro} players={participants}
        selfId={self.id} settings={settingsLine} autoStartAt={autoStartAt} />}
      {room && waiting && !intro && (
        <section className="room-card stage-enter" aria-labelledby="room-title">
          <div className="room-code-block">
            <h2 id="room-title" className="room-label">{t('房间码')}</h2>
            <p className="room-code" aria-label={t('房间码 {code}', { code: room.code.split('').join(' ') })}>{room.code}</p>
            <div className="room-share">
              <button className="btn btn-secondary btn-sm" type="button" onClick={() => void copy(room.code, '已复制房间码。')}>
                <Copy size={15} aria-hidden="true" />{t('复制房间码')}
              </button>
              <button className="btn btn-secondary btn-sm" type="button" onClick={() => {
                const url = new URL(location.href);
                url.searchParams.set('room', room.code);
                url.hash = 'online';
                void copy(url.href, '已复制邀请链接。');
              }}><Link2 size={15} aria-hidden="true" />{t('复制邀请链接')}</button>
              {accountId && !full && <InviteFriendButton key={room.code} roomCode={room.code} />}
            </div>
          </div>
          <ul className="room-settings" aria-label={t('房间设置')}>{settingsLine.map(item => <li key={item}>{item}</li>)}</ul>
          <div className="seats" data-multiplayer={capacity > 2 || undefined} role="group" aria-label={t('房间成员')}>
            {Array.from({ length: capacity }, (_, index) => {
              const person = participants[index];
              const mine = person?.id === room.selfId;
              const name = person ? (mine ? t('你') : playerName(person, t)) : t('空位');
              return <Fragment key={person?.id ?? 'empty-' + index}>
                {capacity === 2 && index === 1 && <span className="seats-vs" aria-hidden="true">VS</span>}
                <div className="seat" data-filled={Boolean(person)}>
                  <span className="seat-avatar" aria-hidden="true">{person
                    ? mine ? t('你') : <UsersRound size={16} /> : <span className="spinner" />}</span>
                  <div><strong>{name}</strong><span className="muted">{t(person
                    ? person.id === room.hostId ? '房主' : '已加入' : '未加入')}</span></div>
                </div>
              </Fragment>;
            })}
          </div>
          <p className="room-capacity" role="status">{t('{joined}/{capacity} 人已加入', { joined: participants.length, capacity })}</p>
        </section>
      )}
      {room && activeRound && !waiting && (
        <section className="match stage-enter" aria-label={t('联机对局')}>
          <div className="scoreboard" data-multiplayer={capacity > 2 || undefined} data-player-count={capacity}
            role="group" aria-label={t('比分')}>
            {participants.map(person => {
              const mine = person.id === room.selfId;
              const ready = activeRound.readyPlayerIds.includes(person.id);
              return (
                <div key={person.id} className="score-side" data-side={mine ? 'self' : 'other'}>
                  <span className="score-name"><span>{mine ? t('你') : playerName(person, t)}</span>
                    {person.forfeited ? <span className="score-ready" data-forfeited="true">{t('已退出')}</span>
                      : phase === 'between' && !hasFever && <span className="score-ready" data-ready={ready}>{t(ready ? '已准备' : '未准备')}</span>}
                  </span>
                  <strong className="score-value">{person.score}</strong>
                  <span className="score-pips" aria-hidden="true">
                    {Array.from({ length: winsNeeded }, (_, index) => <i key={index} data-on={index < person.score || undefined} />)}
                  </span>
                  {capacity > 2 && playing && !mine && !person.forfeited && <span className="score-guess-count">
                    {t(songTiming ? '已作答 {count} 次' : '已猜 {count} 次', { count: opponentCounts.get(person.id) ?? 0 })}
                  </span>}
                </div>
              );
            })}
            <div className="score-round">
              <strong>{t('第 {number} 局', { number: activeRound.number })}</strong>
              <span className="muted">{roomSummary.join(' · ')}</span>
            </div>
          </div>
          {room.mode === 'song' && playing && (
            <section className="song-stage" aria-label={t('听歌题目')} data-song-phase={songTiming ? songPhase : undefined}>
              {songTiming && <div className="song-sync-status">
                <span role="status">{t(songPrompt(songPhase, selfAudioReady, songTiming.answered, capacity > 2))}</span>
                {(needsAudio || canRetryAudio) && <button type="button" className="btn btn-primary" disabled={audioUnlocking || busy}
                  onClick={() => void activateSongAudio()}>
                  {t(canRetryAudio ? '重试播放' : selfAudioReady ? '恢复音频' : '开启音频')}
                </button>}
              </div>}
              {(!songTiming || activeTracks.length > 0) && <div className="song-player">
                {!songTiming && <button type="button" className="song-play" onClick={() => void playAudio()} disabled={busy || expired}
                  aria-label={t(audioState === 'loading' ? '取消加载' : audioState === 'playing' ? '停止片段' : '播放片段')}>
                  {audioState === 'loading' ? <span className="spinner" aria-hidden="true" />
                    : audioState === 'playing' ? <Square size={22} fill="currentColor" aria-hidden="true" /> : <Play size={24} fill="currentColor" aria-hidden="true" />}
                </button>}
                <div className="song-signal">
                  <AudioSpectrum player={player} state={audioState} />
                  <TrackLadder activeTracks={activeTracks} />
                </div>
              </div>}
            </section>
          )}
          {!playing && (
            <section className={phase === 'between' ? 'round-result stage-enter' : 'round-result'}
              data-tone={outcome === '你赢了' ? 'win' : outcome === '平局' ? 'draw' : 'lose'}
              key={`${room.code}:${phase}:${activeRound.number}`} aria-label={t('本局结果')}>
              {entryMedia(answer, room.mode, 'lg')}
              <div>
                <span role="status" className="round-result-label">{phase === 'finished' ? t('对局结束') : t('第 {number} 局结束', { number: activeRound.number })} · {outcomeLabel}</span>
                <h2>{titleFor(answer, language)}</h2>
                {answer && room.mode === 'song' && <p className="muted">{songAnswerDetails(answer, language).map(detail => detail.value).join(' · ')}</p>}
                {phase === 'finished' && room.reason === 'forfeit' && <p className="muted">{t('有玩家离开了对局。')}</p>}
                {!hasFever && !resultOpen && resultVoiceBlocked && <ResultVoiceButton onPlay={retryResultVoice} />}
              </div>
              {phase === 'finished' && <button type="button" className="btn btn-secondary" onClick={leave} disabled={busy}>
                <DoorOpen size={16} aria-hidden="true" />{t('返回大厅')}
              </button>}
            </section>
          )}
          {feverClock && activeRound.fever && <FeverPlayback
            key={`${room.code}:${activeRound.number}`} clock={feverClock} player={player} autoPlay
            url={sitePath(`api/online/audio?${new URLSearchParams({ code: room.code, round: String(activeRound.number), track: 'fever' })}`)}
            onStart={() => { stopResultVoice(); setAudioUnlocked(true); }} onEnd={expire}
            votes={{
              count: feverPlayers.filter(person => activeRound.readyPlayerIds.includes(person.id)).length,
              total: feverPlayers.length,
            }} />}
          {phase === 'finished' && accountId && <PostMatchFriends key={`friends:${room.code}`} players={participants
            .filter(person => person.id !== room.selfId)
            .map(person => ({ id: person.id, name: playerName(person, t) }))} />}
          {phase === 'finished' && room.history.length ? (
            <Replay key={`replay:${room.code}`} room={room} entries={entriesById} />
          ) : guesses.length > 0 && (
            <GuessBoard columns={columns} guesses={guessRows(guesses, entriesById, room.mode, language, t, activeRound?.answerId)} animateLatest={playing} />
          )}
          {playing && guesses.length === 0 && <div className="game-empty">
            {room.mode === 'song' ? <Disc3 size={36} strokeWidth={1.5} aria-hidden="true" /> : <UsersRound size={36} strokeWidth={1.5} aria-hidden="true" />}
            {room.mode !== 'song' && <ClueLegend levels={room.mode === 'voice' ? VOICE_LEGEND : undefined} />}
          </div>}
          <AnswerOverlay open={phase === 'finished' && !hasFever && resultOpen} title={outcomeLabel} name={titleFor(answer, language)} eyebrow={t('最后一局答案')}
            media={entryMedia(answer, room.mode, 'lg')}
            tone={room.winnerId === room.selfId ? 'success' : room.winnerId ? 'danger' : 'neutral'}
            details={[
              { label: t('比分'), value: capacity === 2 && !opponents.some(person => person.username)
                ? participants.map(person => person.score).join(' : ')
                : participants.map(person => `${person.id === room.selfId ? t('你') : playerName(person, t)} ${person.score}`).join(' · ') },
              ...(answer ? (room.mode === 'song' ? songAnswerDetails(answer, language)
                : room.mode === 'voice' ? voiceAnswerDetails(answer, language) : characterAnswerDetails(answer, language)) : []),
            ]}
            onClose={() => setResultOpen(false)}
            actions={<>{resultVoiceBlocked && <ResultVoiceButton onPlay={retryResultVoice} />}
              <button type="button" className="btn btn-primary" onClick={() => setResultOpen(false)}>{t('查看各局复盘')}</button></>} />
        </section>
      )}
    </Page>
  );
}
