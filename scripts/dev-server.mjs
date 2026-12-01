import { timingSafeEqual } from 'node:crypto';
import { createReadStream } from 'node:fs';
import { mkdir, readdir, realpath, stat } from 'node:fs/promises';
import { createServer } from 'node:http';
import { dirname, extname, resolve, sep } from 'node:path';
import { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import worker from '../server/index.mjs';
import { backfillHistoryDetails } from '../server/game-history.mjs';
import { backfillGuestResults } from '../server/guest-history.mjs';
import { openLocalD1 } from './dev-d1.mjs';
import { localSongPack, matchesETag, usesSongPack } from './local-song-pack.mjs';
import { BAND_NAMES } from '../dist/bands.mjs';

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.webmanifest': 'application/manifest+json',
  '.mp3': 'audio/mpeg',
  '.m4a': 'audio/mp4',
  '.ogg': 'audio/ogg',
  '.wav': 'audio/wav',
  '.webm': 'audio/webm',
  '.avif': 'image/avif',
  '.ico': 'image/x-icon',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.png': 'image/png',
  '.svg': 'image/svg+xml',
  '.webp': 'image/webp',
  '.woff2': 'font/woff2',
  '.gz': 'application/gzip',
};
const excludedDirectories = new Set(['client', 'react-ui', 'server', 'local-media']);
const ORIGIN_KEY_HEADER = 'x-bangyiba-origin-key';
const PROXY_IP_HEADER = 'x-bangyiba-client-ip';
const FINGERPRINTED_ASSET = /^\/assets\/(?:[^/]+\/)*[^/]+-([A-Za-z0-9_-]{8})\.(?:m?js|css|avif|ico|jpe?g|png|svg|webp|woff2)$/;

function deploymentOptions() {
  const base = process.env.BANGYIBA_BASE_PATH ?? '/';
  if (!/^\/(?:[a-z0-9-]+\/)*$/i.test(base)) throw new Error('BANGYIBA_BASE_PATH must look like /game/.');
  const origin = process.env.BANGYIBA_PUBLIC_ORIGIN;
  const key = process.env.BANGYIBA_ORIGIN_KEY;
  if (origin && (new URL(origin).origin !== origin || !origin.startsWith('https://'))) {
    throw new Error('BANGYIBA_PUBLIC_ORIGIN must be an HTTPS origin without a path.');
  }
  if (origin && (!key || key.length < 32)) throw new Error('BANGYIBA_ORIGIN_KEY must have at least 32 characters.');
  return { base: base.slice(0, -1), origin, key: key ? Buffer.from(key) : null };
}

function proxyAuthorized(headers, key) {
  if (!key) return true;
  const supplied = headers[ORIGIN_KEY_HEADER];
  if (typeof supplied !== 'string') return false;
  const candidate = Buffer.from(supplied);
  return candidate.length === key.length && timingSafeEqual(candidate, key);
}

function byteRange(header, size) {
  const match = /^bytes=(\d*)-(\d*)$/.exec(header ?? '');
  if (!match || (!match[1] && !match[2]) || size === 0) return null;
  const start = match[1] ? Number(match[1]) : Math.max(0, size - Number(match[2]));
  const end = match[1] && match[2] ? Math.min(size - 1, Number(match[2])) : size - 1;
  if (!Number.isSafeInteger(start) || !Number.isSafeInteger(end) || start > end) return null;
  return { start, end };
}

export function localAssetBinding(root, fallbackRoots = []) {
  const releaseRoots = [root, ...fallbackRoots].map(directory => realpath(directory).catch(() => null));
  return {
    async fetch(resource, init) {
      const request = resource instanceof Request && !init ? resource : new Request(resource, init);
      if (!['GET', 'HEAD'].includes(request.method)) {
        return new Response('Method not allowed', { status: 405, headers: { Allow: 'GET, HEAD' } });
      }

      let pathname;
      try {
        pathname = decodeURIComponent(new URL(request.url).pathname);
      } catch {
        return new Response('Bad path', { status: 400 });
      }
      const parts = (pathname === '/' ? '/index.html' : pathname).split('/').filter(Boolean);
      const type = MIME[extname(parts.at(-1) ?? '')];
      if (!type || excludedDirectories.has(parts[0]) || parts.some(part => part.startsWith('.'))) {
        return new Response('Not found', { status: 404 });
      }
      const fingerprint = FINGERPRINTED_ASSET.exec(pathname)?.[1];
      let filename;
      let file;
      for (const assetRoot of fingerprint ? releaseRoots : releaseRoots.slice(0, 1)) {
        const directory = await assetRoot;
        if (!directory) continue;
        const candidate = await realpath(resolve(directory, ...parts)).catch(() => null);
        if (!candidate?.startsWith(directory + sep)) continue;
        const info = await stat(candidate).catch(() => null);
        if (!info?.isFile()) continue;
        filename = candidate;
        file = info;
        break;
      }
      if (!file) return new Response('Not found', { status: 404 });

      const revalidate = pathname === '/' || pathname.endsWith('.html') || pathname === '/data/characters.json';
      const headers = new Headers({
        'Accept-Ranges': 'bytes',
        'Cache-Control': fingerprint ? 'public, max-age=31536000, immutable' : revalidate ? 'public, no-cache' : 'no-store',
        'Content-Type': type,
      });
      if (fingerprint || revalidate) {
        const etag = fingerprint ? `"${fingerprint}"` : `W/"${file.ino}-${file.size}-${file.mtimeMs}"`;
        headers.set('ETag', etag);
        if (matchesETag(request, etag)) return new Response(null, { status: 304, headers });
      }
      headers.set('Content-Length', file.size);
      const rangeHeader = request.headers.get('Range');
      const range = byteRange(rangeHeader, file.size);
      if (rangeHeader && !range) {
        return new Response(null, { status: 416, headers: { 'Content-Range': `bytes */${file.size}` } });
      }
      if (range) {
        headers.set('Content-Range', `bytes ${range.start}-${range.end}/${file.size}`);
        headers.set('Content-Length', String(range.end - range.start + 1));
      }
      const body = request.method === 'HEAD' ? null : Readable.toWeb(createReadStream(filename, range ?? {}));
      return new Response(body, { status: range ? 206 : 200, headers });
    },
  };
}

async function main() {
  const { values } = parseArgs({
    options: {
      port: { type: 'string', default: '8787' },
      db: { type: 'string', default: ':memory:' },
      'assets-dir': { type: 'string' },
      'fallback-assets-dir': { type: 'string', multiple: true, default: [] },
      'song-pack': { type: 'string', multiple: true, default: [] },
      'song-pack-root': { type: 'string' },
    },
  });
  const port = Number(values.port);
  if (!Number.isInteger(port) || port < 0 || port > 65535 || values.port.trim() === '') {
    throw new RangeError('Expected --port to be an integer from 0 to 65535');
  }

  const deployment = deploymentOptions();

  const defaultAssets = fileURLToPath(new URL('../dist/client/', import.meta.url));
  const assetRoot = await realpath(resolve(values['assets-dir'] ?? defaultAssets)).catch(() => null);
  if (!assetRoot || (!values['assets-dir'] && !(await stat(resolve(assetRoot, 'index.html')).catch(() => null))?.isFile())) {
    throw new Error('Missing preview assets. Run node scripts/build-worker.mjs or set --assets-dir.');
  }
  const fallbackRoots = [...values['fallback-assets-dir']];
  if (process.env.BANGYIBA_FALLBACK_ASSETS_DIR) fallbackRoots.push(process.env.BANGYIBA_FALLBACK_ASSETS_DIR);
  const assets = localAssetBinding(assetRoot, fallbackRoots.map(directory => resolve(directory)));
  const packPaths = [...values['song-pack']];
  if (values['song-pack-root']) {
    const packRoot = await realpath(resolve(values['song-pack-root']));
    const children = await readdir(packRoot, { withFileTypes: true });
    packPaths.unshift(...children.filter(entry => entry.isDirectory() && Object.hasOwn(BAND_NAMES, entry.name))
      .map(entry => resolve(packRoot, entry.name)));
  }
  const packs = await Promise.all(packPaths.map(async path => {
    const root = await realpath(resolve(path));
    const preview = resolve(root, 'preview');
    await mkdir(preview, { recursive: true });
    return { root, assets: localAssetBinding(preview) };
  }));
  const getSongAssets = localSongPack(assets, packs, { baseRoot: assetRoot, recheckMs: 1000 });
  const databasePath = values.db === ':memory:' ? values.db : resolve(values.db);
  if (databasePath !== ':memory:') await mkdir(dirname(databasePath), { recursive: true });
  const DB = await openLocalD1(databasePath);
  if (databasePath !== ':memory:') {
    const recovered = await backfillHistoryDetails(DB);
    if (recovered) console.log(`Recovered ${recovered} game history details.`);
    const guestResults = await backfillGuestResults(DB);
    if (guestResults) console.log(`Recovered ${guestResults} guest game results.`);
  }
  const accountEmail = Object.fromEntries(['CLOUDFLARE_EMAIL_ACCOUNT_ID', 'CLOUDFLARE_EMAIL_API_TOKEN', 'ACCOUNT_EMAIL_FROM', 'ACCOUNT_EMAIL_CODE_SECRET']
    .filter(key => process.env[key]).map(key => [key, process.env[key]]));
  const host = '127.0.0.1';
  const server = createServer(async (incoming, outgoing) => {
    try {
      if (!proxyAuthorized(incoming.headers, deployment.key)) return outgoing.writeHead(403).end();
      const port = server.address().port;
      const requestHost = incoming.headers.host === `localhost:${port}` ? 'localhost' : host;
      if (!incoming.url?.startsWith('/') || incoming.url.startsWith('//')) return outgoing.writeHead(400).end();
      const url = new URL(incoming.url, deployment.origin ?? `http://${requestHost}:${port}`);
      if (deployment.base) {
        if (url.pathname === deployment.base) return outgoing.writeHead(308, { Location: `${deployment.base}/${url.search}` }).end();
        if (!url.pathname.startsWith(`${deployment.base}/`)) return outgoing.writeHead(404).end();
        url.pathname = url.pathname.slice(deployment.base.length);
      }
      const body = ['GET', 'HEAD'].includes(incoming.method) ? null : Readable.toWeb(incoming);
      const headers = new Headers(incoming.headers);
      headers.delete(ORIGIN_KEY_HEADER);
      if (deployment.origin) {
        const ip = headers.get(PROXY_IP_HEADER);
        headers.delete('CF-Connecting-IP');
        if (ip) headers.set('CF-Connecting-IP', ip);
      }
      headers.delete(PROXY_IP_HEADER);
      const request = new Request(url, {
        method: incoming.method,
        headers,
        body,
        duplex: 'half',
      });
      const activeAssets = usesSongPack(url.pathname) ? await getSongAssets() : assets;
      const response = await worker.fetch(request, { ASSETS: activeAssets, DB, ...accountEmail }, {
        waitUntil(promise) {
          Promise.resolve(promise).catch(error => console.error(error));
        },
      });
      for (const [name, value] of response.headers) {
        if (name !== 'set-cookie') outgoing.setHeader(name, value);
      }
      const cookies = response.headers.getSetCookie();
      if (cookies.length) outgoing.setHeader('Set-Cookie', cookies);
      outgoing.writeHead(response.status);
      if (response.body && incoming.method !== 'HEAD') {
        await pipeline(Readable.fromWeb(response.body), outgoing);
      } else {
        await response.body?.cancel();
        outgoing.end();
      }
    } catch (error) {
      console.error(error);
      if (!outgoing.headersSent) outgoing.writeHead(500);
      if (!outgoing.destroyed) outgoing.end();
    }
  });

  server.on('close', () => DB.close());
  server.on('error', error => {
    console.error(`Cannot listen on ${host}:${port} (${error.message})`);
    DB.close();
    process.exitCode = 1;
  });
  for (const signal of ['SIGINT', 'SIGTERM']) process.once(signal, () => server.close());
  server.listen(port, host, () => console.log(`Bangyiba listening at http://${host}:${server.address().port}${deployment.base}/`));
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) await main();
