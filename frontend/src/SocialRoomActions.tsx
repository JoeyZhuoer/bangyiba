import { Send, UserPlus, X } from 'lucide-react';
import { useEffect, useId, useRef, useState } from 'react';
import { useI18n, type Messages } from './i18n';
import { socialRequest, SocialRequestError, type FriendLists, type Relationship } from './socialClient';
import './ui/social-room.css';

type Opponent = { id: string; name: string };

const messages: Messages = {
  '邀请好友': ['フレンドを招待', 'Invite friends'],
  '正在加载好友…': ['フレンドを読み込み中…', 'Loading friends…'],
  '无法加载好友。': ['フレンドを読み込めませんでした。', 'Could not load friends.'],
  '暂无好友': ['フレンドがいません', 'No friends yet'],
  '邀请': ['招待', 'Invite'],
  '邀请 {name}': ['{name}を招待', 'Invite {name}'],
  '已邀请': ['招待済み', 'Invited'],
  '在线': ['オンライン', 'Online'],
  '离线': ['オフライン', 'Offline'],
  '邀请 {name} 已发送。': ['{name}に招待を送りました。', 'Invitation sent to {name}.'],
  '无法发送邀请。': ['招待を送れませんでした。', 'Could not send the invitation.'],
  '房间已不可用。': ['このルームは利用できません。', 'This room is no longer available.'],
  '房间已满。': ['ルームが満員です。', 'The room is full.'],
  '双方已不在好友列表中。': ['フレンド関係が解除されています。', 'You are no longer friends.'],
  '对手好友操作': ['対戦相手のフレンド操作', 'Opponent friend actions'],
  '添加好友': ['フレンド追加', 'Add friend'],
  '添加 {name} 为好友': ['{name}をフレンドに追加', 'Add {name} as a friend'],
  '接受申请': ['申請を承認', 'Accept request'],
  '接受 {name} 的好友申请': ['{name}のフレンド申請を承認', 'Accept the friend request from {name}'],
  '已发送申请': ['申請済み', 'Request sent'],
  '已是好友': ['フレンド登録済み', 'Already friends'],
  '无法更新好友关系。': ['フレンド関係を更新できませんでした。', 'Could not update the friendship.'],
};

function useFriendLists(active: boolean) {
  const [friends, setFriends] = useState<FriendLists | null>(null);
  const [failed, setFailed] = useState(false);
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    if (!active) return;
    const controller = new AbortController();
    setFriends(null);
    setFailed(false);
    void socialRequest<FriendLists>('friends', { signal: controller.signal }).then(
      result => { if (!controller.signal.aborted) setFriends(result); },
      () => { if (!controller.signal.aborted) setFailed(true); },
    );
    return () => controller.abort();
  }, [active, attempt]);
  return { lists: friends, failed, retry: () => setAttempt(current => current + 1) };
}

export function InviteFriendButton({ roomCode }: { roomCode: string }) {
  const { t } = useI18n(messages);
  const dialog = useRef<HTMLDialogElement>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  const pending = useRef(false);
  const heading = useId();
  const [open, setOpen] = useState(false);
  const [sending, setSending] = useState<string | null>(null);
  const [sent, setSent] = useState<Record<string, number>>({});
  const [notice, setNotice] = useState('');
  const { lists, failed, retry } = useFriendLists(open);
  const friends = [...(lists?.friends ?? [])].sort((left, right) => Number(right.online) - Number(left.online));

  useEffect(() => {
    const nextExpiry = Math.min(...Object.values(sent));
    if (!Number.isFinite(nextExpiry)) return;
    const timer = window.setTimeout(() => {
      const now = Date.now();
      setSent(previous => Object.fromEntries(Object.entries(previous).filter(([, expiry]) => expiry > now)));
    }, Math.max(0, nextExpiry - Date.now()));
    return () => window.clearTimeout(timer);
  }, [sent]);

  async function invite(friend: { id: string; username: string }) {
    if (pending.current) return;
    setNotice('');
    setSending(friend.id);
    pending.current = true;
    try {
      const { expiresAt } = await socialRequest<{ id: string; expiresAt: number }>('invite', {
        method: 'POST', body: { friendId: friend.id, roomCode },
      });
      setSent(previous => ({ ...previous, [friend.id]: expiresAt }));
      setNotice(t('邀请 {name} 已发送。', { name: friend.username }));
    } catch (error) {
      const code = error instanceof SocialRequestError ? error.code : undefined;
      const message = code === 'room_full' ? '房间已满。' :
        ['room_not_found', 'invite_unavailable', 'not_in_room'].includes(code ?? '') ? '房间已不可用。' :
        code === 'not_friends' ? '双方已不在好友列表中。' : '无法发送邀请。';
      setNotice(t(message));
    } finally {
      pending.current = false;
      setSending(null);
    }
  }

  return <>
    <button ref={trigger} type="button" className="btn btn-secondary btn-sm" aria-haspopup="dialog" onClick={() => {
      setNotice('');
      dialog.current?.showModal();
      setOpen(true);
    }}>
      <UserPlus size={16} aria-hidden="true" />{t('邀请好友')}
    </button>
    <dialog ref={dialog} className="dialog room-friends-dialog" aria-labelledby={heading}
      onClick={event => { if (event.target === event.currentTarget) dialog.current?.close(); }}
      onClose={() => {
        setOpen(false);
        trigger.current?.focus({ preventScroll: true });
      }}>
      <header className="dialog-header">
        <h2 id={heading}>{t('邀请好友')}</h2>
        <form method="dialog">
          <button autoFocus type="submit" className="btn btn-ghost btn-sm btn-icon" aria-label={t('关闭')}>
            <X size={18} aria-hidden="true" />
          </button>
        </form>
      </header>
      <div className="dialog-body">
        {failed ? <div className="room-friends-message"><p role="status">{t('无法加载好友。')}</p>
          <button type="button" className="btn btn-secondary btn-sm" onClick={retry}>{t('重试')}</button></div>
          : !lists ? <p role="status" className="muted">{t('正在加载好友…')}</p>
            : friends.length === 0 ? <p className="muted">{t('暂无好友')}</p>
              : <ul className="room-friends-list">
                {friends.map(friend => {
                  const invited = Object.hasOwn(sent, friend.id);
                  return <li key={friend.id}>
                    <div className="room-friends-name">
                      <strong>{friend.username}</strong>
                      <span className="room-friends-online" data-online={friend.online}>
                        <i aria-hidden="true" />{t(friend.online ? '在线' : '离线')}
                      </span>
                    </div>
                    <button type="button" className="btn btn-secondary btn-sm" disabled={sending !== null || invited}
                      aria-label={invited ? undefined : t('邀请 {name}', { name: friend.username })} onClick={() => void invite(friend)}>
                      {sending === friend.id ? <span className="spinner" aria-hidden="true" /> : <Send size={14} aria-hidden="true" />}
                      {t(invited ? '已邀请' : '邀请')}
                    </button>
                  </li>;
                })}
              </ul>}
        {notice && <p className="muted" role="status">{notice}</p>}
      </div>
    </dialog>
  </>;
}

function relationshipFor(lists: FriendLists, accountId: string): Relationship {
  if (lists.friends.some(friend => friend.id === accountId)) return 'friend';
  if (lists.incoming.some(friend => friend.id === accountId)) return 'incoming';
  if (lists.outgoing.some(friend => friend.id === accountId)) return 'outgoing';
  return 'none';
}

export function PostMatchFriends({ players }: { players: readonly Opponent[] }) {
  const opponents = players.filter(player => player.id.startsWith('account:'));
  return opponents.length ? <PostMatchFriendList players={opponents} /> : null;
}

function PostMatchFriendList({ players }: { players: readonly Opponent[] }) {
  const { t } = useI18n(messages);
  const { lists, failed, retry } = useFriendLists(true);
  const pending = useRef(false);
  const [sending, setSending] = useState<string | null>(null);
  const [updates, setUpdates] = useState<Record<string, Relationship>>({});
  const [notice, setNotice] = useState('');

  async function update(accountId: string, relationship: Relationship) {
    if (pending.current) return;
    pending.current = true;
    setSending(accountId);
    setNotice('');
    try {
      const incoming = relationship === 'incoming';
      const result = await socialRequest<{ relationship: Relationship }>(incoming ? 'respond' : 'request', {
        method: 'POST', body: incoming ? { accountId, accept: true } : { accountId },
      });
      setUpdates(previous => ({ ...previous, [accountId]: result.relationship }));
    } catch {
      setNotice(t('无法更新好友关系。'));
      retry();
    } finally {
      pending.current = false;
      setSending(null);
    }
  }

  if (!lists && !failed) return null;
  return <section className="post-match-friends" aria-label={t('对手好友操作')}>
    {failed ? <div className="room-friends-message">
      <p className="muted" role="status">{t('无法加载好友。')}</p>
      <button type="button" className="btn btn-secondary btn-sm" onClick={retry}>{t('重试')}</button>
    </div> : lists && <ul className="room-friends-list">
      {players.map(player => {
        const accountId = player.id.slice('account:'.length);
        const relationship = updates[accountId] ?? relationshipFor(lists, accountId);
        const incoming = relationship === 'incoming';
        return <li key={player.id}>
          <strong className="room-friends-name">{player.name}</strong>
          {relationship === 'friend' || relationship === 'outgoing'
            ? <span className="muted" role="status">{t(relationship === 'friend' ? '已是好友' : '已发送申请')}</span>
            : <button type="button" className="btn btn-secondary btn-sm" disabled={sending !== null}
              aria-label={t(incoming ? '接受 {name} 的好友申请' : '添加 {name} 为好友', { name: player.name })}
              onClick={() => void update(accountId, relationship)}>
              {sending === accountId ? <span className="spinner" aria-hidden="true" /> : <UserPlus size={16} aria-hidden="true" />}
              {t(incoming ? '接受申请' : '添加好友')}
            </button>}
        </li>;
      })}
    </ul>}
    {notice && <p className="muted" role="status">{notice}</p>}
  </section>;
}
