import { ArrowLeft, History as HistoryIcon } from 'lucide-react';
import { useEffect, useRef, useState, type ReactNode } from 'react';
import type { Account } from './accountClient';
import { loadCharacters, loadSongNames, loadVoiceActors, useCatalogData } from './catalog';
import VoiceAvatar from './components/VoiceAvatar';
import Page from './components/Page';
import { GAME_MODE_LABELS, localEntryName, useI18n, type Language, type Messages } from './i18n';
import type { QuizMode } from './types';
import { sitePath } from './sitePath';
import './ui/history.css';

export type HistoryTarget = { play: 'solo' | 'online'; id: string };

type MatchRecord = HistoryTarget & {
  mode: QuizMode;
  outcome: 'win' | 'loss' | 'draw';
  guesses: number;
  correct: number;
  completedAt: number;
};

type MatchDetail = {
  bestOf?: number;
  players: { name: string | null; self: boolean; score: number | null; forfeited?: boolean }[];
  rounds: { number: number; answerId: string | null; winner: number | null; guesses: (string | null)[][] }[];
};

type DetailResponse = { record: MatchRecord; detail: MatchDetail | null };
type HistoryResponse<T> = { path: string; request: number } & (
  { status: 'loaded'; data: T } | { status: 'sign-in' | 'missing' | 'error' }
);

const modeCatalogs = { character: loadCharacters, song: loadSongNames, voice: loadVoiceActors };
const PLAY_TYPES = { solo: '单人', online: '联机' } as const;
const OUTCOMES = { win: '胜利', loss: '失败', draw: '平局' } as const;
const LOCALES = { zh: 'zh-CN', ja: 'ja-JP', en: 'en-US' } as const;
const messages: Messages = {
  '历史': ['履歴', 'History'],
  '对局详情': ['対戦の詳細', 'Game Details'],
  '返回历史': ['履歴に戻る', 'Back to History'],
  '猜角色': ['キャラ当て', 'Characters'],
  '分轨猜曲': ['曲当て', 'Songs'],
  '单人': ['ソロ', 'Solo'],
  '联机': ['オンライン', 'Online'],
  '胜利': ['勝利', 'Win'],
  '失败': ['敗北', 'Loss'],
  '平局': ['引き分け', 'Draw'],
  '猜中': ['正解', 'Correct'],
  '猜中 / 提交': ['正解 / 回答', 'Correct / Guesses'],
  '时间': ['日時', 'Date'],
  '最终比分': ['最終スコア', 'Final Score'],
  '游客 {number}': ['ゲスト {number}', 'Guest {number}'],
  '{name}（你）': ['{name}（あなた）', '{name} (You)'],
  '已退出': ['退出済み', 'Left'],
  '第 {number} 局': ['第 {number} ラウンド', 'Round {number}'],
  '{name} 获胜': ['{name} の勝ち', '{name} won'],
  '无猜测记录': ['回答なし', 'No guesses'],
  '此对局只保留了结果。': ['この対戦は結果のみ記録されています。', 'Only the result was saved for this game.'],
  '找不到这场对局。': ['この対戦は見つかりませんでした。', 'Game not found.'],
  '登录后查看对局记录。': ['ログインすると対戦履歴を表示できます。', 'Sign in to see your game history.'],
  '正在加载对局记录…': ['履歴を読み込み中…', 'Loading game history…'],
  '加载对局记录失败。': ['履歴を読み込めませんでした。', 'Could not load your game history.'],
  '暂无对局记录': ['対戦履歴はありません', 'No games yet'],
};

function SignIn() {
  const { t } = useI18n(messages);
  return <div className="history-sign-in stage-enter">
    <p>{t('登录后查看对局记录。')}</p>
    <a href="#account" className="btn btn-primary">{t('登录')}</a>
  </div>;
}

function HistoryRequest<T>({ path, detail, revision, children }: {
  path: string; detail?: boolean; revision: number; children: (data: T) => ReactNode;
}) {
  const { t } = useI18n(messages);
  const [request, setRequest] = useState(0);
  const [result, setResult] = useState<HistoryResponse<T>>();
  const current = result?.path === path && result.request === request ? result : undefined;

  useEffect(() => {
    const controller = new AbortController();
    async function load() {
      try {
        const response = await fetch(sitePath(path), {
          cache: 'no-store', credentials: 'same-origin', signal: controller.signal,
        });
        if (response.status === 401 || (detail && response.status === 404)) {
          if (!controller.signal.aborted) setResult({
            path, request, status: response.status === 401 ? 'sign-in' : 'missing',
          });
          return;
        }
        if (!response.ok) throw new Error('History request failed');
        const data: T = await response.json();
        if (!controller.signal.aborted) setResult({ path, request, status: 'loaded', data });
      } catch {
        if (!controller.signal.aborted) setResult({ path, request, status: 'error' });
      }
    }
    void load();
    return () => controller.abort();
  }, [detail, path, request, revision]);

  if (!current) return <p className="muted" role="status">{t('正在加载对局记录…')}</p>;
  if (current.status === 'sign-in') return <SignIn />;
  if (current.status === 'missing') return <p className="muted" role="status">{t('找不到这场对局。')}</p>;
  if (current.status === 'loaded') return <div className="history-data stage-enter">{children(current.data)}</div>;
  return <p className="notice" role="alert">{t('加载对局记录失败。')}
    <button className="btn btn-secondary btn-sm" type="button" onClick={() => setRequest(value => value + 1)}>{t('重试')}</button>
  </p>;
}

function dateFormats(language: Language) {
  return {
    day: new Intl.DateTimeFormat(LOCALES[language], { year: 'numeric', month: '2-digit', day: '2-digit' }),
    clock: new Intl.DateTimeFormat(LOCALES[language], { hour: '2-digit', minute: '2-digit' }),
  };
}

function RecordTime({ value, formats }: { value: number; formats: ReturnType<typeof dateFormats> }) {
  return <time dateTime={new Date(value).toISOString()}>
    {formats.day.format(value)}<span className="history-subline">{formats.clock.format(value)}</span>
  </time>;
}

function HistoryResults({ records }: { records: MatchRecord[] }) {
  const { t, language } = useI18n(messages);
  if (records.length === 0) return <p className="muted" role="status">{t('暂无对局记录')}</p>;
  const formats = dateFormats(language);

  return <table className="stats-table history-table" aria-label={t('历史')}>
    <thead><tr><th scope="col">{t('玩法')}</th><th scope="col">{t('结果')}</th>
      <th scope="col" aria-label={t('猜中 / 提交')}>{t('猜中')}</th><th scope="col">{t('时间')}</th></tr></thead>
    <tbody>{records.map(record => <tr key={record.play + '/' + record.id}>
      <th scope="row">
        <a className="history-entry-link" href={'#history/' + record.play + '/' + encodeURIComponent(record.id)}>
          {t(GAME_MODE_LABELS[record.mode])}<span className="history-subline">{t(PLAY_TYPES[record.play])}</span>
        </a>
      </th>
      <td className="history-result" data-outcome={record.outcome}>{t(OUTCOMES[record.outcome])}</td>
      <td className="history-guesses">{record.correct} / {record.guesses}</td>
      <td><RecordTime value={record.completedAt} formats={formats} /></td>
    </tr>)}</tbody>
  </table>;
}

function HistoryGame({ record, detail }: DetailResponse) {
  const { t, language } = useI18n(messages);
  const formats = dateFormats(language);
  const online = record.play === 'online';
  const { data: entries } = useCatalogData(!!detail, modeCatalogs[record.mode]);
  const byId = new Map(entries?.map(entry => [entry.id, entry]));
  const names = detail?.players.map((player, index) => {
    const name = player.name?.trim();
    if (player.self) return name ? t('{name}（你）', { name }) : t('你');
    return name || t('游客 {number}', { number: index + 1 });
  }) ?? [];
  const title = (entryId: string) => {
    const entry = byId.get(entryId);
    const name = localEntryName(entry, language) || entryId;
    return record.mode === 'voice' && entry
      ? <span className="history-voice-name"><VoiceAvatar entry={entry} size="sm" />{name}</span>
      : name;
  };

  return <>
    <div className="history-detail-summary">
      <div>
        <h2>{t(GAME_MODE_LABELS[record.mode])}</h2>
        <span className="history-subline">
          {t(PLAY_TYPES[record.play])}{detail?.bestOf && <> · BO{detail.bestOf}</>}
        </span>
      </div>
      <div>
        <span className="history-result" data-outcome={record.outcome}>{t(OUTCOMES[record.outcome])}</span>
        <span className="history-subline" aria-label={t('猜中 / 提交')}>{record.correct} / {record.guesses}</span>
      </div>
      <RecordTime value={record.completedAt} formats={formats} />
    </div>
    {detail ? <>
      {online && <section className="history-scoreboard" aria-label={t('最终比分')}>
        <h3>{t('最终比分')}</h3>
        <ul>
          {detail.players.map((player, index) => <li key={index} data-self={player.self || undefined}>
            <div><strong>{names[index]}</strong>{player.forfeited && <span className="history-subline">{t('已退出')}</span>}</div>
            <span>{player.score ?? '—'}</span>
          </li>)}
        </ul>
      </section>}
      {detail.rounds.map(round => <section className="history-round" key={round.number}>
        <header className="history-round-header">
          <h3>{t('第 {number} 局', { number: round.number })}</h3>
          <span>{t('答案')}{' · '}<strong>{round.answerId === null ? t('未知') : title(round.answerId)}</strong></span>
          {online && <span className="muted">{round.winner === null ? t('平局') : t('{name} 获胜', { name: names[round.winner] })}</span>}
        </header>
        <div className="history-round-players" data-solo={!online || undefined}>
          {detail.players.map((player, playerIndex) => {
            const picks = round.guesses[playerIndex] ?? [];
            return <div className="history-round-player" key={playerIndex}>
              <h4>{online ? names[playerIndex] : t('猜测记录')}</h4>
              {picks.length > 0 ? <ol>
                {picks.map((guess, attempt) => <li key={attempt} data-skipped={guess === null || undefined}>
                  {guess === null ? t('已跳过') : title(guess)}
                </li>)}
              </ol> : <p className="muted">{t('无猜测记录')}</p>}
            </div>;
          })}
        </div>
      </section>)}
    </> : <p className="muted">{t('此对局只保留了结果。')}</p>}
  </>;
}

export default function HistoryPage({ nav, account, target, revision }: {
  nav?: ReactNode; account: Account | null; target?: HistoryTarget; revision: number;
}) {
  const { t } = useI18n(messages);
  const panel = useRef<HTMLElement>(null);
  useEffect(() => {
    if (target) panel.current?.focus({ preventScroll: true });
  }, [target]);
  const heading = t(target ? '对局详情' : '历史');
  const back = target && <a href="#history" className="btn btn-ghost btn-sm" aria-label={t('返回历史')}>
    <ArrowLeft size={16} aria-hidden="true" /><span className="btn-text">{t('返回历史')}</span>
  </a>;

  return <Page title={heading} icon={<HistoryIcon size={18} aria-hidden="true" />} actions={back} nav={nav} animate={false}>
    <section ref={panel} tabIndex={target ? -1 : undefined} className="stats-panel card history-panel" aria-label={heading}>
      {!account ? <SignIn /> : target ? (
        <HistoryRequest<DetailResponse> path={'api/account/history-detail?' + new URLSearchParams(target)} detail revision={revision}>
          {data => <HistoryGame key={data.record.mode} {...data} />}
        </HistoryRequest>
      ) : (
        <HistoryRequest<{ records: MatchRecord[] }> path="api/account/history" revision={revision}>
          {data => <HistoryResults records={data.records} />}
        </HistoryRequest>
      )}
    </section>
  </Page>;
}
