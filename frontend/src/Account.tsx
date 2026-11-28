import { LogOut, UserRound } from 'lucide-react';
import { useEffect, useRef, useState, type FormEvent, type ReactNode } from 'react';
import Page from './components/Page';
import { clearGuestToken, existingGuestToken, guestHeaders } from './guestSession';
import { useI18n, type Language, type Messages, type Translator } from './i18n';
import { sitePath } from './sitePath';

export type Account = { id: string; username: string };
export type ResultTotals = {
  games: number; wins: number; losses: number; draws: number; guesses: number; correct: number;
  accuracy: number | null; winRate: number | null;
};
type Category = ResultTotals & { play: 'solo' | 'online'; mode: 'character' | 'song' };
type LoginOptions = { emailEnabled: boolean; email: string | null };
type CodePurpose = 'register' | 'reset' | 'link';
type CodeFormValues = { email: string; code: string; username: string; password: string };
const RESEND_DELAY_MS = 60_000;
const CODE_ACTION: Record<CodePurpose, string> = { register: '创建账号', reset: '重置密码', link: '绑定邮箱' };

const PERCENT_OPTIONS = { style: 'percent', maximumFractionDigits: 1 } as const;
const PERCENT = {
  zh: new Intl.NumberFormat('zh-CN', PERCENT_OPTIONS),
  ja: new Intl.NumberFormat('ja', PERCENT_OPTIONS),
  en: new Intl.NumberFormat('en', PERCENT_OPTIONS),
};
const messages: Messages = {
  '账号': ['アカウント', 'Account'],
  '正在加载登录方式…': ['ログイン方法を読み込み中…', 'Loading sign-in options…'],
  '无法加载登录方式。': ['ログイン方法を読み込めませんでした。', 'Could not load sign-in options.'],
  '邮箱注册和密码重置暂未开放。': ['メールでの登録とパスワードの再設定は現在利用できません。', 'Email registration and password reset are currently unavailable.'],
  '以游客身份游玩': ['ゲストとして遊ぶ', 'Play as a guest'],
  '邮箱': ['メールアドレス', 'Email address'],
  '邮箱或用户名': ['メールアドレスまたはユーザー名', 'Email or username'],
  '创建账号': ['アカウントを作成', 'Create an account'],
  '忘记密码': ['パスワードをお忘れですか？', 'Forgot password?'],
  '返回登录': ['ログインに戻る', 'Back to sign in'],
  '重置密码': ['パスワードを再設定', 'Reset password'],
  '密码已重置，请使用新密码登录。': ['パスワードを再設定しました。新しいパスワードでログインしてください。', 'Password reset. Sign in with your new password.'],
  '绑定邮箱': ['メールアドレスを登録', 'Link email'],
  '已验证': ['認証済み', 'Verified'],
  '验证码': ['確認コード', 'Verification code'],
  '发送验证码': ['コードを送信', 'Send code'],
  '重新发送': ['再送信', 'Resend code'],
  '正在发送…': ['送信中…', 'Sending…'],
  '请查收验证码。': ['確認コードを受信箱でご確認ください。', 'Check your inbox for a code.'],
  '请查收验证码。60 秒后可重新发送。': ['確認コードを受信箱でご確認ください。60秒後に再送信できます。', 'Check your inbox for a code. You can resend it in 60 seconds.'],
  '如果该邮箱已绑定账号，请查收验证码。': ['このアドレスが登録済みの場合は、受信箱で確認コードをご確認ください。', 'If the address is linked to an account, check your inbox for a code.'],
  '用户名': ['ユーザー名', 'Username'],
  '密码': ['パスワード', 'Password'],
  '新密码': ['新しいパスワード', 'New password'],
  '当前密码': ['現在のパスワード', 'Current password'],
  '请稍候…': ['お待ちください…', 'Please wait…'],
  '退出登录': ['ログアウト', 'Sign Out'],
  '个人战绩': ['プレイ成績', 'Personal Stats'],
  '正在加载战绩…': ['成績を読み込み中…', 'Loading stats…'],
  '暂无战绩': ['まだ成績がありません', 'No results yet'],
  '胜／负／平': ['勝／敗／分', 'Wins / Losses / Draws'],
  '单人{mode}': ['ソロ・{mode}', 'Solo · {mode}'],
  '联机{mode}': ['オンライン・{mode}', 'Online · {mode}'],
  '用户名须为 2–24 个字符，可用字母、数字、下划线或连字符。': ['ユーザー名は2～24文字で、文字、数字、アンダースコア、ハイフンを使えます。', 'Use 2–24 letters, digits, underscores, or hyphens for the username.'],
  '密码须为 8–128 个字符。': ['パスワードは8～128文字にしてください。', 'Use 8–128 characters for the password.'],
  '账号或密码有误。': ['メールアドレス、ユーザー名、またはパスワードが正しくありません。', 'Incorrect email, username, or password.'],
  '当前密码有误。': ['現在のパスワードが正しくありません。', 'Incorrect current password.'],
  '请输入有效的邮箱地址。': ['有効なメールアドレスを入力してください。', 'Enter a valid email address.'],
  '验证码无效或已过期。': ['確認コードが無効か、有効期限が切れています。', 'The verification code is invalid or has expired.'],
  '这个用户名已被使用。': ['このユーザー名はすでに使用されています。', 'This username is already in use.'],
  '这个邮箱已绑定账号。': ['このメールアドレスはすでに登録されています。', 'This email address is already linked to an account.'],
  '此账号已有已验证邮箱。': ['このアカウントには認証済みのメールアドレスがあります。', 'This account already has a verified email address.'],
  '验证码邮件发送失败，请稍后重试。': ['メールを送信できませんでした。しばらくしてからお試しください。', 'Could not send the verification email. Try again later.'],
  '邮箱验证码暂不可用。': ['メールによる確認は現在利用できません。', 'Email verification is currently unavailable.'],
  '尝试次数过多，请稍后再试。': ['試行回数が多すぎます。しばらくしてからお試しください。', 'Too many attempts. Try again later.'],
  '登录已过期，请重新登录。': ['セッションの有効期限が切れました。ログインし直してください。', 'Your session has expired. Please sign in again.'],
  '账号服务连接失败，请重试。': ['アカウントサービスに接続できませんでした。もう一度お試しください。', 'Could not connect to the account service. Try again.'],
  '退出登录失败，请重试。': ['ログアウトできませんでした。もう一度お試しください。', 'Could not sign out. Try again.'],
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

function errorKey(cause: unknown, fallback: string) {
  return cause instanceof Error && Object.hasOwn(messages, cause.message) ? cause.message : fallback;
}

function postAccount<T>(path: string, body: object, guestToken: string | null = null, signal?: AbortSignal) {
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

function PasswordSignIn({ onAccount, initialIdentifier }: {
  onAccount: (account: Account) => void; initialIdentifier: string;
}) {
  const { t } = useI18n(messages);
  const [identifier, setIdentifier] = useState(initialIdentifier);
  const [password, setPassword] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  async function submit(event: FormEvent) {
    event.preventDefault();
    if (busy) return;
    setBusy(true);
    setError('');
    try {
      const result = await postAccount<{ account: Account }>('login', { identifier, password });
      onAccount(result.account);
    } catch (cause) {
      setError(errorKey(cause, '账号服务连接失败，请重试。'));
    } finally {
      setBusy(false);
    }
  }

  return <form className="account-form" onSubmit={submit}>
    <label>{t('邮箱或用户名')}
      <input className="input" name="identifier" autoComplete="username" autoCapitalize="none" spellCheck={false}
        required value={identifier} onChange={event => setIdentifier(event.target.value)} disabled={busy} />
    </label>
    <label>{t('密码')}
      <input className="input" type="password" name="password" autoComplete="current-password"
        required value={password} onChange={event => setPassword(event.target.value)} disabled={busy} />
    </label>
    {error && <p className="notice" role="alert">{t(error)}</p>}
    <button className="btn btn-primary" type="submit" disabled={busy}>
      {t(busy ? '请稍候…' : '登录')}
    </button>
  </form>;
}

function EmailCodeForm({ purpose, submit, cancel }: {
  purpose: CodePurpose; submit: (values: CodeFormValues) => Promise<void>;
  cancel?: () => void;
}) {
  const { t, language } = useI18n(messages);
  const emailInput = useRef<HTMLInputElement>(null);
  const [email, setEmail] = useState('');
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [code, setCode] = useState('');
  const [pending, setPending] = useState<'send' | 'submit' | null>(null);
  const [sent, setSent] = useState<{ email: string; retryAt: number }>();
  const [error, setError] = useState('');
  const normalizedEmail = email.trim().toLowerCase();
  const sentHere = sent?.email === normalizedEmail;

  useEffect(() => {
    if (!sent?.retryAt) return;
    const timer = window.setTimeout(() => setSent(current => current && { ...current, retryAt: 0 }),
      Math.max(0, sent.retryAt - Date.now()));
    return () => window.clearTimeout(timer);
  }, [sent]);

  async function sendCode() {
    if (pending || !emailInput.current?.reportValidity()) return;
    setPending('send');
    setError('');
    try {
      await postAccount<{ sent: true }>('send-code', { purpose, email: normalizedEmail, language });
      setCode('');
      setSent({ email: normalizedEmail, retryAt: Date.now() + RESEND_DELAY_MS });
    } catch (cause) {
      setError(errorKey(cause, '验证码邮件发送失败，请稍后重试。'));
    } finally {
      setPending(null);
    }
  }

  async function finish(event: FormEvent) {
    event.preventDefault();
    if (pending) return;
    setPending('submit');
    setError('');
    try {
      await submit({ email: normalizedEmail, code, username, password });
    } catch (cause) {
      const message = errorKey(cause, '账号服务连接失败，请重试。');
      setError(purpose === 'link' && message === '账号或密码有误。' ? '当前密码有误。' : message);
    } finally {
      setPending(null);
    }
  }

  return <form className="account-form" onSubmit={finish}>
    <label>{t('邮箱')}
      <input className="input" ref={emailInput} name="email" type="email" autoComplete="email" autoCapitalize="none"
        required maxLength={254} value={email} disabled={pending !== null} onChange={event => {
          setEmail(event.target.value);
          setCode('');
          setError('');
        }} />
    </label>
    <div className="account-code-row">
      <label>{t('验证码')}
        <input className="input" name="code" type="text" inputMode="numeric" autoComplete="one-time-code"
          required pattern="[0-9]{6}" maxLength={6} value={code} disabled={pending !== null}
          onChange={event => setCode(event.target.value.replace(/[^0-9]/g, ''))} />
      </label>
      <button className="btn btn-secondary" type="button" onClick={() => void sendCode()}
        disabled={pending !== null || (sentHere && Boolean(sent?.retryAt))}>
        {t(pending === 'send' ? '正在发送…' : sentHere ? '重新发送' : '发送验证码')}
      </button>
    </div>
    {sentHere && <p className="muted account-code-note" role="status">
      {t(purpose === 'reset' ? '如果该邮箱已绑定账号，请查收验证码。'
        : sent?.retryAt ? '请查收验证码。60 秒后可重新发送。' : '请查收验证码。')}
    </p>}
    {purpose === 'register' && <label>{t('用户名')}
      <input className="input" name="username" autoComplete="username" autoCapitalize="none" spellCheck={false}
        required minLength={2} maxLength={24} value={username} onChange={event => setUsername(event.target.value)} disabled={pending !== null} />
    </label>}
    <label>{t(purpose === 'reset' ? '新密码' : purpose === 'link' ? '当前密码' : '密码')}
      <input className="input" name="password" type="password" autoComplete={purpose === 'link' ? 'current-password' : 'new-password'}
        required minLength={purpose === 'link' ? undefined : 8} maxLength={128} value={password} disabled={pending !== null}
        onChange={event => setPassword(event.target.value)} />
    </label>
    {error && <p className="notice" role="alert">{t(error)}</p>}
    <button className="btn btn-primary" type="submit" disabled={pending !== null}>
      {t(pending === 'submit' ? '请稍候…' : CODE_ACTION[purpose])}
    </button>
    {cancel && <button className="btn btn-ghost btn-sm account-guest" type="button" onClick={cancel} disabled={pending !== null}>
      {t('返回登录')}
    </button>}
  </form>;
}

function LoginOptionsStatus({ options, onRetry }: { options: LoginOptions | null | undefined; onRetry: () => void }) {
  const { t } = useI18n(messages);
  if (options === null) return <p className="notice" role="alert">{t('无法加载登录方式。')}
    <button className="btn btn-secondary btn-sm" type="button" onClick={onRetry}>{t('重试')}</button>
  </p>;
  if (options === undefined) return <p className="muted" role="status">{t('正在加载登录方式…')}</p>;
  return null;
}

function SignIn({ options, onRetry, onAccount }: {
  options: LoginOptions | null | undefined; onRetry: () => void; onAccount: (account: Account) => void;
}) {
  const { t } = useI18n(messages);
  const [view, setView] = useState<'login' | 'register' | 'reset'>('login');
  const [resetEmail, setResetEmail] = useState('');
  const [resetComplete, setResetComplete] = useState(false);
  const mode = options?.emailEnabled ? view : 'login';

  return <section className="account-panel card" aria-label={t(mode === 'login' ? '登录' : CODE_ACTION[mode])}>
    {mode === 'login' ? <>
      {resetComplete && <p className="account-code-note" role="status">{t('密码已重置，请使用新密码登录。')}</p>}
      <PasswordSignIn initialIdentifier={resetEmail} onAccount={onAccount} />
      {options?.emailEnabled ? <div className="account-actions">
        <button className="btn btn-ghost btn-sm" type="button" onClick={() => setView('register')}>{t('创建账号')}</button>
        <button className="btn btn-ghost btn-sm" type="button" onClick={() => setView('reset')}>{t('忘记密码')}</button>
      </div> : !options ? <LoginOptionsStatus options={options} onRetry={onRetry} />
        : <p className="muted account-code-note" role="status">{t('邮箱注册和密码重置暂未开放。')}</p>}
      <a className="btn btn-ghost btn-sm account-guest" href="#home">{t('以游客身份游玩')}</a>
    </> : <EmailCodeForm key={mode} purpose={mode} cancel={() => setView('login')}
      submit={async ({ email, code, username, password }) => {
        if (mode === 'register') {
          const guestToken = existingGuestToken();
          const result = await postAccount<{ account: Account; importedGames?: number }>(
            'register', { email, code, username, password }, guestToken,
          );
          if (!result.account) throw new Error('账号服务连接失败，请重试。');
          clearGuestToken(guestToken);
          onAccount(result.account);
          return;
        }
        await postAccount<{ reset: true }>('reset-password', { email, code, password });
        setResetComplete(true);
        setResetEmail(email);
        setView('login');
      }} />}
  </section>;
}

function VerifiedEmail({ options, onRetry, onLinked }: {
  options: LoginOptions | null | undefined; onRetry: () => void; onLinked: (email: string) => void;
}) {
  const { t } = useI18n(messages);
  if (!options) return <LoginOptionsStatus options={options} onRetry={onRetry} />;
  if (options.email) return <div className="account-email" role="status">
    <span>{options.email}</span>
    <span className="badge badge-win">{t('已验证')}</span>
  </div>;
  if (!options.emailEnabled) return null;
  return <details className="account-email-link">
    <summary>{t('绑定邮箱')}</summary>
    <EmailCodeForm purpose="link" submit={async ({ email, code, password }) => {
      const result = await postAccount<{ email: string }>('link-email', { email, code, password });
      onLinked(result.email);
    }} />
  </details>;
}

function categoryName({ play, mode }: Category, t: Translator) {
  return t(play === 'solo' ? '单人{mode}' : '联机{mode}', { mode: t(mode === 'character' ? '猜角色' : '分轨猜曲') });
}

function Profile({ account, onLogout, options, onRetry, onLinked }: {
  account: Account; onLogout: () => void; options: LoginOptions | null | undefined; onRetry: () => void;
  onLinked: (email: string) => void;
}) {
  const { t, language } = useI18n(messages);
  const [results, setResults] = useState<Category[]>();
  const [resultsError, setResultsError] = useState('');
  const [logoutError, setLogoutError] = useState('');
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    const controller = new AbortController();
    accountRequest<{ categories: Category[] }>('stats', { signal: controller.signal }).then(
      result => setResults(result.categories),
      error => { if (!controller.signal.aborted) setResultsError(errorKey(error, '账号服务连接失败，请重试。')); },
    );
    return () => controller.abort();
  }, [account.id]);

  async function logOut() {
    setBusy(true);
    setLogoutError('');
    try {
      await accountRequest('logout', { method: 'POST' });
      onLogout();
    } catch (cause) {
      setLogoutError(errorKey(cause, '退出登录失败，请重试。'));
    } finally {
      setBusy(false);
    }
  }

  return <section className="stats-panel card" aria-label={t('个人战绩')}>
    <div className="profile-toolbar">
      <h2>{account.username}</h2>
      <button className="btn btn-secondary btn-sm" type="button" onClick={() => void logOut()} disabled={busy}>
        <LogOut size={16} aria-hidden="true" />{t('退出登录')}
      </button>
    </div>
    {logoutError && <p className="notice" role="alert">{t(logoutError)}</p>}
    {resultsError ? <p className="notice" role="alert">{t(resultsError)}</p> : results === undefined ? (
      <p className="muted" role="status">{t('正在加载战绩…')}</p>
    ) : results.length === 0 ? <p className="muted" role="status">{t('暂无战绩')}</p> : (
      <table className="stats-table">
        <caption className="sr-only">{t('个人战绩')}</caption>
        <thead><tr><th scope="col">{t('玩法')}</th><th scope="col">{t('局数')}</th><th scope="col">{t('胜／负／平')}</th><th scope="col">{t('正确率')}</th><th scope="col">{t('胜率')}</th></tr></thead>
        <tbody>{results.map(entry => <tr key={`${entry.play}:${entry.mode}`}>
          <th scope="row">{categoryName(entry, t)}</th><td>{entry.games}</td><td>{entry.wins}／{entry.losses}／{entry.draws}</td>
          <td>{formatPercent(entry.accuracy, language)}</td><td>{formatPercent(entry.winRate, language)}</td>
        </tr>)}</tbody>
      </table>
    )}
    <VerifiedEmail options={options} onRetry={onRetry} onLinked={onLinked} />
  </section>;
}

export default function AccountPage({ account, onAccount, nav }: {
  account: Account | null; onAccount: (account: Account | null) => void; nav?: ReactNode;
}) {
  const { t } = useI18n(messages);
  const [optionsState, setOptionsState] = useState<{ scope: string; options: LoginOptions | null }>();
  const [optionsRetry, setOptionsRetry] = useState(0);
  const scope = `${account?.id ?? 'guest'}:${optionsRetry}`;
  const options = optionsState?.scope === scope ? optionsState.options : undefined;

  useEffect(() => {
    const controller = new AbortController();
    accountRequest<LoginOptions>('login-options', { signal: controller.signal }).then(result => {
      if (controller.signal.aborted) return;
      const valid = typeof result?.emailEnabled === 'boolean' && (result.email === null || typeof result.email === 'string');
      setOptionsState({ scope, options: valid ? result : null });
    }, () => {
      if (!controller.signal.aborted) setOptionsState({ scope, options: null });
    });
    return () => controller.abort();
  }, [scope]);

  const retry = () => setOptionsRetry(count => count + 1);
  return <Page title={t(account ? '我的账号' : '账号')} icon={<UserRound size={18} aria-hidden="true" />} nav={nav}>
    {account ? <Profile key={account.id} account={account} onLogout={() => onAccount(null)} options={options} onRetry={retry}
      onLinked={email => setOptionsState({ scope, options: { emailEnabled: true, email } })} />
      : <SignIn onAccount={onAccount} options={options} onRetry={retry} />}
  </Page>;
}
