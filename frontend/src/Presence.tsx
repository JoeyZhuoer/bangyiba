import { X } from 'lucide-react';
import { useEffect, useId, useRef, useState } from 'react';
import { ensureGuestToken, guestHeaders, newGuestToken } from './guestSession';
import { GAME_MODE_LABELS, localPoolName, useI18n, type Messages } from './i18n';
import { sitePath } from './sitePath';
import { SONG_DIFFICULTY_LABELS } from './songDifficulty';
import type { QuizMode, SongDifficulty } from './types';
import './ui/presence.css';

const BROWSER_KEY = 'bangyiba.presence.v1';
const BROWSER_ID = /^[\da-f]{8}-[\da-f]{4}-4[\da-f]{3}-[89ab][\da-f]{3}-[\da-f]{12}$/i;
const HEARTBEAT_MS = 30_000;
const ROSTER_REFRESH_MS = 5_000;
const messages: Messages = {
  '在线 {count}': ['オンライン {count}', 'Online {count}'],
  '查看在线用户（{count}）': ['オンラインユーザーを表示（{count}）', 'View online users ({count})'],
  '在线用户': ['オンラインユーザー', 'Online Users'],
  '正在加载在线用户…': ['オンラインユーザーを読み込み中…', 'Loading online users…'],
  '无法加载在线用户。': ['オンラインユーザーを読み込めません。', 'Could not load online users.'],
  '暂无在线用户': ['オンラインユーザーはいません', 'No users online'],
  '在线': ['オンライン', 'Online'],
  '匹配中': ['マッチング中', 'Matchmaking'],
  '房间中': ['ルームで待機中', 'In Lobby'],
  '对局中': ['対戦中', 'In Match'],
  '单人游戏中': ['ソロプレイ中', 'Playing Solo'],
  '{count} 人': ['{count}人', '{count} players'],
  '{joined}/{count} 人': ['{joined}/{count}人', '{joined}/{count} players'],
};

const ACTIVITY_LABELS = {
  browsing: '在线',
  matching: '匹配中',
  waiting: '房间中',
  playing: '对局中',
  solo: '单人游戏中',
} as const;

type Identity = string | null | undefined;
type PresenceSnapshot = { online: number; canViewUsers: boolean };
type Activity = keyof typeof ACTIVITY_LABELS;
type ActivitySettings = {
  mode: QuizMode;
  bestOf: number;
  pool: string;
  playerCount: 2 | 3 | 4;
  difficulty?: SongDifficulty;
  joined?: number;
};
export type SoloActivity = { mode: 'character' | 'voice'; pool: string }
  | { mode: 'song'; pool: string; difficulty: SongDifficulty };
type OnlineUser = {
  id: string; username: string | null; status?: Activity; settings?: ActivitySettings | SoloActivity | null;
};
type Roster =
  | { phase: 'loading' | 'error' }
  | { phase: 'ready'; online: number; users: OnlineUser[] };

let fallbackBrowserId: string | undefined;

function readBrowserId() {
  try {
    const storedId = localStorage.getItem(BROWSER_KEY);
    if (storedId && BROWSER_ID.test(storedId)) return storedId.toLowerCase();

    const id = fallbackBrowserId ??= newGuestToken();
    localStorage.setItem(BROWSER_KEY, id);
    return id;
  } catch {
    return fallbackBrowserId ??= newGuestToken();
  }
}

function ensureBrowserId(signal: AbortSignal) {
  // A storage lock prevents two newly opened tabs assigning this browser different IDs.
  return navigator.locks
    ? navigator.locks.request(BROWSER_KEY, { signal }, readBrowserId).catch(error => {
        if (signal.aborted) throw error;
        return readBrowserId();
      })
    : readBrowserId();
}

function pollWhileVisible(interval: number, poll: (signal: AbortSignal) => Promise<void>, refreshOnFocus = false) {
  let request: AbortController | undefined;
  function refresh() {
    request?.abort();
    if (document.visibilityState !== 'visible') return;
    request = new AbortController();
    void poll(request.signal);
  }
  refresh();
  const timer = window.setInterval(refresh, interval);
  document.addEventListener('visibilitychange', refresh);
  if (refreshOnFocus) window.addEventListener('focus', refresh);
  return () => {
    request?.abort();
    window.clearInterval(timer);
    document.removeEventListener('visibilitychange', refresh);
    if (refreshOnFocus) window.removeEventListener('focus', refresh);
  };
}

function validCount(count: unknown): count is number {
  return typeof count === 'number' && Number.isSafeInteger(count) && count >= 0;
}

export function usePresence(identity: Identity, solo: SoloActivity | null) {
  const [current, setCurrent] = useState<{ identity: Identity; snapshot: PresenceSnapshot } | null>(null);
  useEffect(() => { setCurrent(null); }, [identity]);
  useEffect(() => {
    if (identity === undefined) return;

    return pollWhileVisible(HEARTBEAT_MS, async signal => {
      try {
        const browserId = await ensureBrowserId(signal);
        if (signal.aborted) return;
        const response = await fetch(sitePath('api/presence/heartbeat'), {
          method: 'POST',
          credentials: 'same-origin',
          cache: 'no-store',
          headers: { 'Content-Type': 'application/json', ...guestHeaders(identity === null ? ensureGuestToken() : null) },
          body: JSON.stringify({ browserId, solo }),
          signal,
        });
        if (!response.ok) throw new Error('Presence heartbeat failed');
        const { online, canViewUsers } = await response.json();
        if (!validCount(online) || typeof canViewUsers !== 'boolean') throw new Error('Invalid presence data');
        if (!signal.aborted) setCurrent({ identity, snapshot: { online, canViewUsers: identity !== null && canViewUsers } });
      } catch {
        if (!signal.aborted) setCurrent(null);
      }
    }, true);
  }, [identity, solo]);
  return current?.identity === identity ? current?.snapshot ?? null : null;
}

function PresenceLabel({ online }: { online: number }) {
  const { t, language } = useI18n(messages);
  const count = new Intl.NumberFormat(language).format(online);
  const full = t('在线 {count}', { count });
  return <>
    <span className="presence-dot" aria-hidden="true" />
    <span className="presence-full" aria-hidden="true">{full}</span>
    <span className="presence-compact" aria-hidden="true">{count}</span>
    <span className="sr-only">{full}</span>
  </>;
}

function PresenceDirectory({ online }: { online: number }) {
  const { t, language } = useI18n(messages);
  const dialog = useRef<HTMLDialogElement>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  const headingId = useId();
  const [open, setOpen] = useState(false);
  const [retry, setRetry] = useState(0);
  const [roster, setRoster] = useState<Roster>({ phase: 'loading' });

  useEffect(() => {
    if (!open) return;
    return pollWhileVisible(ROSTER_REFRESH_MS, async signal => {
      try {
        const response = await fetch(sitePath('api/presence/users'), {
          credentials: 'same-origin',
          cache: 'no-store',
          signal,
        });
        if (!response.ok) throw new Error('Presence roster request failed');
        const { online, users } = await response.json();
        if (!validCount(online) || !Array.isArray(users) || !users.every(user =>
          user && typeof user.id === 'string' && (typeof user.username === 'string' || user.username === null) &&
          (user.status === undefined || Object.hasOwn(ACTIVITY_LABELS, user.status))
        )) throw new Error('Invalid presence roster');
        if (!signal.aborted) setRoster({ phase: 'ready', online, users });
      } catch {
        if (!signal.aborted) setRoster({ phase: 'error' });
      }
    });
  }, [open, retry]);

  const numberFormat = new Intl.NumberFormat(language);
  return <>
    <button ref={trigger} type="button" className="btn btn-ghost btn-sm presence-badge"
      aria-haspopup="dialog" aria-label={t('查看在线用户（{count}）', { count: numberFormat.format(online) })}
      onClick={() => {
        setRoster({ phase: 'loading' });
        dialog.current?.showModal();
        setOpen(true);
      }}>
      <PresenceLabel online={online} />
    </button>
    <dialog ref={dialog} className="dialog presence-dialog" aria-labelledby={headingId}
      onClick={event => { if (event.target === event.currentTarget) dialog.current?.close(); }}
      onClose={() => {
        setOpen(false);
        trigger.current?.focus({ preventScroll: true });
      }}>
      <header className="dialog-header">
        <h2 id={headingId}>{t('在线用户')} <span className="presence-total">
          {numberFormat.format(roster.phase === 'ready' ? roster.online : online)}
        </span></h2>
        <form method="dialog">
          <button autoFocus type="submit" className="btn btn-ghost btn-sm btn-icon" aria-label={t('关闭')}>
            <X size={18} aria-hidden="true" />
          </button>
        </form>
      </header>
      <div className="dialog-body">
        {roster.phase === 'loading' && <p className="presence-message" role="status">{t('正在加载在线用户…')}</p>}
        {roster.phase === 'error' && <div className="presence-message">
          <p role="status">{t('无法加载在线用户。')}</p>
          <button type="button" className="btn btn-secondary btn-sm" onClick={() => {
            setRoster({ phase: 'loading' });
            setRetry(value => value + 1);
          }}>{t('重试')}</button>
        </div>}
        {roster.phase === 'ready' && (roster.users.length ? <ul className="presence-users">
          {roster.users.map(({ id, username, status = 'browsing', settings }) => {
            const details = settings && [
              t(GAME_MODE_LABELS[settings.mode]),
              ...('bestOf' in settings ? [
                `BO${settings.bestOf}`,
                settings.joined === undefined
                  ? t('{count} 人', { count: settings.playerCount })
                  : t('{joined}/{count} 人', { joined: settings.joined, count: settings.playerCount }),
              ] : []),
              localPoolName(settings.pool, settings.mode, language),
              'difficulty' in settings && settings.difficulty && t(SONG_DIFFICULTY_LABELS[settings.difficulty]),
            ].filter(Boolean).join(' · ');
            return <li key={id}>
              <div className="presence-user-heading">
                <strong>{username ?? t('游客')}</strong>
                <span className="badge presence-activity" data-status={status}>{t(ACTIVITY_LABELS[status])}</span>
              </div>
              {details && <span className="presence-settings">{details}</span>}
              <code dir="ltr">{id}</code>
            </li>;
          })}
        </ul> : <p className="presence-message">{t('暂无在线用户')}</p>)}
      </div>
    </dialog>
  </>;
}

export function PresenceBadge({ snapshot }: { snapshot: PresenceSnapshot | null }) {
  if (!snapshot) return null;
  return snapshot.canViewUsers
    ? <PresenceDirectory online={snapshot.online} />
    : <span className="presence-badge presence-badge-static"><PresenceLabel online={snapshot.online} /></span>;
}
