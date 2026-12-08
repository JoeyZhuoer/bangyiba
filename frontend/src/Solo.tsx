import { AudioLines, CalendarDays, Layers3, Lightbulb, Mic, Play, RotateCcw, Square, Target } from 'lucide-react';
import { type ReactNode, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import {
  characterComparison, createRound, revealRound, skipSongGuess, songComparison, submitGuess,
} from '../../dist/game.mjs';
import { ClipPlayer, ORIGINAL_SONG_TRACKS, songTrackOrder, songTrackPaths, SONG_CLIP_SECONDS, SONG_TRACK_ORDER, TRACKS, tracksAfterMisses } from '../../dist/audio.mjs';
import { BAND_NAMES } from '../../dist/bands.mjs';
import { dailyKey, newDailyRound } from '../../dist/daily.mjs';
import { chooseSong, recentSongIds } from '../../dist/song-difficulty.mjs';
import { characterPoolEntries, songPoolEntries } from '../../dist/song-pools.mjs';
import { voiceComparison } from '../../dist/voice-quiz.mjs';
import type { Account } from './accountClient';
import { BandGlyph, type BandTheme, CharacterAvatar } from './BandArtwork';
import { CHARACTER_COLUMNS, characterAnswerDetails, characterClueCells, type CharacterFeedback } from './characterClues';
import { songAnswerDetails, songClueCells, SONG_CLUE_COLUMNS, type SongFeedback } from './songClues';
import { voiceAnswerDetails, voiceClueCells, VOICE_COLUMNS, VOICE_LEGEND, type VoiceFeedback } from './voiceClues';
import AnswerOverlay from './components/AnswerOverlay';
import AudioSpectrum, { type AudioSpectrumState } from './components/AudioSpectrum';
import FeverPlayback, { FeverSkipDock, type FeverWindow } from './components/FeverPlayback';
import GuessBoard, { ClueLegend } from './components/GuessBoard';
import GuessInputBar from './components/GuessInputBar';
import { useGuessEffects } from './components/GuessEffects';
import { ResultVoiceButton, useResultVoice } from './components/ResultVoice';
import TrackLadder from './components/TrackLadder';
import VoiceAvatar from './components/VoiceAvatar';
import Page from './components/Page';
import { ensureGuestToken, guestHeaders } from './guestSession';
import { GAME_MODE_LABELS, localBandName, localEntryName, useI18n, type Messages } from './i18n';
import { sitePath } from './sitePath';
import { legacyCharacterPool, readState, STORAGE_KEY } from './soloStorage';
import { songHash, SONG_DIFFICULTY_LABELS } from './songDifficulty';
import type { Entry, QuizCatalog, QuizMode, SongDifficulty, Track } from './types';

type SoloView = QuizMode | 'daily';
type Round = {
  id?: string;
  answerId: string | null;
  guesses: (string | null)[];
  status: 'playing' | 'won' | 'lost' | 'revealed';
  difficulty?: SongDifficulty;
  songTracks?: readonly Track[];
  recentSongIds?: string[];
  feedback?: (CharacterFeedback | SongFeedback | VoiceFeedback | null)[];
  fever?: FeverWindow;
  serverNow?: number;
};
type SoloState = { round: Round | null; date: string };

const LEGACY_SONG_ATTEMPTS = 4;
const SONG_COLUMNS = [{ key: 'stage', label: '音轨' }, ...SONG_CLUE_COLUMNS, { key: 'outcome', label: '结果' }];
const RESULTS = { won: '猜对了！', lost: '机会用完了', revealed: '答案揭晓' };
const VIEW_ICONS = { character: Target, daily: CalendarDays, song: AudioLines, voice: Mic };
const ROUND_ERRORS: Record<string, string> = {
  unauthorized: '登录已失效，请重新登录。',
  no_song_tracks: '这个曲池暂无可播放的音轨。',
  no_characters: '这个题库暂无可出题的角色。',
  no_voice_actors: '这个题库暂无可出题的声优。',
};
const messages: Messages = {
  '登录已失效，请重新登录。': ['ログインの有効期限が切れました。再ログインしてください。', 'Your session expired. Sign in again.'],
  '这个曲池暂无可播放的音轨。': ['この楽曲プールに再生できる音源がありません。', 'There are no playable tracks in this pool.'],
  '这个题库暂无可出题的角色。': ['この出題範囲にキャラクターがいません。', 'There are no characters in this pool.'],
  '这个题库暂无可出题的声优。': ['この出題範囲に声優がいません。', 'There are no voice actors in this pool.'],
  '对局更新失败，请重试。': ['対局を更新できません。再試行してください。', 'Could not update the game. Try again.'],
  '已同步到最新一题。': ['最新の問題に同期しました。', 'Switched to your latest round.'],
  '正在载入对局…': ['対局を読み込み中…', 'Loading your game…'],
  '片段加载失败，请重试。': ['音源を読み込めません。再試行してください。', 'Could not load the clip. Try again.'],
  '停止片段': ['再生を停止', 'Stop Clip'], '播放片段': ['音源を再生', 'Play Clip'],
  '返回曲池选择': ['楽曲プールの選択に戻る', 'Back to Song Pools'],
  '返回角色题库选择': ['出題範囲の選択に戻る', 'Back to Character Pools'],
  '返回声优池选择': ['声優プールの選択に戻る', 'Back to Voice Actor Pools'],
  '揭晓答案': ['正解を見る', 'Reveal Answer'], '听歌题目': ['楽曲の出題', 'Song Clip'],
  '已猜 {count} 次': ['回答 {count} 回', '{count} attempts'], '剩余 {count} 次': ['残り {count} 回', '{count} attempts left'],
  '换曲池': ['楽曲プールを変更', 'Change Song Pool'], '换题库': ['出題範囲を変更', 'Change Character Pool'],
  '下一题': ['次の問題', 'Next Question'], '猜对了！': ['正解！', 'Correct!'],
  '机会用完了': ['回答回数の上限です', 'Out of Guesses'], '答案揭晓': ['正解を公開しました', 'Answer Revealed'],
  '答案：{name}': ['正解：{name}', 'Answer: {name}'],
};

class RoundRequestError extends Error {
  constructor(readonly code?: string) {
    super(ROUND_ERRORS[code ?? ''] ?? '对局更新失败，请重试。');
  }
}

async function requestRound(action: string, body: object, { difficulty, guestToken, signal }: {
  difficulty?: SongDifficulty; guestToken: string | null; signal?: AbortSignal;
}): Promise<Round> {
  const response = await fetch(sitePath(`api/solo/${action}`), {
    method: 'POST', headers: { 'Content-Type': 'application/json', ...guestHeaders(guestToken) },
    body: JSON.stringify(body), signal,
  });
  const result = await response.json().catch(() => ({}));
  if (!response.ok || !result.round) throw new RoundRequestError(result.error);
  if (difficulty && (result.round.difficulty ?? 'veteran') !== difficulty) throw new RoundRequestError();
  return result.round;
}

function savedRounds(saved: ReturnType<typeof readState>, key: 'characterPools' | 'songPools' | 'voicePools') {
  const rounds = saved[key];
  return rounds && typeof rounds === 'object' && !Array.isArray(rounds) ? rounds : {};
}

function characterRounds(saved: ReturnType<typeof readState>, characters: Entry[]) {
  const rounds = savedRounds(saved, 'characterPools');
  if (!saved.character) return rounds;
  const pool = legacyCharacterPool(saved, characters);
  return rounds[pool] ? rounds : { ...rounds, [pool]: saved.character };
}

function songRoundKey(pool: string, difficulty: SongDifficulty) {
  // Preserve the original pool slots for the previously uniform song rounds.
  return difficulty === 'veteran' ? pool : difficulty + '/' + pool;
}

function newRound(
  view: SoloView, entries: Entry[], published: QuizCatalog['published'], date: string, difficulty: SongDifficulty,
  previous?: Round | null,
) {
  const previousId = previous?.answerId ?? undefined;
  if (view === 'daily') return newDailyRound(entries, date) as Round | null;
  if (view !== 'song') return createRound(entries, previousId) as Round | null;

  const playable = entries.flatMap(entry => {
    const paths = songTrackPaths(published, entry.id, entry.openingTrack);
    return paths ? [{ ...entry, tracks: Object.keys(paths) as Track[] }] : [];
  });
  const recentIds = recentSongIds(previousId, previous?.recentSongIds);
  const answer = chooseSong(playable, { difficulty, previousId, recentIds });
  return answer ? {
    answerId: answer.id, guesses: [], status: 'playing', songTracks: answer.tracks, recentSongIds: recentIds, difficulty,
  } as Round : null;
}

function restoredState(view: SoloView, entries: Entry[], published: QuizCatalog['published'], pool: string, characters: Entry[], difficulty: SongDifficulty): SoloState {
  const saved = readState();
  const rounds = view === 'character' ? characterRounds(saved, characters)
    : savedRounds(saved, view === 'voice' ? 'voicePools' : 'songPools');
  const roundKey = view === 'song' ? songRoundKey(pool, difficulty) : pool;
  const legacySong = view === 'song' && difficulty === 'veteran' && pool === 'all' ? saved.song : null;
  const round: Round | null = (view === 'daily' ? saved.daily : rounds[roundKey] ?? legacySong) ?? null;
  const state: SoloState = { round, date: dailyKey() };
  const answer = entries.find(entry => entry.id === round?.answerId);
  const limit = view === 'song' ? (round?.songTracks ? SONG_TRACK_ORDER.length : LEGACY_SONG_ATTEMPTS) : 6;
  const guessedIds = Array.isArray(round?.guesses) ? round.guesses.filter(id => id !== null) : [];
  const isValid = answer && round && Array.isArray(round.guesses)
    && ['playing', 'won', 'lost', 'revealed'].includes(round.status)
    && (view !== 'song' || (round.difficulty ?? 'veteran') === difficulty)
    && round.guesses.length <= limit
    && (round.status !== 'playing' || round.guesses.length < limit)
    && new Set(guessedIds).size === guessedIds.length
    && round.guesses.every(id => (id === null && view === 'song') || entries.some(entry => entry.id === id))
    && (view !== 'daily' || (saved.dailyDate === state.date && newDailyRound(entries, state.date)?.answerId === round.answerId));
  if (!isValid) {
    state.round = newRound(view, entries, published, state.date, difficulty, round);
  } else if (view === 'song') {
    const paths = songTrackPaths(published, round.answerId, answer.openingTrack);
    const priorTracks = round.songTracks;
    const previousOpening = Array.isArray(priorTracks) ? priorTracks[0] ?? 'drums' : 'drums';
    const openingTrack = answer.openingTrack ?? 'drums';
    if (round.status === 'playing' && previousOpening !== openingTrack) {
      return { ...state, round: newRound(view, entries, published, state.date, difficulty, round) };
    }
    const savedTracks = Array.isArray(priorTracks)
      ? (songTrackOrder(previousOpening) as readonly Track[]).filter(track => priorTracks.includes(track)) : [];
    // Games with guesses keep their original stages when a pack adds more stems.
    const fallbackTracks = paths && (openingTrack !== 'drums' || !round.guesses.length)
      ? Object.keys(paths) : ORIGINAL_SONG_TRACKS;
    const songTracks = savedTracks.length ? savedTracks : fallbackTracks as readonly Track[];
    const status = round.status === 'playing' && round.guesses.length >= songTracks.length ? 'lost' : round.status;
    state.round = status === 'playing' && !songTracks.every(track => paths?.[track])
      ? newRound(view, entries, published, state.date, difficulty, round)
      : { answerId: round.answerId, guesses: round.guesses, status, songTracks, recentSongIds: round.recentSongIds, difficulty };
  }
  return state;
}

function SongClip({ paths, tracks, settled, player, onStart }: {
  paths: string[] | null; tracks: readonly Track[]; settled: boolean; player: ClipPlayer; onStart: () => void;
}) {
  const { t } = useI18n(messages);
  const revision = useRef(0);
  const [audioState, setAudioState] = useState<AudioSpectrumState>('idle');
  const playing = audioState === 'loading' || audioState === 'playing';
  const [message, setMessage] = useState('');
  const mixKey = paths?.join('\n') ?? '';

  useLayoutEffect(() => {
    revision.current += 1;
    player.stop();
    setAudioState('idle');
    setMessage('');
  }, [player, mixKey, settled]);

  useEffect(() => {
    return () => {
      revision.current += 1;
      player.stop();
    };
  }, [player]);

  async function togglePlay() {
    if (!paths) return;
    const request = ++revision.current;
    if (playing) {
      player.stop();
      setAudioState('idle');
      return;
    }
    setMessage('');
    setAudioState('loading');
    try {
      await player.play(paths, SONG_CLIP_SECONDS, () => {
        if (revision.current !== request) return;
        onStart();
        setAudioState('playing');
      }, () => {
        if (revision.current === request) setAudioState('complete');
      });
    } catch {
      if (revision.current !== request) return;
      setAudioState('idle');
      setMessage('片段加载失败，请重试。');
    }
  }

  return <div className="song-player">
    <button type="button" className="song-play" disabled={!paths}
      onPointerDown={event => { if (event.button === 0) event.preventDefault(); }} onClick={togglePlay}
      aria-label={t(playing ? '停止片段' : '播放片段')}>
      {playing ? <Square size={22} fill="currentColor" aria-hidden="true" /> : <Play size={24} fill="currentColor" aria-hidden="true" />}
    </button>
    <div className="song-signal">
      <AudioSpectrum player={player} state={audioState} />
      <TrackLadder activeTracks={tracks} ready={Boolean(paths)} />
      {message && <p className="field-error" role="status">{t(message)}</p>}
    </div>
  </div>;
}

export default function Solo({ view, characters, voices, songs, published, nav, pool = 'all', account, difficulty }: QuizCatalog & {
  view: SoloView; nav: ReactNode; pool?: string; account?: Account | null; difficulty: SongDifficulty;
}) {
  const { t, language } = useI18n(messages);
  const [guestToken] = useState(() => !account && view !== 'daily' ? ensureGuestToken() : null);
  const tracked = view !== 'daily' && Boolean(account || guestToken);
  const fetchGuestClip = useMemo(() => guestToken
    ? (url: string, { signal }: { signal: AbortSignal }) =>
      fetch(url, { headers: guestHeaders(guestToken), cache: 'no-store', signal }) : undefined, [guestToken]);
  const player = useMemo(() => new ClipPlayer(fetchGuestClip), [fetchGuestClip]);
  useEffect(() => () => player.dispose(), [player]);
  const [audioUnlocked, setAudioUnlocked] = useState(false);
  const songDifficulty = view === 'song' ? difficulty : undefined;
  const startSettings = useMemo(() => ({ mode: view, pool, difficulty: songDifficulty }), [view, pool, songDifficulty]);
  const entries: Entry[] = view === 'song' ? songPoolEntries(songs.catalog, pool)
    : view === 'daily' ? characters : characterPoolEntries(view === 'voice' ? voices : characters, pool);
  const [state, setState] = useState<SoloState>(() => tracked ? { round: null, date: dailyKey() }
    : restoredState(view, entries, published, pool, characters, difficulty));
  const [loadAttempt, retryLoad] = useState(0);
  const [notice, setNotice] = useState('');
  const [busy, setBusy] = useState(false);
  const locked = useRef(false);
  const [animate, setAnimate] = useState(false);
  const [overlay, setOverlay] = useState(false);
  const fx = useGuessEffects();
  const resultVoice = useResultVoice();
  const [keyboard, setKeyboard] = useState(false);
  const boardEnd = useRef<HTMLDivElement>(null);
  const { round } = state;
  const feverClock = useMemo(() => {
    if (view !== 'song' || !round?.id || !round.fever || typeof round.serverNow !== 'number') return null;
    const offset = performance.now() - round.serverNow;
    return { ...round.fever, startAt: round.fever.startAt + offset, endAt: round.fever.endAt + offset };
  }, [round, view]);
  const answer = entries.find(entry => entry.id === round?.answerId);
  const songTracks = round?.songTracks ?? [];
  const limit = view === 'song' ? songTracks.length : 6;
  const remaining = Math.max(0, limit - (round?.guesses.length ?? 0));
  const gameOver = Boolean(round && round.status !== 'playing');
  const title = view === 'daily' ? '每日挑战' : GAME_MODE_LABELS[view];

  useEffect(() => {
    if (!tracked) return;
    const request = new AbortController();
    setNotice('');
    requestRound('start', startSettings, { difficulty: songDifficulty, guestToken, signal: request.signal }).then(round => {
      if (!request.signal.aborted) setState(current => ({ ...current, round }));
    }).catch(error => {
      if (!request.signal.aborted) setNotice(error.message);
    });
    return () => request.abort();
  }, [loadAttempt, startSettings, songDifficulty, guestToken, tracked]);

  useEffect(() => {
    if (tracked) return;
    if (view === 'song' && !state.round) return;
    const saved = readState();
    if (view === 'song') {
      saved.songPools = { ...savedRounds(saved, 'songPools'), [songRoundKey(pool, difficulty)]: state.round };
      if (pool === 'all' && difficulty === 'veteran') {
        delete saved.song;
        delete saved.track;
      }
    } else if (view === 'character') {
      saved.characterPools = { ...characterRounds(saved, characters), [pool]: state.round };
      delete saved.character;
      delete saved.characterBand;
    } else if (view === 'voice') {
      saved.voicePools = { ...savedRounds(saved, 'voicePools'), [pool]: state.round };
    } else {
      saved.daily = state.round;
      saved.dailyDate = state.date;
    }
    try { localStorage.setItem(STORAGE_KEY, JSON.stringify(saved)); } catch { /* Play still works. */ }
  }, [state, view, pool, characters, tracked, difficulty]);

  useEffect(() => {
    if (animate && !gameOver) boardEnd.current?.scrollIntoView({ block: 'nearest' });
  }, [animate, gameOver, round?.guesses.length]);

  async function updateTrackedRound(action: string, data: object) {
    if (locked.current) return null;
    locked.current = true;
    setBusy(true);
    setNotice('');
    try {
      const next = await requestRound(action, data, { difficulty: songDifficulty, guestToken });
      setState(current => ({ ...current, round: next }));
      return next;
    } catch (error) {
      if (error instanceof RoundRequestError && error.code === 'round_not_found' && action !== 'start') {
        try {
          const latest = await requestRound('start', startSettings, { difficulty: songDifficulty, guestToken });
          setState(current => ({ ...current, round: latest }));
          setNotice('已同步到最新一题。');
        } catch (reloadError) {
          setNotice(reloadError instanceof RoundRequestError ? reloadError.message : '对局更新失败，请重试。');
        }
      } else {
        setNotice(error instanceof RoundRequestError ? error.message : '对局更新失败，请重试。');
      }
      return null;
    } finally {
      locked.current = false;
      setBusy(false);
    }
  }

  async function restart() {
    resultVoice.stop();
    const wonSongBand = view === 'song' && round?.status === 'won' && round.fever ? answer?.band : undefined;
    if (view === 'daily') {
      location.hash = 'home';
      return;
    }
    if (tracked && round?.id) {
      if (!await updateTrackedRound('start', { ...startSettings, newRound: true, previousRoundId: round.id })) return;
    } else {
      setState({ ...state, round: newRound(view, entries, published, state.date, difficulty, round) });
    }
    if (wonSongBand) resultVoice.play('success', { band: wonSongBand, delayMs: 150 });
    setOverlay(false);
    setAnimate(false);
    setKeyboard(false);
  }

  function unlockSongAudio() {
    if (view === 'song' && !audioUnlocked) {
      void player.unlock().then(() => setAudioUnlocked(true)).catch(() => {});
    }
  }

  async function guess(entry: Entry | null) {
    if (round?.status !== 'playing') return false;
    unlockSongAudio();
    const next = tracked && round.id
      ? await updateTrackedRound('guess', { roundId: round.id, guessId: entry?.id ?? null, expectedGuesses: round.guesses.length })
      : (entry ? submitGuess(round, entry.id, limit) : skipSongGuess(round, limit)) as Round;
    if (!next || next === round) return false;
    if (!tracked) setState({ ...state, round: next });
    if (entry && next.id === round.id && next.guesses.length === round.guesses.length + 1
      && next.guesses.at(-1) === entry.id) {
      if (next.status === 'won' && next.answerId === entry.id) {
        fx.celebrate();
        if (!next.fever && view !== 'voice') resultVoice.play('success', { band: view === 'song' ? entry.band ?? null : undefined });
      } else fx.miss();
    }
    setAnimate(true);
    if (next.status !== 'playing') {
      setKeyboard(false);
      setOverlay(!next.fever);
    }
    return true;
  }

  async function reveal() {
    if (!round) return;
    unlockSongAudio();
    let next: Round;
    if (tracked && round.id) {
      const settled = await updateTrackedRound('reveal', { roundId: round.id });
      if (!settled) return;
      next = settled;
    } else {
      next = revealRound(round);
      setState({ ...state, round: next });
    }
    setAnimate(false);
    setKeyboard(false);
    setOverlay(!next.fever);
  }

  const board = (round?.guesses ?? []).map((id, index) => {
    const entry = entries.find(item => item.id === id);
    const feedback = round?.feedback?.[index];
    const correct = feedback?.correct ?? (id === answer?.id);
    if (view === 'song') {
      const heard = tracksAfterMisses(songTracks, index);
      const clueCells = entry && (feedback || answer) ? songClueCells(entry, (feedback as SongFeedback) ?? songComparison(entry, answer), language) : [];
      return {
        id: id ?? 'skip-' + index, name: entry ? localEntryName(entry, language) : t('已跳过'), correct,
        avatar: entry && <BandGlyph band={entry.band as BandTheme} />,
        cells: [
          { key: 'stage', text: heard.map(track => t(TRACKS[track])).join(' + ') },
          ...clueCells,
          ...(entry ? [{ key: 'outcome', text: '', tag: correct ? '猜对了' : '猜错了', level: correct ? 'correct' as const : 'wrong' as const }] : []),
        ],
      };
    }
    if (view === 'voice') {
      return {
        id: id!, name: localEntryName(entry, language), correct,
        avatar: entry && <VoiceAvatar entry={entry} size="sm" />,
        cells: voiceClueCells(entry, (feedback as VoiceFeedback) ?? (entry && answer ? voiceComparison(entry, answer) : {}), language),
      };
    }
    return {
      id: id!, name: localEntryName(entry, language), correct, avatar: entry && <CharacterAvatar entry={entry} size="sm" />,
      cells: characterClueCells(entry, (feedback as CharacterFeedback) ?? (entry && answer ? characterComparison(entry, answer) : {}), language),
    };
  });
  const stems = view === 'song' && round?.answerId ? songTrackPaths(published, round.answerId, answer?.openingTrack) : null;
  const misses = round ? round.guesses.filter(id => id === null || id !== round.answerId).length : 0;
  const tracks = tracksAfterMisses(songTracks, misses) as Track[];
  const paths = view === 'song' && tracked && round?.id && tracks.length
    ? tracks.map(track => sitePath(`api/solo/audio?${new URLSearchParams({ round: round.id!, track })}`))
    : stems && tracks.every(track => stems[track]) ? tracks.map(track => sitePath(stems[track])) : null;

  const poolHref = view === 'song' ? songHash(difficulty) : '#' + view;
  const poolLabel = view === 'song' ? '返回曲池选择' : view === 'voice' ? '返回声优池选择' : '返回角色题库选择';
  const columns = view === 'song' ? SONG_COLUMNS : view === 'voice' ? VOICE_COLUMNS : CHARACTER_COLUMNS;
  const entryMedia = (entry: Entry, size?: 'sm' | 'lg') => {
    if (view === 'song') return <BandGlyph band={entry.band as BandTheme} />;
    if (view === 'voice') return <VoiceAvatar entry={entry} size={size} />;
    return <CharacterAvatar entry={entry} size={size} />;
  };
  const actions = <>
    {view !== 'daily' && <a href={poolHref} className="btn btn-ghost btn-sm"
      aria-label={t(poolLabel)} data-tip={t(poolLabel)}>
      <Layers3 size={16} aria-hidden="true" /><span className="btn-text">{t(view === 'song' ? '曲池' : '题库')}</span>
    </a>}
    {round && !gameOver && <button className="btn btn-ghost btn-sm btn-caution" type="button" aria-label={t('揭晓答案')} data-tip={t('揭晓答案')} onClick={reveal} disabled={busy}>
      <Lightbulb size={16} aria-hidden="true" /><span className="btn-text">{t('揭晓答案')}</span>
    </button>}
  </>;

  const statusBar = round && <>
    <span className="guess-pips" aria-hidden="true">
      {Array.from({ length: limit }, (_, index) => {
        const id = round.guesses[index];
        return <i key={index} data-state={id === undefined ? 'open' : id !== null && id === round.answerId ? 'hit' : 'miss'} />;
      })}
    </span>
    <span role="status" className="guess-count">{t(gameOver ? '已猜 {count} 次' : '剩余 {count} 次', { count: gameOver ? round.guesses.length : remaining })}</span>
    {songDifficulty && <span className="status-date">{t(SONG_DIFFICULTY_LABELS[songDifficulty])}</span>}
    {view === 'daily' && <time dateTime={state.date} className="status-date">{state.date}</time>}
  </>;

  const next = view === 'daily' ? '返回首页' : '下一题';
  const dock = round && (feverClock
    ? <FeverSkipDock onSkip={() => void restart()} disabled={busy} />
    : gameOver
    ? <div className="dock-actions dock-actions-center">
      {view !== 'daily' && <a className="btn btn-lg btn-secondary" href={poolHref}><Layers3 size={18} aria-hidden="true" />{t(view === 'song' ? '换曲池' : '换题库')}</a>}
      <button className="btn btn-lg btn-primary" type="button" onClick={() => restart()} disabled={busy}>
        <RotateCcw size={18} aria-hidden="true" />{t(next)}
      </button>
    </div>
    : <GuessInputBar key={round.id} entries={entries} searchMode={view === 'daily' ? 'character' : view} onPick={guess} disabled={busy} usedIds={round.guesses.filter(id => id !== null)}
        lazySubmit={view === 'song'}
        onSkip={view === 'song' ? () => guess(null) : undefined}
        placeholder={view === 'song' ? '输入曲名' : view === 'voice' ? '输入声优名' : '输入角色名或别名'} onFocusChange={setKeyboard}
        renderOption={entry => <>
          {entryMedia(entry, 'sm')}
          <span className="option-name">{localEntryName(entry, language)}</span>
          <span className="option-meta">{view === 'song' || view === 'voice' ? localBandName(entry.band, language) : language === 'ja' ? entry.zh : entry.jp}</span>
        </>} />);
  const Icon = VIEW_ICONS[view];
  const result = gameOver && round ? t(RESULTS[round.status as Exclude<Round['status'], 'playing'>]) : '';

  return <Page title={title} className={'game-page' + fx.className} keyboard={keyboard && !gameOver}
    scrollTopKey={round && gameOver ? `${round.id ?? round.answerId}:${round.status}` : undefined}
    icon={<Icon size={18} aria-hidden="true" />}
    nav={nav} actions={actions} statusBar={statusBar} dock={dock}>
    {fx.layer}
    {notice && <p className="notice" role="status">{t(notice)}</p>}
    {tracked && !round && (notice
      ? <button type="button" className="btn btn-secondary" onClick={() => retryLoad(attempt => attempt + 1)}>{t('重试')}</button>
      : <p className="page-loading" role="status">{t('正在载入对局…')}</p>)}
    {view === 'song' && !feverClock && (!tracked || round) && <section className="song-stage" aria-label={t('听歌题目')}>
      <SongClip key={round?.id ?? round?.answerId} paths={paths} tracks={tracks} settled={gameOver}
        player={player} onStart={resultVoice.stop} />
    </section>}
    {gameOver && answer && <div className="result-banner" data-tone={round!.status === 'won' ? 'win' : 'lose'} aria-live="polite">
      {entryMedia(answer)}
      <div><strong>{result}</strong><span>{t('答案：{name}', { name: localEntryName(answer, language) })}</span>
        {feverClock && <span>{songAnswerDetails(answer, language).map(detail => detail.value).join(' · ')}</span>}
      </div>
      {!feverClock && !overlay && resultVoice.blocked && <ResultVoiceButton onPlay={resultVoice.retry} />}
      {!feverClock && <button type="button" className="btn btn-ghost btn-sm" onClick={() => setOverlay(true)}>{t('详情')}</button>}
    </div>}
    {feverClock && round?.id && <FeverPlayback key={round.id} clock={feverClock} player={player} autoPlay={audioUnlocked}
      url={sitePath(`api/solo/audio?${new URLSearchParams({ round: round.id, track: 'fever' })}`)}
      onStart={resultVoice.stop} onEnd={() => void restart()} />}
    {board.length ? <div className="game-board">
      <GuessBoard columns={columns} guesses={board} animateLatest={animate} />
      {view !== 'song' && <ClueLegend levels={view === 'voice' ? VOICE_LEGEND : undefined} />}
      <div ref={boardEnd} className="guess-board-end" aria-hidden="true" />
    </div> : round && !gameOver && <div className="game-empty">
      <Icon size={36} strokeWidth={1.5} aria-hidden="true" />
      {view !== 'song' && <ClueLegend levels={view === 'voice' ? VOICE_LEGEND : undefined} />}
    </div>}
    {gameOver && answer && round && <AnswerOverlay open={overlay}
      title={result} name={localEntryName(answer, language)}
      media={entryMedia(answer, 'lg')}
      tone={round.status === 'won' ? 'success' : 'warning'}
      details={view === 'song' ? songAnswerDetails(answer, language) : view === 'voice' ? voiceAnswerDetails(answer, language) : characterAnswerDetails(answer, language)}
      onClose={() => setOverlay(false)}
      actions={<>{resultVoice.blocked && <ResultVoiceButton onPlay={resultVoice.retry} />}
        <button className="btn btn-primary btn-block" type="button" onClick={() => restart()} disabled={busy}>{t(next)}</button></>} />}
  </Page>;
}
