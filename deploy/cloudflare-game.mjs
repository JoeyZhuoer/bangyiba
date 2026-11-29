export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    if (url.hostname !== 'bangear.com') return new Response('Not found', { status: 404 });
    if (url.pathname !== '/game' && !url.pathname.startsWith('/game/')) return fetch(request);
    if (url.protocol !== 'https:' || url.pathname === '/game') {
      url.protocol = 'https:';
      if (url.pathname === '/game') url.pathname = '/game/';
      return Response.redirect(url, 308);
    }

    const upstream = new URL(env.BANGYIBA_ORIGIN);
    upstream.pathname = url.pathname;
    upstream.search = url.search;
    const headers = new Headers(request.headers);
    headers.delete('Host');
    headers.set('X-Bangyiba-Origin-Key', env.BANGYIBA_ORIGIN_KEY);
    headers.set('X-Bangyiba-Client-IP', request.headers.get('CF-Connecting-IP') ?? '');
    return fetch(upstream, { method: request.method, headers, body: request.body, redirect: 'manual' });
  },
};
