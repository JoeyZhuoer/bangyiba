import assert from 'node:assert/strict';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { localAssetBinding } from '../scripts/dev-server.mjs';
import { localSongPack, usesSongPack } from '../scripts/local-song-pack.mjs';

const ORIGIN = 'http://127.0.0.1';
const TRACKS = ['drums', 'bass', 'keys', 'guitar', 'vocals'];
const ave = { id: 'killkiss', title: 'KiLLKiSS', band: 'ave-mujica', aliases: [], source: 'https://example.com/ave' };
const collectionTrack = {
  id: 'the-whole-blue-world', title: 'The Whole Blue World', band: 'ave-mujica',
  aliases: [], source: 'https://example.com/collection', albums: [], debutCompilation: 'Ave Música',
};
const millsage = { id: 'millsage-everscape', title: 'everscape', band: 'millsage', aliases: [], source: 'https://example.com/millsage' };
const gameTrack = {
  id: 'limelight', title: 'ライムライト', band: 'poppin-party', aliases: [],
  source: 'https://example.com/game', gameRelease: true,
};
const piano = { id: 'piano', title: 'Piano', band: 'ave-mujica', aliases: [],
  source: 'https://example.com/piano', openingTrack: 'keys' };

test('merges multiple local packs while keeping each complete clip set together', async t => {
  const root = await mkdtemp(join(tmpdir(), 'bangyiba-song-packs-'));
  t.after(() => rm(root, { recursive: true, force: true }));

  const base = {
    async fetch(request) {
      const path = new URL(request.url).pathname;
      if (path === '/data/songs.json') return Response.json({ catalog: [ave] });
      if (path === '/data/published-tracks.json') return Response.json({});
      return new Response(null, { status: 404 });
    },
  };

  async function makePack(name, catalog) {
    const packRoot = join(root, name);
    const dir = join(packRoot, 'preview', 'audio', 'catalog');
    await mkdir(dir, { recursive: true });
    await writeFile(join(packRoot, 'catalog.json'), JSON.stringify(catalog));
    return {
      root: packRoot,
      assets: { fetch: async () => new Response(name) },
      add: (id, tracks) => Promise.all(tracks.map(track => writeFile(join(dir, id + '-' + track + '.webm'), name))),
    };
  }

  const avePack = await makePack('ave', [collectionTrack, gameTrack, piano]);
  const millsagePack = await makePack('millsage', [millsage]);
  await Promise.all([
    avePack.add(ave.id, TRACKS),
    avePack.add(millsage.id, ['guitar']),
    avePack.add(piano.id, ['vocals']),
    millsagePack.add(millsage.id, ['bass', 'vocals']),
    millsagePack.add(ave.id, ['bass']),
  ]);

  const getAssets = localSongPack(base, [avePack, millsagePack]);
  const fetch = async (path, options) => (await getAssets()).fetch(new Request(new URL(path, ORIGIN), options));
  const songPath = '/data/songs.json';
  const trackPath = '/data/published-tracks.json';
  const initialSongs = await fetch(songPath);
  const initialTracks = await fetch(trackPath);
  const revision = initialSongs.headers.get('x-bangyiba-catalog-revision');
  const previousTag = initialSongs.headers.get('etag');
  assert.match(revision, /^[0-9a-f]{64}$/);
  assert.equal(initialTracks.headers.get('x-bangyiba-catalog-revision'), revision);
  assert.notEqual(initialTracks.headers.get('etag'), previousTag);
  assert.equal(initialTracks.headers.get('cache-control'), 'public, no-cache');
  const validation = await fetch(songPath, { method: 'HEAD', headers: { 'If-None-Match': `"other", W/${previousTag}` } });
  assert.equal(validation.status, 304);
  assert.equal(validation.headers.get('etag'), previousTag);
  assert.equal(validation.headers.get('x-bangyiba-catalog-revision'), revision);
  assert.equal(await validation.text(), '');
  assert.deepEqual(await initialSongs.json(), { catalog: [ave, collectionTrack, gameTrack, piano, millsage] });
  let published = await initialTracks.json();
  assert.deepEqual(Object.keys(published), [ave.id]);
  for (const path of Object.values(published[ave.id])) {
    assert.equal(await (await fetch(path)).text(), 'ave');
  }
  assert.equal((await fetch('/audio/catalog/millsage-everscape-drums.webm')).status, 404);

  await millsagePack.add(millsage.id, ['drums']);
  await avePack.add(piano.id, ['keys']);
  const changedSongs = await fetch(songPath, { headers: { 'If-None-Match': previousTag } });
  const changedTracks = await fetch(trackPath);
  assert.equal(changedSongs.status, 200);
  assert.notEqual(changedSongs.headers.get('etag'), previousTag);
  assert.notEqual(changedSongs.headers.get('x-bangyiba-catalog-revision'), revision);
  assert.equal(changedTracks.headers.get('x-bangyiba-catalog-revision'), changedSongs.headers.get('x-bangyiba-catalog-revision'));
  assert.deepEqual(await changedSongs.json(), { catalog: [ave, collectionTrack, gameTrack, piano, millsage] });
  published = await changedTracks.json();
  assert.deepEqual(Object.keys(published), [ave.id, piano.id, millsage.id]);
  assert.deepEqual(Object.keys(published[piano.id]), ['keys', 'vocals']);
  assert.deepEqual(Object.keys(published[millsage.id]), ['drums', 'bass', 'vocals']);
  assert.equal((await fetch('/audio/catalog/millsage-everscape-guitar.webm')).status, 404);
  for (const path of Object.values(published[millsage.id])) {
    assert.equal(await (await fetch(path)).text(), 'millsage');
  }
  assert.deepEqual(await (await base.fetch(new Request(ORIGIN + '/data/published-tracks.json'))).json(), {});
});

test('stable song asset bindings coalesce concurrent work and still pick up later catalog changes', async t => {
  const root = await mkdtemp(join(tmpdir(), 'bangyiba-catalog-recheck-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  const catalog = join(root, 'catalog.json');
  await writeFile(catalog, '[]');
  let now = 1_000;
  t.mock.method(Date, 'now', () => now);
  let reads = 0;
  const base = {
    fetch(request) {
      reads += 1;
      return Response.json(new URL(request.url).pathname === '/data/songs.json' ? { catalog: [] } : {});
    },
  };
  const getAssets = localSongPack(base, [{ root, assets: base }], { recheckMs: 1000 });
  const [first, second, third] = await Promise.all([getAssets(), getAssets(), getAssets()]);
  assert.equal(second, first);
  assert.equal(third, first);
  assert.equal(reads, 2);
  await writeFile(catalog, JSON.stringify([ave]));
  now += 999;
  assert.equal(await getAssets(), first);
  assert.equal(reads, 2);
  now += 1;
  const updated = await getAssets();
  assert.notEqual(updated, first);
  assert.equal(reads, 4);
  assert.deepEqual(await (await updated.fetch(ORIGIN + '/data/songs.json')).json(), { catalog: [ave] });
});

test('serves a verified fever mix through the private binding without labeling public catalog entries', async t => {
  const root = await mkdtemp(join(tmpdir(), 'bangyiba-fever-pack-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  const preview = join(root, 'preview');
  const folder = join(preview, 'audio', 'fever');
  const src = '/audio/fever/killkiss-0000000000000001.webm';
  const base = {
    async fetch(request) {
      const path = new URL(request.url).pathname;
      if (path === '/data/songs.json') return Response.json({ catalog: [ave, millsage, piano] });
      if (path === '/data/published-tracks.json') return Response.json({});
      return new Response(null, { status: 404 });
    },
  };
  await mkdir(folder, { recursive: true });
  const getAssets = localSongPack(base, [{ root, assets: localAssetBinding(preview) }]);
  await writeFile(join(root, 'fever.json'), JSON.stringify({
    killkiss: { src, duration: 12, sourceFile: 'private.flac', startSeconds: 35 },
    [millsage.id]: { src, duration: 12 },
    piano: { src: '/audio/fever/piano-0000000000000002.webm', duration: 12 },
  }));
  const before = await getAssets();
  assert.deepEqual(await (await before.fetch(ORIGIN + '/data/fever-clips.json')).json(), {});
  await writeFile(join(folder, src.split('/').at(-1)), 'original mix');
  const after = await getAssets();
  const catalog = await (await after.fetch(ORIGIN + '/data/songs.json')).json();
  assert.deepEqual(catalog, { catalog: [ave, millsage, piano] });
  const data = await after.fetch(ORIGIN + '/data/fever-clips.json');
  assert.equal(data.headers.get('cache-control'), 'no-store');
  assert.deepEqual(await data.json(), { killkiss: { src, duration: 12 } });
  const clip = await after.fetch(ORIGIN + src);
  assert.equal(clip.headers.get('content-type'), 'audio/webm');
  assert.equal(await clip.text(), 'original mix');

  const extended = '/audio/fever/killkiss-0000000000000003.webm';
  await writeFile(join(folder, extended.split('/').at(-1)), 'extended mix');
  await writeFile(join(root, 'fever.json'), JSON.stringify({ killkiss: { src: extended, duration: 30 } }));
  const updated = await getAssets();
  assert.deepEqual(await (await updated.fetch(ORIGIN + '/data/fever-clips.json')).json(),
    { killkiss: { src: extended, duration: 30 } });
  assert.equal(await (await updated.fetch(ORIGIN + src)).text(), 'original mix');
});

test('only catalog, audio and quiz routes require the song-pack binding', () => {
  for (const pathname of [
    '/', '/index.html', '/assets/index-a12bcDEF.js', '/data/characters.json', '/api/online/health', '/api/online/stamp',
    '/api/account/session', '/api/account/history-detail', '/api/leaderboard',
  ]) {
    assert.equal(usesSongPack(pathname), false, pathname);
  }
  for (const pathname of [
    '/data/songs.json', '/data/published-tracks.json', '/audio/catalog/killkiss-drums.webm',
    '/api/solo/start', '/api/solo/audio', '/api/online/room', '/api/online/audio',
  ]) {
    assert.equal(usesSongPack(pathname), true, pathname);
  }
});

test('static cache and fallback distinguish versioned assets, HTML and audio ranges', async t => {
  const root = await mkdtemp(join(tmpdir(), 'bangyiba-release-assets-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  const active = join(root, 'current');
  const previous = join(root, 'previous');
  async function file(release, path, contents) {
    const segments = path.split('/');
    const name = segments.pop();
    const directory = join(release, ...segments);
    await mkdir(directory, { recursive: true });
    await writeFile(join(directory, name), contents);
  }
  await Promise.all([
    file(active, 'index.html', '<p>current</p>'),
    file(active, 'assets/common-a12bcDEF.js', 'current'),
    file(active, 'assets/raw.js', 'raw'),
    file(active, 'assets/page-a12bcDEF.html', 'current html'),
    file(active, 'audio/catalog/clip-a12bcDEF.webm', '0123456789'),
    file(previous, 'index.html', '<p>previous</p>'),
    file(previous, 'assets/common-a12bcDEF.js', 'previous'),
    file(previous, 'assets/old-chunk-a1_b2-Cd.js', 'previous chunk'),
    file(previous, 'assets/old-raw.js', 'previous raw'),
    file(previous, 'assets/old-page-a12bcDEF.html', 'previous html'),
    file(previous, 'audio/catalog/old-a12bcDEF.webm', 'previous audio'),
  ]);
  const binding = localAssetBinding(active, [previous]);
  const fetch = (path, options) => binding.fetch(ORIGIN + path, options);
  const html = await fetch('/');
  assert.equal(html.headers.get('cache-control'), 'public, no-cache');
  assert.equal(await html.text(), '<p>current</p>');
  assert.equal((await fetch('/', { headers: { 'If-None-Match': html.headers.get('etag') } })).status, 304);
  await rm(join(active, 'index.html'));
  assert.equal((await fetch('/')).status, 404);

  const immutable = 'public, max-age=31536000, immutable';
  const regular = await fetch('/assets/common-a12bcDEF.js');
  assert.equal(regular.headers.get('cache-control'), immutable);
  assert.equal(await regular.text(), 'current');
  const old = await fetch('/assets/old-chunk-a1_b2-Cd.js');
  assert.equal(old.headers.get('cache-control'), immutable);
  assert.equal(await old.text(), 'previous chunk');
  assert.equal((await fetch('/assets/raw.js')).headers.get('cache-control'), 'no-store');
  assert.equal((await fetch('/assets/page-a12bcDEF.html')).headers.get('cache-control'), 'public, no-cache');
  assert.equal((await fetch('/assets/old-page-a12bcDEF.html')).status, 404);
  assert.equal((await fetch('/assets/old-raw.js')).status, 404);
  assert.equal((await fetch('/audio/catalog/old-a12bcDEF.webm')).status, 404);

  const audio = '/audio/catalog/clip-a12bcDEF.webm';
  const clip = await fetch(audio, { headers: { Range: 'bytes=2-5' } });
  assert.equal(clip.status, 206);
  assert.equal(clip.headers.get('cache-control'), 'no-store');
  assert.equal(clip.headers.get('content-range'), 'bytes 2-5/10');
  assert.equal(await clip.text(), '2345');
  const head = await fetch(audio, { method: 'HEAD' });
  assert.equal(head.headers.get('content-length'), '10');
  assert.equal(await head.text(), '');
  assert.equal((await fetch(audio, { headers: { Range: 'bytes=50-' } })).status, 416);
});
