import { History as HistoryIcon } from 'lucide-react';
import { useEffect, useState, type ReactNode } from 'react';
import type { Account } from './Account';
import Page from './components/Page';
import { useI18n, type Messages } from './i18n';
import { sitePath } from './sitePath';
import './ui/history.css';

type MatchRecord = {
  id: string;
  play: 'solo' | 'online';
  mode: 'character' | 'song';
  outcome: 'win' | 'loss' | 'draw';
  guesses: number;
  correct: number;
  completedAt: number;
};

type HistoryResponse = { request: number } & (
  { status: 'loaded'; records: MatchRecord[] } | { status: 'sign-in' } | { status: 'error' }
);

const MODES = { character: '猜角色', song: '分轨猜曲' } as const;
const PLAY_TYPES = { solo: '单人', online: '联机' } as const;
const OUTCOMES = { win: '胜利', loss: '失败', draw: '平局' } as const;
const LOCALES = { zh: 'zh-CN', ja: 'ja-JP', en: 'en-US' };
const messages: Messages = {
  '历史': ['履歴', 'History'],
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
  '登录后查看对局记录。': ['ログインすると対戦履歴を表示できます。', 'Sign in to see your game history.'],
  '正在加载对局记录…': ['履歴を読み込み中…', 'Loading game history…'],
  '加载对局记录失败。': ['履歴を読み込めませんでした。', 'Could not load your game history.'],
  '暂无对局记录': ['対戦履歴はありません', 'No games yet'],
};

function SignIn() {
  const { t } = useI18n(messages);
  return <div className="history-sign-in">
    <p>{t('登录后查看对局记录。')}</p>
    <a href="#account" className="btn btn-primary">{t('登录')}</a>
  </div>;
}

function HistoryResults() {
  const { t, language } = useI18n(messages);
  const [request, setRequest] = useState(0);
  const [result, setResult] = useState<HistoryResponse>();
  const current = result?.request === request ? result : undefined;

  useEffect(() => {
    const controller = new AbortController();
    async function load() {
      try {
        const response = await fetch(sitePath('api/account/history'), {
          cache: 'no-store', credentials: 'same-origin', signal: controller.signal,
        });
        if (response.status === 401) {
          if (!controller.signal.aborted) setResult({ request, status: 'sign-in' });
          return;
        }
        if (!response.ok) throw new Error('History request failed');
        const { records }: { records: MatchRecord[] } = await response.json();
        if (!controller.signal.aborted) setResult({ request, status: 'loaded', records });
      } catch {
        if (!controller.signal.aborted) setResult({ request, status: 'error' });
      }
    }
    void load();
    return () => controller.abort();
  }, [request]);

  if (!current) return <p className="muted" role="status">{t('正在加载对局记录…')}</p>;
  if (current.status === 'sign-in') return <SignIn />;
  if (current.status === 'error') return <p className="notice" role="alert">{t('加载对局记录失败。')}
    <button className="btn btn-secondary btn-sm" type="button" onClick={() => setRequest(value => value + 1)}>{t('重试')}</button>
  </p>;
  if (current.records.length === 0) return <p className="muted" role="status">{t('暂无对局记录')}</p>;

  const dateFormat = new Intl.DateTimeFormat(LOCALES[language], { year: 'numeric', month: '2-digit', day: '2-digit' });
  const timeFormat = new Intl.DateTimeFormat(LOCALES[language], { hour: '2-digit', minute: '2-digit' });

  return <table className="stats-table history-table" aria-label={t('历史')}>
    <thead><tr><th scope="col">{t('玩法')}</th><th scope="col">{t('结果')}</th>
      <th scope="col" aria-label={t('猜中 / 提交')}>{t('猜中')}</th><th scope="col">{t('时间')}</th></tr></thead>
    <tbody>{current.records.map(record => <tr key={`${record.play}/${record.id}`}>
      <th scope="row">{t(MODES[record.mode])}<span className="history-subline">{t(PLAY_TYPES[record.play])}</span></th>
      <td className="history-result" data-outcome={record.outcome}>{t(OUTCOMES[record.outcome])}</td>
      <td className="history-guesses">{record.correct} / {record.guesses}</td>
      <td><time dateTime={new Date(record.completedAt).toISOString()}>
        {dateFormat.format(record.completedAt)}<span className="history-subline">{timeFormat.format(record.completedAt)}</span>
      </time></td>
    </tr>)}</tbody>
  </table>;
}

export default function HistoryPage({ nav, account }: { nav?: ReactNode; account: Account | null }) {
  const { t } = useI18n(messages);
  return <Page title={t('历史')} icon={<HistoryIcon size={18} aria-hidden="true" />} nav={nav}>
    <section className="stats-panel card history-panel" aria-label={t('历史')}>
      {account ? <HistoryResults key={account.id} /> : <SignIn />}
    </section>
  </Page>;
}
