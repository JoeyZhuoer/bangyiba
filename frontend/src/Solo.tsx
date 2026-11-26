import { AudioLines, CalendarDays, Layers3, Lightbulb, Play, RotateCcw, Square, Target } from 'lucide-react';
import { type ReactNode, useEffect, useLayoutEffect, useRef, useState } from 'react';
import {
  characterComparison, createRound, revealRound, skipSongGuess, songComparison, submitGuess,
} from '../../dist/game.mjs';
import { ClipPlayer, ORIGINAL_SONG_TRACKS, songTrackPaths, SONG_CLIP_SECONDS, SONG_TRACK_ORDER, TRACKS, tracksAfterMisses } from '../../dist/audio.mjs';
import { BAND_NAMES } from '../../dist/bands.mjs';
import { dailyKey, newDailyRound } from '../../dist/daily.mjs';
import { characterPoolEntries, songPoolEntries } from '../../dist/song-pools.mjs';
import { BandGlyph, type BandTheme, CharacterAvatar } from './BandArtwork';
import { CHARACTER_COLUMNS, characterAnswerDetails, characterClueCells } from './characterClues';
import { songAnswerDetails, songClueCells, SONG_CLUE_COLUMNS } from './songClues';
import AnswerOverlay from './components/AnswerOverlay';
import GuessBoard, { ClueLegend } from './components/GuessBoard';
import GuessInputBar from './components/GuessInputBar';
import TrackLadder from './components/TrackLadder';
import Page from './components/Page';
import type { Entry, QuizCatalog, Track } from './types';

type SoloView = 'character' | 'daily' | 'song';
type Round = {
  answerId: string;
  guesses: (string | null)[];
  status: 'playing' | 'won' | 'lost' | 'revealed';
  songTracks?: readonly Track[];
};
type SoloState = { round: Round | null; date: string };

const STORAGE_KEY = 'bangyiba.rounds.v1';
const LEGACY_SONG_ATTEMPTS = 4;
const SONG_COLUMNS = [{ key: 'stage', label: '音轨' }, ...SONG_CLUE_COLUMNS, { key: 'outcome', label: '结果' }];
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

function newRound(view: SoloView, entries: Entry[], published: QuizCatalog['published'], date: string, previousId?: string) {
  if (view === 'daily') return newDailyRound(entries, date) as Round | null;
  if (view !== 'song') return createRound(entries, previousId) as Round | null;

  const playable = entries.flatMap(entry => {
    const paths = songTrackPaths(published, entry.id);
    return paths ? [{ id: entry.id, tracks: Object.keys(paths) as Track[] }] : [];
  });
  const round = createRound(playable, previousId) as Round | null;
  return round && { ...round, songTracks: playable.find(entry => entry.id === round.answerId)!.tracks };
}

function restoredState(view: SoloView, entries: Entry[], published: QuizCatalog['published'], pool: string, characters: Entry[]): SoloState {
  const saved = readState();
  const rounds = view === 'character' ? characterRounds(saved, characters) : savedRounds(saved, 'songPools');
  const legacySong = pool === 'all' ? saved.song : null;
  const round: Round | null = (view === 'daily' ? saved.daily : rounds[pool] ?? (view === 'song' ? legacySong : null)) ?? null;
  const state: SoloState = { round, date: dailyKey() };
  const answer = entries.find(entry => entry.id === round?.answerId);
  const limit = view === 'song' ? (round?.songTracks ? SONG_TRACK_ORDER.length : LEGACY_SONG_ATTEMPTS) : 6;
  const guessedIds = Array.isArray(round?.guesses) ? round.guesses.filter(id => id !== null) : [];
  const isValid = answer && round && Array.isArray(round.guesses)
    && ['playing', 'won', 'lost', 'revealed'].includes(round.status)
    && round.guesses.length <= limit
    && (round.status !== 'playing' || round.guesses.length < limit)
    && new Set(guessedIds).size === guessedIds.length
    && round.guesses.every(id => (id === null && view === 'song') || entries.some(entry => entry.id === id))
    && (view !== 'daily' || (saved.dailyDate === state.date && newDailyRound(entries, state.date)?.answerId === round.answerId));
  if (!isValid) {
    state.round = newRound(view, entries, published, state.date, round?.answerId);
  } else if (view === 'song') {
    const paths = songTrackPaths(published, round.answerId);
    const priorTracks = round.songTracks;
    const savedTracks = Array.isArray(priorTracks)
      ? (SONG_TRACK_ORDER as readonly Track[]).filter(track => priorTracks.includes(track)) : [];
    // Games with guesses keep their original stages when a pack adds more stems.
    const fallbackTracks = round.guesses.length || !paths ? ORIGINAL_SONG_TRACKS : Object.keys(paths);
    const songTracks = savedTracks.includes('drums') ? savedTracks : fallbackTracks as readonly Track[];
    const status = round.status === 'playing' && round.guesses.length >= songTracks.length ? 'lost' : round.status;
    state.round = status === 'playing' && !songTracks.every(track => paths?.[track])
      ? newRound(view, entries, published, state.date, round.answerId)
      : { answerId: round.answerId, guesses: round.guesses, status, songTracks };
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
      <TrackLadder activeTracks={tracks} ready={Boolean(paths)} />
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
  const boardEnd = useRef<HTMLDivElement>(null);
  const { round } = state;
  const answer = entries.find(entry => entry.id === round?.answerId);
  const songTracks = round?.songTracks ?? [];
  const limit = view === 'song' ? songTracks.length : 6;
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

  function guess(entry: Entry | null) {
    if (!round) return;
    const next = (entry ? submitGuess(round, entry.id, limit) : skipSongGuess(round, limit)) as Round;
    if (next === round) return;
    setState({ ...state, round: next });
    setAnimate(true);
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
    const entry = entries.find(item => item.id === id);
    const correct = id === answer?.id;
    if (view === 'song') {
      const heard = tracksAfterMisses(songTracks, index);
      const clueCells = entry && answer ? songClueCells(entry, songComparison(entry, answer)) : [];
      return {
        id: id ?? 'skip-' + index, name: entry ? entryName(entry) : '已跳过', correct,
        avatar: entry && <BandGlyph band={entry.band as BandTheme} />,
        cells: [
          { key: 'stage', text: heard.map(track => TRACKS[track]).join(' + ') },
          ...clueCells,
          ...(entry ? [{ key: 'outcome', text: '', tag: correct ? '猜对了' : '猜错了', level: correct ? 'correct' as const : 'wrong' as const }] : []),
        ],
      };
    }
    return {
      id: id!, name: entryName(entry), correct, avatar: <CharacterAvatar entry={entry!} size="sm" />,
      cells: characterClueCells(entry, characterComparison(entry!, answer!)),
    };
  });
  const stems = view === 'song' && round ? songTrackPaths(published, round.answerId) : null;
  const misses = round ? round.guesses.filter(id => id !== round.answerId).length : 0;
  const tracks = tracksAfterMisses(songTracks, misses) as Track[];
  const paths = stems && tracks.every(track => stems[track]) ? tracks.map(track => stems[track]) : null;

  const actions = <>
    {view !== 'daily' && <a href={'#' + view} className="btn btn-ghost btn-sm"
      aria-label={view === 'song' ? '返回曲池选择' : '返回角色题库选择'} title={view === 'song' ? '曲池' : '题库'}>
      <Layers3 size={16} aria-hidden="true" /><span className="btn-text">{view === 'song' ? '曲池' : '题库'}</span>
    </a>}
    {round && !gameOver && <button className="btn btn-ghost btn-sm btn-caution" type="button" aria-label="揭晓答案" title="揭晓答案" onClick={reveal}>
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
    : <GuessInputBar entries={entries} onPick={guess} usedIds={round.guesses.filter(id => id !== null)}
        onSkip={view === 'song' ? () => guess(null) : undefined}
        placeholder={view === 'song' ? '输入曲名' : '输入角色名或别名'} onFocusChange={setKeyboard}
        renderOption={entry => <>
          {view === 'song' ? <BandGlyph band={entry.band as BandTheme} /> : <CharacterAvatar entry={entry} size="sm" />}
          <span className="option-name">{entryName(entry)}</span>
          <span className="option-meta">{view === 'song' ? BAND_NAMES[entry.band] : entry.jp}</span>
        </>} />);
  const Icon = VIEW_ICONS[view];
  const result = gameOver && round ? RESULTS[round.status as Exclude<Round['status'], 'playing'>] : '';

  return <Page title={title} className={'game-page' + (keyboard ? ' keyboard-active' : '')}
    icon={<Icon size={18} aria-hidden="true" />}
    nav={nav} actions={actions} statusBar={statusBar} dock={dock}>
    {view === 'song' && <section className="song-stage" aria-label="听歌题目">
      <SongClip key={round?.answerId} paths={paths} tracks={tracks} settled={gameOver} />
    </section>}
    {gameOver && answer && <div className="result-banner" data-tone={round!.status === 'won' ? 'win' : 'lose'} aria-live="polite">
      {view === 'song' ? <BandGlyph band={answer.band as BandTheme} /> : <CharacterAvatar entry={answer} />}
      <div><strong>{result}</strong><span>答案：{entryName(answer)}</span></div>
      <button type="button" className="btn btn-ghost btn-sm" onClick={() => setOverlay(true)}>详情</button>
    </div>}
    {board.length ? <div className="game-board">
      <GuessBoard columns={view === 'song' ? SONG_COLUMNS : CHARACTER_COLUMNS} guesses={board} animateLatest={animate} />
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
      details={view === 'song' ? songAnswerDetails(answer) : characterAnswerDetails(answer)}
      onClose={() => setOverlay(false)}
      actions={<button className="btn btn-primary btn-block" type="button" onClick={() => restart()}>{next}</button>} />}
  </Page>;
}
