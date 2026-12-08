import { Trophy } from 'lucide-react';
import { useEffect, useState, type ReactNode } from 'react';
import { formatPercent, type ResultTotals } from './accountClient';
import { CharacterArt, type CardArt } from './BandArtwork';
import Page from './components/Page';
import { GAME_MODE_LABELS, useI18n, type Messages } from './i18n';
import type { QuizMode } from './types';
import { sitePath } from './sitePath';
import './ui/leaderboard.css';

type PlayFilter = 'all' | 'solo' | 'online';
type ModeFilter = 'all' | QuizMode;
type Leader = ResultTotals & { username: string };
const PLAY_FILTERS = [['all', '全部'], ['solo', '单人'], ['online', '联机']] as const;
const MODE_FILTERS = [['all', '全部'], ['character', GAME_MODE_LABELS.character], ['song', GAME_MODE_LABELS.song],
  ['voice', GAME_MODE_LABELS.voice]] as const;
const messages: Messages = {
  '全部': ['すべて', 'All'],
  '单人': ['ソロ', 'Solo'],
  '联机': ['オンライン', 'Online'],
  '猜角色': ['キャラ当て', 'Characters'],
  '猜声优': ['声優当て', 'Voice Actors'],
  '分轨猜曲': ['曲当て', 'Songs'],
  '正在加载排行榜…': ['ランキングを読み込み中…', 'Loading leaderboard…'],
  '排行榜加载失败。': ['ランキングを読み込めませんでした。', 'Could not load the leaderboard.'],
  '暂无排名': ['まだランキングがありません', 'No rankings yet'],
  '玩家排名': ['プレイヤー順位', 'Player Rankings'],
  '名次': ['順位', 'Rank'],
};

export default function Leaderboard({ nav, art, revision = 0 }: { nav?: ReactNode; art: CardArt | null; revision?: number }) {
  const { t, language } = useI18n(messages);
  const [play, setPlay] = useState<PlayFilter>('all');
  const [mode, setMode] = useState<ModeFilter>('all');
  const [retry, setRetry] = useState(0);
  const [result, setResult] = useState<{ key: string; leaders?: Leader[] }>();
  const key = `${play}:${mode}:${retry}:${revision}`;
  const current = result?.key === key ? result : undefined;

  useEffect(() => {
    const controller = new AbortController();
    const query = new URLSearchParams({ play, mode });
    async function load() {
      try {
        const response = await fetch(sitePath(`api/leaderboard?${query}`), { cache: 'no-store', signal: controller.signal });
        if (!response.ok) throw new Error('Leaderboard request failed');
        const { leaders }: { leaders: Leader[] } = await response.json();
        if (!controller.signal.aborted) setResult({ key, leaders });
      } catch {
        if (!controller.signal.aborted) setResult({ key });
      }
    }
    void load();
    return () => controller.abort();
  }, [key, play, mode]);

  return <Page title={t('排行榜')} icon={<Trophy size={18} aria-hidden="true" />} nav={nav}>
    <section className="stats-panel card" aria-label={t('排行榜')}>
      <div className="leaderboard-toolbar">
        {art && <CharacterArt key={art.id} art={art} className="leaderboard-art" />}
        <div className="leaderboard-filters">
          <div className="leaderboard-filter">
            <span className="leaderboard-filter-label" id="leaderboard-play-label">{t('赛制')}</span>
            <div className="segmented" role="group" aria-labelledby="leaderboard-play-label">
              {PLAY_FILTERS.map(([value, label]) => (
                <button key={value} type="button" aria-pressed={play === value} onClick={() => setPlay(value)}>{t(label)}</button>
              ))}
            </div>
          </div>
          <div className="leaderboard-filter">
            <span className="leaderboard-filter-label" id="leaderboard-mode-label">{t('玩法')}</span>
            <div className="segmented" role="group" aria-labelledby="leaderboard-mode-label">
              {MODE_FILTERS.map(([value, label]) => (
                <button key={value} type="button" aria-pressed={mode === value} onClick={() => setMode(value)}>{t(label)}</button>
              ))}
            </div>
          </div>
        </div>
      </div>
      {!current ? <p className="muted" role="status">{t('正在加载排行榜…')}</p> : !current.leaders ? (
        <p className="notice" role="alert">{t('排行榜加载失败。')}
          <button className="btn btn-secondary btn-sm" type="button" onClick={() => setRetry(count => count + 1)}>{t('重试')}</button>
        </p>
      ) : current.leaders.length === 0 ? <p className="muted" role="status">{t('暂无排名')}</p> : (
        <table className="stats-table leaderboard-table">
          <caption className="sr-only">{t('玩家排名')}</caption>
          <thead><tr><th scope="col">{t('名次')}</th><th scope="col">{t('玩家')}</th><th scope="col">{t('局数')}</th><th scope="col">{t('正确率')}</th><th scope="col">{t('胜率')}</th></tr></thead>
          <tbody>{current.leaders.map((entry, index) => <tr key={entry.username}>
            <td className="leader-rank">{index + 1}</td><th scope="row">{entry.username}</th><td>{entry.games}</td>
            <td>{formatPercent(entry.accuracy, language)}</td><td>{formatPercent(entry.winRate, language)}</td>
          </tr>)}</tbody>
        </table>
      )}
    </section>
  </Page>;
}
