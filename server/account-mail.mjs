const EMAIL_MESSAGES = {
  zh: {
    register: '邦一把注册验证码',
    reset: '邦一把密码重置验证码',
    link: '邦一把邮箱绑定验证码',
    body: code => `你的验证码是 ${code}，10 分钟内有效，只能使用一次。\n\n如果你没有发起这项操作，可以忽略此邮件。`,
  },
  ja: {
    register: '邦一把のアカウント登録コード',
    reset: '邦一把のパスワード再設定コード',
    link: '邦一把のメールアドレス確認コード',
    body: code => `確認コードは ${code} です。有効期限は10分で、1回のみ使用できます。\n\nこの操作に心当たりがない場合は、このメールを無視してください。`,
  },
  en: {
    register: 'Your Bangyiba sign-up code',
    reset: 'Your Bangyiba password reset code',
    link: 'Your Bangyiba email verification code',
    body: code => `Your verification code is ${code}. It expires in 10 minutes and can be used once.\n\nIf you did not request this code, you can ignore this email.`,
  },
};

export function mailConfigured(env) {
  return typeof env.CLOUDFLARE_EMAIL_ACCOUNT_ID === 'string'
    && /^[a-f\d]{32}$/i.test(env.CLOUDFLARE_EMAIL_ACCOUNT_ID)
    && typeof env.CLOUDFLARE_EMAIL_API_TOKEN === 'string'
    && /^[\w-]+$/.test(env.CLOUDFLARE_EMAIL_API_TOKEN)
    && typeof env.ACCOUNT_EMAIL_FROM === 'string'
    && /^[^\s@<>]+@[^\s@<>]+\.[^\s@<>]+$/.test(env.ACCOUNT_EMAIL_FROM)
    && typeof env.ACCOUNT_EMAIL_CODE_SECRET === 'string'
    && env.ACCOUNT_EMAIL_CODE_SECRET.trim().length >= 32;
}

export async function sendAccountCode(env, { to, code, purpose, language }) {
  if (!mailConfigured(env)) throw new Error('mail_unavailable');
  const messages = Object.hasOwn(EMAIL_MESSAGES, language) ? EMAIL_MESSAGES[language] : EMAIL_MESSAGES.zh;
  const send = env.ACCOUNT_EMAIL_FETCH ?? globalThis.fetch.bind(globalThis);
  const url = `https://api.cloudflare.com/client/v4/accounts/${env.CLOUDFLARE_EMAIL_ACCOUNT_ID}/email/sending/send`;

  try {
    const response = await send(url, {
      method: 'POST',
      redirect: 'manual',
      signal: AbortSignal.timeout(8000),
      headers: {
        Authorization: `Bearer ${env.CLOUDFLARE_EMAIL_API_TOKEN}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ from: env.ACCOUNT_EMAIL_FROM, to, subject: messages[purpose], text: messages.body(code) }),
    });
    if (response.ok) {
      const { success, result } = await response.json();
      if (success === true && result?.message_id && (result.delivered?.length || result.queued?.length)) return;
    } else {
      await response.body?.cancel();
    }
  } catch {
    // The upstream response can contain private addresses and must stay out of logs.
  }
  throw new Error('mail_failed');
}
