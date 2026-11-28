import assert from 'node:assert/strict';

const cloudflareAccount = '0'.repeat(32);
const providerToken = 'test-email-token';
const sender = 'test@example.test';

export function testAccountMail({ successful = true, redirectReply = false } = {}) {
  const messages = [];
  return {
    env: {
      CLOUDFLARE_EMAIL_ACCOUNT_ID: cloudflareAccount,
      CLOUDFLARE_EMAIL_API_TOKEN: providerToken,
      ACCOUNT_EMAIL_FROM: sender,
      ACCOUNT_EMAIL_CODE_SECRET: 'local-test-code-secret-long-enough-1234',
      async ACCOUNT_EMAIL_FETCH(input, init) {
        const request = new Request(input, init);
        const url = new URL(request.url);
        assert.equal(url.origin, 'https://api.cloudflare.com');
        assert.ok(url.pathname.startsWith(`/client/v4/accounts/${cloudflareAccount}/email/`));
        assert.equal(request.method, 'POST');
        assert.equal(request.redirect, 'manual');
        assert.equal(request.headers.get('Authorization'), `Bearer ${providerToken}`);
        const message = await request.json();
        const from = typeof message.from === 'string' ? message.from : message.from.email;
        const to = Array.isArray(message.to) ? message.to[0] : message.to;
        assert.equal(from, sender);
        assert.equal(typeof to, 'string');
        const code = message.text.match(/\b([0-9]{6})\b/)?.[1];
        assert.ok(code, 'Expected a six-digit code in the verification email');
        messages.push({ to, code, subject: message.subject, text: message.text });
        if (redirectReply) return Response.redirect('https://unexpected.example.test/', 307);
        return Response.json({
          success: true,
          result: { message_id: 'fake', queued: successful ? [to] : [], delivered: [],
            permanent_bounces: successful ? [] : [to], suppressed_recipients: [] },
        });
      },
    },
    messages,
    codeFor(email) {
      const code = messages.findLast(message => message.to === email)?.code;
      assert.ok(code, `No verification email sent to ${email}`);
      return code;
    },
  };
}
