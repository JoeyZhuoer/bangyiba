import assert from 'node:assert/strict';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { localSongPack } from '../scripts/local-song-pack.mjs';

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
  const fetch = async path => (await getAssets()).fetch(new Request(new URL(path, ORIGIN)));
  assert.deepEqual(await (await fetch('/data/songs.json')).json(), { catalog: [ave, collectionTrack, gameTrack, piano, millsage] });
  let published = await (await fetch('/data/published-tracks.json')).json();
  assert.deepEqual(Object.keys(published), [ave.id]);
  for (const path of Object.values(published[ave.id])) {
    assert.equal(await (await fetch(path)).text(), 'ave');
  }
  assert.equal((await fetch('/audio/catalog/millsage-everscape-drums.webm')).status, 404);

  await millsagePack.add(millsage.id, ['drums']);
  await avePack.add(piano.id, ['keys']);
  published = await (await fetch('/data/published-tracks.json')).json();
  assert.deepEqual(Object.keys(published), [ave.id, piano.id, millsage.id]);
  assert.deepEqual(Object.keys(published[piano.id]), ['keys', 'vocals']);
  assert.deepEqual(Object.keys(published[millsage.id]), ['drums', 'bass', 'vocals']);
  assert.equal((await fetch('/audio/catalog/millsage-everscape-guitar.webm')).status, 404);
  for (const path of Object.values(published[millsage.id])) {
    assert.equal(await (await fetch(path)).text(), 'millsage');
  }
  assert.deepEqual(await (await base.fetch(new Request(ORIGIN + '/data/published-tracks.json'))).json(), {});
});
