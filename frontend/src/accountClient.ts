import { clearGuestToken, existingGuestToken, guestHeaders } from './guestSession';
import type { Language } from './i18n';
import { sitePath } from './sitePath';

export type Account = { id: string; username: string };
export type ResultTotals = {
  games: number; wins: number; losses: number; draws: number; guesses: number; correct: number;
  accuracy: number | null; winRate: number | null;
};

const PERCENT_OPTIONS = { style: 'percent', maximumFractionDigits: 1 } as const;
const PERCENT = {
  zh: new Intl.NumberFormat('zh-CN', PERCENT_OPTIONS),
  ja: new Intl.NumberFormat('ja', PERCENT_OPTIONS),
  en: new Intl.NumberFormat('en', PERCENT_OPTIONS),
};

const ACCOUNT_ERRORS: Record<string, string> = {
  invalid_username: '用户名须为 2–24 个字符，可用字母、数字、下划线或连字符。',
  invalid_password: '密码须为 8–128 个字符。',
  invalid_credentials: '账号或密码有误。',
  invalid_email: '请输入有效的邮箱地址。',
  invalid_code: '验证码无效或已过期。',
  username_taken: '这个用户名已被使用。',
  email_taken: '这个邮箱已绑定账号。',
  email_already_linked: '此账号已有已验证邮箱。',
  email_delivery_failed: '验证码邮件发送失败，请稍后重试。',
  email_unavailable: '邮箱验证码暂不可用。',
  rate_limited: '尝试次数过多，请稍后再试。',
  unauthorized: '登录已过期，请重新登录。',
};

export function formatPercent(value: number | null, language: Language = 'zh') {
  return value == null ? '—' : PERCENT[language].format(value);
}

export async function accountRequest<T>(path: string, options?: RequestInit): Promise<T> {
  const response = await fetch(sitePath(`api/account/${path}`), { cache: 'no-store', credentials: 'same-origin', ...options });
  const payload = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(ACCOUNT_ERRORS[payload.error] ?? '账号服务连接失败，请重试。');
  return payload as T;
}

export function postAccount<T>(path: string, body: object, guestToken: string | null = null, signal?: AbortSignal) {
  return accountRequest<T>(path, {
    method: 'POST', headers: { 'Content-Type': 'application/json', ...guestHeaders(guestToken) }, body: JSON.stringify(body),
    signal,
  });
}

export async function claimGuestGames(signal: AbortSignal) {
  const token = existingGuestToken();
  if (!token || signal.aborted) return 0;
  const result = await postAccount<{ claimed: boolean; importedGames: number }>('claim-guest', {}, token, signal)
    .catch(() => null);
  if (signal.aborted || result?.claimed !== true) return 0;
  clearGuestToken(token);
  return result.importedGames ?? 0;
}
