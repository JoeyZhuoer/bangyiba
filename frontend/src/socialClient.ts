import { sitePath } from './sitePath';

export type Relationship = 'none' | 'friend' | 'incoming' | 'outgoing';
export type FriendPerson = { id: string; username: string };
export type OnlineFriend = FriendPerson & { online: boolean };
export type FriendLists = { friends: OnlineFriend[]; incoming: FriendPerson[]; outgoing: FriendPerson[] };

type SocialOptions = {
  method?: 'GET' | 'POST';
  body?: unknown;
  signal?: AbortSignal;
  query?: string | URLSearchParams | Record<string, string>;
};

export class SocialRequestError extends Error {
  constructor(readonly status: number, readonly code: string) {
    super(code);
    this.name = 'SocialRequestError';
  }
}

export async function socialRequest<T>(name: string, {
  method = 'GET', body, signal, query,
}: SocialOptions = {}): Promise<T> {
  const params = query ? new URLSearchParams(query).toString() : '';
  const response = await fetch(sitePath('api/social/' + name) + (params ? '?' + params : ''), {
    method,
    credentials: 'same-origin',
    cache: 'no-store',
    signal,
    ...(body === undefined ? {} : { headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) }),
  });
  const payload = await response.json().catch(() => null);
  if (!response.ok || payload === null) {
    const code = typeof payload?.error === 'string' ? payload.error : 'social_unavailable';
    throw new SocialRequestError(response.status, code);
  }
  return payload as T;
}
