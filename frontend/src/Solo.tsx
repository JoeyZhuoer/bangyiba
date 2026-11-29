import { AudioLines, CalendarDays, Layers3, Lightbulb, Play, RotateCcw, Square, Target } from 'lucide-react';
import { type ReactNode, useEffect, useLayoutEffect, useRef, useState } from 'react';
import {
  characterComparison, createRound, revealRound, submitGuess,
} from '../../dist/game.mjs';
import { ClipPlayer, songTrackPaths, SONG_CLIP_SECONDS, SONG_STAGES, TRACKS } from '../../dist/audio.mjs';
import { BAND_NAMES, INSTRUMENT_NAMES } from '../../dist/bands.mjs';
import { dailyKey, newDailyRound } from '../../dist/daily.mjs';
import { characterPoolEntries, songPoolEntries } from '../../dist/song-pools.mjs';
import { BandGlyph, type BandTheme, CharacterAvatar } from './BandArtwork';
import { characterClueDetails } from './characterClues';
import AnswerOverlay from './components/AnswerOverlay';
import GuessBoard, { ClueLegend } from './components/GuessBoard';
import GuessInputBar from './components/GuessInputBar';
import { useGuessEffects } from './components/GuessEffects';
import TrackLadder from './components/TrackLadder';
import Page from './components/Page';
import type { Entry, QuizCatalog, Track } from './types';

type SoloView = 'character' | 'daily' | 'song';
type Round = {
  answerId: string;
  guesses: string[];
  status: 'playing' | 'won' | 'lost' | 'revealed';
};
type SoloState = { round: Round | null; date: string };

const STORAGE_KEY = 'bangyiba.rounds.v1';
const LEGACY_SONG_ATTEMPTS = 4;
const CHAR_COLUMNS = [{ key: 'band', label: '乐队' }, { key: 'instrument', label: '担当' }, { key: 'birthday', label: '生日' }];
const SONG_COLUMNS = [{ key: 'stage', label: '音轨' }, { key: 'outcome', label: '结果' }];
const LEVELS = { match: 'correct', close: 'close', miss: 'wrong', earlier: 'lower', later: 'higher' } as const;
const RESULTS = { won: '猜对了！', lost: '机会用完了', revealed: '答案揭晓' };
const VIEW_ICONS = { character: Target, daily: CalendarDays, song: AudioLines };
const PREVIEW = Array.from({ length: 52 }, (_, i) => 14 + 70 * Math.abs(Math.sin(i * .62) * Math.cos(i * .17)));

function readState() {
  try {
    const saved = JSON.parse(localStorage.getItem(STORAGE_KEY) || '{}');
    return saved && typeof saved === 'object' && !Array.isArray(saved) ? saved : {};
  } catch { return {}; }
}

function savedRounds(saved: ReturnType<typeof readState>, key: 'characterPools' | 'songPools') {
  const rounds = saved[key];
  return rounds && typeof rounds === 'object' && !Array.isArray(rounds) ? rounds : {};
}

function legacyCharacterPool(saved: ReturnType<typeof readState>, characters: Entry[]) {
  const band = Object.hasOwn(BAND_NAMES, saved.characterBand) ? saved.characterBand : 'all';
  const round = saved.character;
  if (!round || band === 'all') return band;
  const ids = new Set(characterPoolEntries(characters, band).map((entry: Entry) => entry.id));
  // Older rounds could include guesses from other bands. Keep that history in the full pool.
  return Array.isArray(round.guesses) && [round.answerId, ...round.guesses].every(id => ids.has(id)) ? band : 'all';
}

export function previousCharacterPool(characters: Entry[]) {
  return legacyCharacterPool(readState(), characters);
}

function characterRounds(saved: ReturnType<typeof readState>, characters: Entry[]) {
  const rounds = savedRounds(saved, 'characterPools');
  if (!saved.character) return rounds;
  const pool = legacyCharacterPool(saved, characters);
  return rounds[pool] ? rounds : { ...rounds, [pool]: saved.character };
}

function entryName(entry?: Entry) {
  return entry?.zh ?? entry?.title ?? '';
}

function instruments(entry: Entry) {
  return (entry.instruments ?? []).map(role => INSTRUMENT_NAMES[role] ?? role).join('、');
}

function birthday(entry: Entry) {
  const [month, day] = (entry.birthday ?? '').split('-').map(Number);
  return month && day ? month + ' 月 ' + day + ' 日' : '';
}

function newRound(view: SoloView, entries: Entry[], published: QuizCatalog['published'], date: string, previousId?: string) {
  if (view === 'daily') return newDailyRound(entries, date) as Round | null;
  const playable = view === 'song' ? entries.filter(entry => songTrackPaths(published, entry.id)) : entries;
  return createRound(playable, previousId) as Round | null;
}

function restoredState(view: SoloView, entries: Entry[], published: QuizCatalog['published'], pool: string, characters: Entry[]): SoloState {
  const saved = readState();
  const rounds = view === 'character' ? characterRounds(saved, characters) : savedRounds(saved, 'songPools');
  const legacySong = pool === 'all' ? saved.song : null;
  const round: Round | null = (view === 'daily' ? saved.daily : rounds[pool] ?? (view === 'song' ? legacySong : null)) ?? null;
  const state: SoloState = { round, date: dailyKey() };
  const answer = entries.find(entry => entry.id === round?.answerId);
  const limit = view === 'song' ? Math.max(LEGACY_SONG_ATTEMPTS, SONG_STAGES.length) : 6;
  const isValid = answer && round && Array.isArray(round.guesses)
    && ['playing', 'won', 'lost', 'revealed'].includes(round.status)
    && round.guesses.length <= limit
    && (round.status !== 'playing' || round.guesses.length < limit)
    && new Set(round.guesses).size === round.guesses.length
    && round.guesses.every(id => entries.some(entry => entry.id === id))
    && (view !== 'daily' || (saved.dailyDate === state.date && newDailyRound(entries, state.date)?.answerId === round.answerId));
  if (!isValid) {
    state.round = newRound(view, entries, published, state.date, round?.answerId);
  } else if (view === 'song') {
    const status = round.status === 'playing' && round.guesses.length >= SONG_STAGES.length ? 'lost' : round.status;
    // Complete older rounds keep their results even if their recordings are now unavailable.
    state.round = status === 'playing' && !songTrackPaths(published, round.answerId)
      ? newRound(view, entries, published, state.date, round.answerId)
      : { answerId: round.answerId, guesses: round.guesses, status };
  }
  return state;
}

function SongClip({ paths, tracks, settled }: { paths: string[] | null; tracks: readonly Track[]; settled: boolean }) {
  const player = useRef<ClipPlayer | null>(null);
  const revision = useRef(0);
  const [playing, setPlaying] = useState(false);
  const [wave, setWave] = useState(PREVIEW);
  const [message, setMessage] = useState('');
  const mixKey = paths?.join('\n') ?? '';

  useLayoutEffect(() => {
    revision.current += 1;
    player.current?.stop();
    setPlaying(false);
    setWave(PREVIEW);
    setMessage('');
  }, [mixKey, settled]);

  useEffect(() => {
    return () => {
      revision.current += 1;
      player.current?.dispose();
    };
  }, []);

  async function togglePlay() {
    if (!paths) return;
    player.current ??= new ClipPlayer();
    const request = ++revision.current;
    if (playing) {
      player.current.stop();
      setPlaying(false);
      return;
    }
    setMessage('');
    setPlaying(true);
    try {
      await player.current.play(paths, SONG_CLIP_SECONDS, (_actual: number, heights: number[]) => {
        if (revision.current === request && heights.length) setWave(heights);
      }, () => {
        if (revision.current === request) setPlaying(false);
      });
    } catch {
      if (revision.current !== request) return;
      setPlaying(false);
      setMessage('片段加载失败，请重试。');
    }
  }

  const stage = SONG_STAGES.findIndex(item => item.length === tracks.length);
  return <div className="song-player" data-playing={playing || undefined}>
    <button type="button" className="song-play" disabled={!paths}
      onPointerDown={event => { if (event.button === 0) event.preventDefault(); }} onClick={togglePlay}
      aria-label={playing ? '停止片段' : '播放片段'}>
      {playing ? <Square size={22} fill="currentColor" aria-hidden="true" /> : <Play size={24} fill="currentColor" aria-hidden="true" />}
    </button>
    <div className="song-signal">
      <div className="waveform" aria-hidden="true">
        {wave.map((height, index) => <i key={index} style={{ height: height + '%' }} />)}
      </div>
      <TrackLadder stage={stage} ready={Boolean(paths)} />
      {message && <p className="field-error" role="status">{message}</p>}
    </div>
  </div>;
}

export default function Solo({ view, characters, songs, published, nav, pool = 'all' }: QuizCatalog & { view: SoloView; nav: ReactNode; pool?: string }) {
  const entries: Entry[] = view === 'song' ? songPoolEntries(songs.catalog, pool)
    : view === 'character' ? characterPoolEntries(characters, pool) : characters;
  const [state, setState] = useState(() => restoredState(view, entries, published, pool, characters));
  const [animate, setAnimate] = useState(false);
  const [overlay, setOverlay] = useState(false);
  const [keyboard, setKeyboard] = useState(false);
  const fx = useGuessEffects();
  const boardEnd = useRef<HTMLDivElement>(null);
  const { round } = state;
  const answer = entries.find(entry => entry.id === round?.answerId);
  const limit = view === 'song' ? SONG_STAGES.length : 6;
  const remaining = Math.max(0, limit - (round?.guesses.length ?? 0));
  const gameOver = Boolean(round && round.status !== 'playing');
  const title = view === 'daily' ? '每日挑战' : view === 'song' ? '分轨猜曲' : '猜角色';

  useEffect(() => {
    if (view === 'song' && !state.round) return;
    const saved = readState();
    if (view === 'song') {
      saved.songPools = { ...savedRounds(saved, 'songPools'), [pool]: state.round };
      if (pool === 'all') {
        delete saved.song;
        delete saved.track;
      }
    } else if (view === 'character') {
      saved.characterPools = { ...characterRounds(saved, characters), [pool]: state.round };
      delete saved.character;
      delete saved.characterBand;
    } else {
      saved.daily = state.round;
      saved.dailyDate = state.date;
    }
    try { localStorage.setItem(STORAGE_KEY, JSON.stringify(saved)); } catch { /* Play still works. */ }
  }, [state, view, pool, characters]);

  useEffect(() => {
    if (animate) boardEnd.current?.scrollIntoView({ block: 'nearest' });
  }, [animate, round?.guesses.length]);

  function restart() {
    if (view === 'daily') {
      location.hash = 'home';
      return;
    }
    setState({ ...state, round: newRound(view, entries, published, state.date, round?.answerId) });
    setOverlay(false);
    setAnimate(false);
    setKeyboard(false);
  }

  function guess(entry: Entry) {
    if (!round) return;
    const next = submitGuess(round, entry.id, limit) as Round;
    if (next === round) return;
    setState({ ...state, round: next });
    setAnimate(true);
    if (next.status === 'won') fx.celebrate();
    else fx.miss();
    if (next.status !== 'playing') {
      setKeyboard(false);
      setOverlay(true);
    }
  }

  function reveal() {
    if (!round) return;
    setState({ ...state, round: revealRound(round) });
    setAnimate(false);
    setKeyboard(false);
    setOverlay(true);
  }

  const board = (round?.guesses ?? []).map((id, index) => {
    const entry = entries.find(item => item.id === id)!;
    const correct = id === answer?.id;
    if (view === 'song') {
      const heard = SONG_STAGES[Math.min(index, SONG_STAGES.length - 1)] as readonly Track[];
      return {
        id, name: entryName(entry), correct,
        avatar: <BandGlyph band={entry.band as BandTheme} />,
        cells: [
          { key: 'stage', text: heard.map(track => TRACKS[track]).join(' + ') },
          { key: 'outcome', text: '', tag: correct ? '猜对了' : '猜错了', level: correct ? 'correct' as const : 'wrong' as const },
        ],
      };
    }
    const result = characterComparison(entry, answer!);
    const details = characterClueDetails(result);
    return {
      id, name: entryName(entry), correct, avatar: <CharacterAvatar entry={entry} size="sm" />,
      cells: [
        { key: 'band', text: BAND_NAMES[entry.band], level: LEVELS[result.band] },
        { key: 'instrument', text: instruments(entry), detail: details.instrument, level: LEVELS[result.instrument] },
        { key: 'birthday', text: birthday(entry), detail: details.birthday, level: LEVELS[result.birthday] },
      ],
    };
  });
  const stems = view === 'song' && round ? songTrackPaths(published, round.answerId) : null;
  const misses = round ? round.guesses.filter(id => id !== round.answerId).length : 0;
  const tracks = SONG_STAGES[Math.min(misses, SONG_STAGES.length - 1)] as readonly Track[];
  const paths = stems ? tracks.map(track => stems[track]) : null;

  const actions = <>
    {view !== 'daily' && <a href={'#' + view} className="btn btn-ghost btn-sm"
      aria-label={view === 'song' ? '返回曲池选择' : '返回角色题库选择'} data-tip={view === 'song' ? '返回曲池' : '返回题库'}>
      <Layers3 size={16} aria-hidden="true" /><span className="btn-text">{view === 'song' ? '曲池' : '题库'}</span>
    </a>}
    {round && !gameOver && <button className="btn btn-ghost btn-sm btn-caution" type="button" aria-label="揭晓答案" data-tip="揭晓答案" onClick={reveal}>
      <Lightbulb size={16} aria-hidden="true" /><span className="btn-text">揭晓答案</span>
    </button>}
  </>;

  const statusBar = round && <>
    <span className="guess-pips" aria-hidden="true">
      {Array.from({ length: limit }, (_, index) => {
        const id = round.guesses[index];
        return <i key={index} data-state={id === undefined ? 'open' : id === round.answerId ? 'hit' : 'miss'} />;
      })}
    </span>
    <span role="status" className="guess-count">{gameOver ? '已猜 ' + round.guesses.length + ' 次' : <>剩余 <strong>{remaining}</strong> 次</>}</span>
    {view === 'daily' && <time dateTime={state.date} className="status-date">{state.date}</time>}
  </>;

  const next = view === 'daily' ? '返回首页' : '下一题';
  const dock = round && (gameOver
    ? <div className="dock-actions dock-actions-center">
      {view !== 'daily' && <a className="btn btn-lg btn-secondary" href={'#' + view}><Layers3 size={18} aria-hidden="true" />{view === 'song' ? '换曲池' : '换题库'}</a>}
      <button className="btn btn-lg btn-primary" type="button" onClick={() => restart()}>
        <RotateCcw size={18} aria-hidden="true" />{next}
      </button>
    </div>
    : <GuessInputBar entries={entries} onPick={guess} usedIds={round.guesses}
        placeholder={view === 'song' ? '输入曲名' : '输入角色名或别名'} onFocusChange={setKeyboard}
        renderOption={entry => <>
          {view === 'song' ? <BandGlyph band={entry.band as BandTheme} /> : <CharacterAvatar entry={entry} size="sm" />}
          <span className="option-name">{entryName(entry)}</span>
          <span className="option-meta">{view === 'song' ? BAND_NAMES[entry.band] : entry.jp}</span>
        </>} />);
  const Icon = VIEW_ICONS[view];
  const result = gameOver && round ? RESULTS[round.status as Exclude<Round['status'], 'playing'>] : '';

  return <Page title={title} className={'game-page' + fx.className} keyboard={keyboard && !gameOver}
    dockStatus={round && !gameOver && <>
      <span className="guess-pips" aria-hidden="true">
        {Array.from({ length: limit }, (_, index) => <i key={index} data-state={index < round.guesses.length ? 'miss' : 'open'} />)}
      </span>
      <span>剩余 <strong>{remaining}</strong> 次</span>
    </>}
    icon={<Icon size={18} aria-hidden="true" />}
    nav={nav} actions={actions} statusBar={statusBar} dock={dock}>
    {fx.layer}
    {view === 'song' && <section className="song-stage" aria-label="听歌题目">
      <SongClip key={round?.answerId} paths={paths} tracks={tracks} settled={gameOver} />
    </section>}
    {gameOver && answer && <div className="result-banner" data-tone={round!.status === 'won' ? 'win' : 'lose'} aria-live="polite">
      {view === 'song' ? <BandGlyph band={answer.band as BandTheme} /> : <CharacterAvatar entry={answer} />}
      <div><strong>{result}</strong><span>答案：{entryName(answer)}</span></div>
      <button type="button" className="btn btn-ghost btn-sm" onClick={() => setOverlay(true)}>详情</button>
    </div>}
    {board.length ? <div className="game-board">
      <GuessBoard columns={view === 'song' ? SONG_COLUMNS : CHAR_COLUMNS} guesses={board} animateLatest={animate} />
      {view !== 'song' && <ClueLegend />}
      <div ref={boardEnd} className="guess-board-end" aria-hidden="true" />
    </div> : !gameOver && <div className="game-empty">
      <Icon size={36} strokeWidth={1.5} aria-hidden="true" />
      {view !== 'song' && <ClueLegend />}
    </div>}
    {gameOver && answer && round && <AnswerOverlay open={overlay}
      title={result} name={entryName(answer)}
      media={view === 'song' ? <BandGlyph band={answer.band as BandTheme} /> : <CharacterAvatar entry={answer} size="lg" />}
      tone={round.status === 'won' ? 'success' : 'warning'}
      details={view === 'song' ? [{ label: '乐队', value: BAND_NAMES[answer.band] }] : [
        { label: '乐队', value: BAND_NAMES[answer.band] },
        { label: '担当', value: instruments(answer) },
        { label: '生日', value: birthday(answer) },
      ]}
      onClose={() => setOverlay(false)}
      actions={<button className="btn btn-primary btn-block" type="button" onClick={() => restart()}>{next}</button>} />}
  </Page>;
}
