import { Search, Shuffle, Swords, UsersRound, X } from 'lucide-react';
import { useEffect, useId, useRef, useState, type ReactNode } from 'react';
import ModalPortal from './components/ModalPortal';
import { ensureGuestToken, guestHeaders, newGuestToken } from './guestSession';
import { GAME_MODE_LABELS, localPoolName, useI18n, type Messages } from './i18n';
import { sitePath } from './sitePath';
import { SocialRequestError, socialRequest, type FriendLists, type FriendPerson, type Relationship } from './socialClient';
import { SONG_DIFFICULTY_LABELS } from './songDifficulty';
import type { QuizMode, SongDifficulty } from './types';
import './ui/social.css';

const FRIENDS_REFRESH_MS = 25_000;
const INVITES_REFRESH_MS = 6_000;
const MATCH_OFFERS_REFRESH_MS = 5_000;
const SEARCH_DELAY_MS = 275;
const ROOM_CODE = /^[2-9A-HJ-NP-Z]{6}$/;
const messages: Messages = {
  '好友': ['フレンド', 'Friends'],
  '搜索用户名': ['ユーザー名を検索', 'Search usernames'],
  '搜索结果': ['検索結果', 'Search Results'],
  '正在搜索…': ['検索中…', 'Searching…'],
  '没有找到用户': ['ユーザーが見つかりません', 'No matching users'],
  '搜索失败，请重试。': ['検索できませんでした。もう一度お試しください。', 'Could not search. Try again.'],
  '正在加载好友…': ['フレンドを読み込み中…', 'Loading friends…'],
  '无法加载好友。': ['フレンドを読み込めませんでした。', 'Could not load friends.'],
  '暂无好友': ['フレンドはいません', 'No friends yet'],
  '收到的申请': ['受信した申請', 'Incoming Requests'],
  '已发出的申请': ['送信した申請', 'Sent Requests'],
  '添加': ['追加', 'Add'],
  '接受': ['承認', 'Accept'],
  '拒绝': ['拒否', 'Decline'],
  '已发送': ['送信済み', 'Sent'],
  '已是好友': ['フレンド済み', 'Friends'],
  '在线': ['オンライン', 'Online'],
  '离线': ['オフライン', 'Offline'],
  '操作失败，请重试。': ['操作に失敗しました。もう一度お試しください。', 'Could not complete this action. Try again.'],
  '好友申请已在等待处理。': ['フレンド申請はすでに保留中です。', 'A request is already pending.'],
  '已达到操作上限，请稍后再试。': ['操作回数の上限に達しました。時間をおいてお試しください。', 'Too many requests. Try again later.'],
  '登录已过期，请重新登录。': ['ログインの有効期限が切れました。ログインし直してください。', 'Your session expired. Sign in again.'],
  '找不到该用户。': ['このユーザーが見つかりません。', 'This user could not be found.'],
  '这条好友申请已失效。': ['このフレンド申請は受け付けられません。', 'This friend request is no longer available.'],
  '对战邀请': ['対戦への招待', 'Room Invitations'],
  '联机通知': ['オンライン対戦の通知', 'Online Play Notifications'],
  '{username} 邀请你加入对战': ['{username}さんから対戦に招待されました', '{username} invited you to play'],
  '随机匹配': ['ランダムマッチ', 'Random Match'],
  '加入匹配': ['マッチングに参加', 'Join Matchmaking'],
  '{waiting}/{capacity} 人': ['{waiting}/{capacity}人', '{waiting}/{capacity} players'],
  '加入': ['参加', 'Join'],
  '忽略': ['無視', 'Ignore'],
  '邀请已失效。': ['招待の有効期限が切れました。', 'This invitation is no longer available.'],
  '房间已满。': ['ルームは満員です。', 'The room is full.'],
  '请先退出当前房间。': ['先に現在のルームから退出してください。', 'Leave your current room before joining.'],
};
const errors: Record<string, string> = {
  unauthorized: '登录已过期，请重新登录。',
  not_signed_in: '登录已过期，请重新登录。',
  rate_limited: '已达到操作上限，请稍后再试。',
  friend_request_pending: '好友申请已在等待处理。',
  request_pending: '好友申请已在等待处理。',
  account_not_found: '找不到该用户。',
  friend_request_not_found: '这条好友申请已失效。',
  invitation_unavailable: '邀请已失效。',
  invite_unavailable: '邀请已失效。',
  invite_not_found: '邀请已失效。',
  room_not_found: '邀请已失效。',
  room_full: '房间已满。',
  active_room: '请先退出当前房间。',
};

type SearchUser = FriendPerson & { relationship: Relationship };
type SearchState = { term: string; users: SearchUser[] } | { term: string; failed: true };
type Invitation = { id: string; roomCode: string; from: FriendPerson; expiresAt: number };
type MatchOffer = {
  matchKey: string;
  openedAt: number;
  waiting: number;
  settings: { mode: QuizMode; bestOf: number; pool: string; playerCount: number; difficulty?: SongDifficulty };
};
type FriendAction = 'request' | 'accept' | 'decline';

function pollWhileVisible(interval: number, poll: (signal: AbortSignal) => Promise<void>) {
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
  return () => {
    request?.abort();
    window.clearInterval(timer);
    document.removeEventListener('visibilitychange', refresh);
  };
}

function errorLabel(error: unknown) {
  return (error instanceof SocialRequestError && errors[error.code]) || '操作失败，请重试。';
}

function FriendRow({ person, actions }: { person: FriendPerson; actions?: ReactNode }) {
  return <li className="social-person">
    <span className="social-username">{person.username}</span>
    {actions && <div className="social-actions">{actions}</div>}
  </li>;
}

function FriendsPanel() {
  const { t } = useI18n(messages);
  const [lists, setLists] = useState<FriendLists | null>(null);
  const [listFailed, setListFailed] = useState(false);
  const [revision, setRevision] = useState(0);
  const [searchRevision, setSearchRevision] = useState(0);
  const [query, setQuery] = useState('');
  const [search, setSearch] = useState<SearchState | null>(null);
  const [busy, setBusy] = useState(false);
  const [actionError, setActionError] = useState('');
  const mutation = useRef<AbortController | null>(null);
  const searchId = useId();
  const term = query.trim();
  const searchResult = search?.term === term ? search : null;

  useEffect(() => pollWhileVisible(FRIENDS_REFRESH_MS, async signal => {
    try {
      const result = await socialRequest<FriendLists>('friends', { signal });
      if (!signal.aborted) {
        setLists(result);
        setListFailed(false);
      }
    } catch {
      if (!signal.aborted) setListFailed(true);
    }
  }), [revision]);

  useEffect(() => {
    if (term.length < 2) return;
    const request = new AbortController();
    const { signal } = request;
    async function load() {
      try {
        const { users } = await socialRequest<{ users: SearchUser[] }>('search', { signal, query: { q: term } });
        if (!signal.aborted) setSearch({ term, users });
      } catch {
        if (!signal.aborted) setSearch({ term, failed: true });
      }
    }
    const timer = window.setTimeout(() => void load(), SEARCH_DELAY_MS);
    return () => {
      window.clearTimeout(timer);
      request.abort();
    };
  }, [term, searchRevision]);

  useEffect(() => () => mutation.current?.abort(), []);

  async function changeFriend(accountId: string, action: FriendAction) {
    if (mutation.current) return;
    const request = new AbortController();
    mutation.current = request;
    const { signal } = request;
    setBusy(true);
    setActionError('');
    try {
      const isRequest = action === 'request';
      const { relationship } = await socialRequest<{ relationship: Relationship }>(isRequest ? 'request' : 'respond', {
        method: 'POST', signal, body: isRequest ? { accountId } : { accountId, accept: action === 'accept' },
      });
      if (signal.aborted) return;
      setSearch(current => current && 'users' in current
        ? { ...current, users: current.users.map(user => user.id === accountId ? { ...user, relationship } : user) }
        : current);
      setRevision(value => value + 1);
      setSearchRevision(value => value + 1);
    } catch (error) {
      if (!signal.aborted) setActionError(errorLabel(error));
    } finally {
      mutation.current = null;
      if (!signal.aborted) setBusy(false);
    }
  }

  function requestButtons(person: FriendPerson) {
    return <>
      <button type="button" className="btn btn-primary btn-sm" disabled={busy}
        onClick={() => void changeFriend(person.id, 'accept')}>{t('接受')}</button>
      <button type="button" className="btn btn-secondary btn-sm" disabled={busy}
        onClick={() => void changeFriend(person.id, 'decline')}>{t('拒绝')}</button>
    </>;
  }

  function searchAction(person: SearchUser) {
    switch (person.relationship) {
      case 'friend': return <span className="social-state">{t('已是好友')}</span>;
      case 'outgoing': return <span className="social-state">{t('已发送')}</span>;
      case 'incoming': return requestButtons(person);
      case 'none': return <button type="button" className="btn btn-primary btn-sm" disabled={busy}
        onClick={() => void changeFriend(person.id, 'request')}>{t('添加')}</button>;
    }
  }

  function pendingList(label: string, people: FriendPerson[], canRespond: boolean) {
    if (!people.length) return null;
    return <section className="social-group">
      <h3>{t(label)}</h3>
      <ul className="social-list">
        {people.map(person => <FriendRow key={person.id} person={person}
          actions={canRespond ? requestButtons(person) : undefined} />)}
      </ul>
    </section>;
  }

  return <>
    <label className="social-search" htmlFor={searchId}>
      <span className="sr-only">{t('搜索用户名')}</span>
      <Search size={17} aria-hidden="true" />
      <input className="input" id={searchId} type="search" autoComplete="off" spellCheck={false}
        maxLength={24} placeholder={t('搜索用户名')} value={query}
        onChange={event => {
          setQuery(event.currentTarget.value);
          setSearch(null);
          setActionError('');
        }} />
    </label>
    {actionError && <p className="social-error" role="status">{t(actionError)}</p>}
    {term.length >= 2 && <section className="social-group" aria-label={t('搜索结果')}>
      {!searchResult && <p className="social-state" role="status">{t('正在搜索…')}</p>}
      {searchResult && ('failed' in searchResult
        ? <div className="social-failure">
          <p className="social-error" role="status">{t('搜索失败，请重试。')}</p>
          <button type="button" className="btn btn-secondary btn-sm" onClick={() => {
            setSearch(null);
            setSearchRevision(value => value + 1);
          }}>{t('重试')}</button>
        </div>
        : searchResult.users.length
          ? <ul className="social-list">{searchResult.users.map(person =>
              <FriendRow key={person.id} person={person} actions={searchAction(person)} />)}</ul>
          : <p className="social-state" role="status">{t('没有找到用户')}</p>)}
    </section>}
    {listFailed && <div className="social-failure">
      <p className="social-error" role="status">{t('无法加载好友。')}</p>
      <button className="btn btn-secondary btn-sm" type="button" onClick={() => {
        setListFailed(false);
        setRevision(value => value + 1);
      }}>{t('重试')}</button>
    </div>}
    {!listFailed && !lists && <p className="social-state" role="status">{t('正在加载好友…')}</p>}
    {lists && <>
      <section className="social-group" aria-label={t('好友')}>
        {lists.friends.length ? <ul className="social-list">
          {lists.friends.map(person => <FriendRow key={person.id} person={person} actions={
            <span className="social-state social-online" data-online={person.online || undefined}>{t(person.online ? '在线' : '离线')}</span>
          } />)}
        </ul> : <p className="social-state">{t('暂无好友')}</p>}
      </section>
      {pendingList('收到的申请', lists.incoming, true)}
      {pendingList('已发出的申请', lists.outgoing, false)}
    </>}
  </>;
}

function FriendsControl() {
  const { t } = useI18n(messages);
  const modal = useRef<HTMLDialogElement>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  const titleId = useId();
  const [open, setOpen] = useState(false);
  return <>
    <button ref={trigger} type="button" className="btn btn-ghost btn-sm friends-toggle"
      aria-label={t('好友')} aria-haspopup="dialog" onClick={() => {
        modal.current?.showModal();
        setOpen(true);
      }}>
      <UsersRound size={16} aria-hidden="true" />
      <span className="btn-text">{t('好友')}</span>
    </button>
    <ModalPortal>
      <dialog ref={modal} className="dialog friends-dialog" aria-labelledby={titleId}
        onClick={event => { if (event.target === event.currentTarget) modal.current?.close(); }}
        onClose={() => {
          setOpen(false);
          trigger.current?.focus({ preventScroll: true });
        }}>
        <header className="dialog-header">
          <h2 id={titleId}>{t('好友')}</h2>
          <form method="dialog">
            <button type="submit" className="btn btn-ghost btn-sm btn-icon" aria-label={t('关闭')}>
              <X size={18} aria-hidden="true" />
            </button>
          </form>
        </header>
        <div className="dialog-body">{open && <FriendsPanel />}</div>
      </dialog>
    </ModalPortal>
  </>;
}

function sendToOnline(parameter: 'room' | 'match', value: string) {
  const target = new URL(sitePath(''), window.location.href);
  target.searchParams.set(parameter, value);
  target.hash = 'online';
  window.location.assign(target.href);
}

function offerId(offer: MatchOffer) {
  return `${offer.matchKey}:${offer.openedAt}`;
}

type OnlineNoticeProps = { accountId: string | null; inRoom: boolean };

function OnlineNoticeInbox({ accountId, inRoom }: OnlineNoticeProps) {
  const { t, language } = useI18n(messages);
  const [invitations, setInvitations] = useState<Invitation[]>([]);
  const [offers, setOffers] = useState<MatchOffer[]>([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<{ id: string; label: string } | null>(null);
  const handled = useRef(new Set<string>());
  const dismissedOffers = useRef(new Set<string>());
  const mutation = useRef<AbortController | null>(null);

  useEffect(() => {
    if (accountId === null) return;
    return pollWhileVisible(INVITES_REFRESH_MS, async signal => {
      try {
        const result = await socialRequest<{ invitations: Invitation[] }>('invitations', { signal });
        if (!signal.aborted) setInvitations(result.invitations.filter(invite => !handled.current.has(invite.id)));
      } catch (error) {
        if (!signal.aborted && error instanceof SocialRequestError && [401, 403].includes(error.status)) setInvitations([]);
      }
    });
  }, [accountId]);

  useEffect(() => {
    if (inRoom) {
      setOffers([]);
      return;
    }
    const guestToken = accountId === null ? ensureGuestToken() ?? newGuestToken() : null;
    return pollWhileVisible(MATCH_OFFERS_REFRESH_MS, async signal => {
      try {
        const response = await fetch(sitePath('api/online/queue-offers'), {
          cache: 'no-store', signal, headers: guestHeaders(guestToken),
        });
        if (!response.ok) throw new Error('Match offers unavailable');
        const result: { offers: MatchOffer[] } = await response.json();
        if (!signal.aborted) setOffers(result.offers.filter(offer => !dismissedOffers.current.has(offerId(offer))));
      } catch {
        if (!signal.aborted) setOffers([]);
      }
    });
  }, [accountId, inRoom]);

  useEffect(() => () => mutation.current?.abort(), []);

  async function respond(inviteId: string, accept: boolean) {
    if (mutation.current) return;
    const request = new AbortController();
    mutation.current = request;
    const { signal } = request;
    setBusy(true);
    setError(null);
    try {
      const { roomCode } = await socialRequest<{ roomCode: string | null }>('invitation-response', {
        method: 'POST', body: { inviteId, accept }, signal,
      });
      if (signal.aborted) return;
      if (accept && (!roomCode || !ROOM_CODE.test(roomCode))) throw new SocialRequestError(409, 'invitation_unavailable');
      handled.current.add(inviteId);
      setInvitations(current => current.filter(invite => invite.id !== inviteId));
      if (accept && roomCode) sendToOnline('room', roomCode);
    } catch (error) {
      if (!signal.aborted) setError({ id: inviteId, label: errorLabel(error) });
    } finally {
      mutation.current = null;
      if (!signal.aborted) setBusy(false);
    }
  }

  const visibleOffers = inRoom ? [] : offers;
  if (!invitations.length && !visibleOffers.length) return null;
  return <ModalPortal>
    <section className="social-toasts" aria-label={t(visibleOffers.length ? '联机通知' : '对战邀请')}>
      {invitations.map(invite => <article key={`invite:${invite.id}`} className="social-toast">
        <Swords size={18} aria-hidden="true" />
        <div className="social-toast-content">
          <p role="status">{t('{username} 邀请你加入对战', { username: invite.from.username })}</p>
          {error?.id === invite.id && <p className="social-error" role="status">{t(error.label)}</p>}
          <div className="social-actions">
            <button type="button" className="btn btn-primary btn-sm" disabled={busy}
              onClick={() => void respond(invite.id, true)}>{t('加入')}</button>
            <button type="button" className="btn btn-ghost btn-sm" disabled={busy}
              onClick={() => void respond(invite.id, false)}>{t('忽略')}</button>
          </div>
        </div>
      </article>)}
      {visibleOffers.slice(0, 3).map(offer => {
        const { mode, bestOf, pool, playerCount, difficulty } = offer.settings;
        const id = offerId(offer);
        const details = [
          t(GAME_MODE_LABELS[mode]),
          localPoolName(pool, mode, language),
          `BO${bestOf}`,
          ...(difficulty ? [t(SONG_DIFFICULTY_LABELS[difficulty])] : []),
          t('{waiting}/{capacity} 人', { waiting: offer.waiting, capacity: playerCount }),
        ].join(' · ');
        return <article key={`match:${id}`} className="social-toast match-offer-toast">
          <Shuffle size={18} aria-hidden="true" />
          <div className="social-toast-content">
            <p role="status">{t('随机匹配')}</p>
            <p className="social-toast-details">{details}</p>
            <div className="social-actions">
              <button type="button" className="btn btn-primary btn-sm" disabled={busy}
                onClick={() => sendToOnline('match', offer.matchKey)}>{t('加入匹配')}</button>
              <button type="button" className="btn btn-ghost btn-sm" onClick={() => {
                dismissedOffers.current.add(id);
                setOffers(current => current.filter(item => offerId(item) !== id));
              }}>{t('忽略')}</button>
            </div>
          </div>
        </article>;
      })}
    </section>
  </ModalPortal>;
}

export function FriendsBadge({ accountId }: { accountId: string }) {
  return <FriendsControl key={accountId} />;
}

export function InviteToasts({ accountId, inRoom = false }: { accountId: string | null; inRoom?: boolean }) {
  return <OnlineNoticeInbox key={accountId ?? 'guest'} accountId={accountId} inRoom={inRoom} />;
}
