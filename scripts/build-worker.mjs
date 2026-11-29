import { spawn } from 'node:child_process';
import { cp, mkdir, mkdtemp, readFile, rename, rm, stat, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { buildSourceOffer, sourceOfferRevision } from './build-source-offer.mjs';

const root = fileURLToPath(new URL('../', import.meta.url));
const dist = join(root, 'dist');
const frontend = join(root, 'frontend');
const hostingPath = join(root, '.openai', 'hosting.json');
const { values } = parseArgs({ options: { 'source-offer': { type: 'boolean' } } });
const hosting = JSON.parse(await readFile(hostingPath, 'utf8'));
if (!hosting.project_id || hosting.static != null || hosting.d1 !== 'DB') {
  throw new Error('Expected a Sites Worker manifest with the DB binding');
}
const revision = values['source-offer'] ? await sourceOfferRevision(root) : null;

function buildFrontend(destination) {
  return new Promise((resolve, reject) => {
    const child = spawn('npm', ['--prefix', frontend, 'run', 'build', '--', '--outDir', destination], {
      cwd: root,
      env: { ...process.env, VITE_SOURCE_REVISION: revision ?? '' },
      stdio: 'inherit',
    });
    child.once('error', reject);
    child.once('close', code => {
      if (code === 0) resolve();
      else reject(new Error('React build failed. Install dependencies with npm --prefix frontend ci.'));
    });
  });
}

const output = await mkdtemp(join(root, '.worker-build-'));
try {
  const worker = join(output, 'server');
  const client = join(output, 'client');
  const metadata = join(output, '.openai');
  await Promise.all([
    mkdir(join(worker, 'dist'), { recursive: true }),
    mkdir(metadata),
  ]);
  await buildFrontend(client);

  const audio = join(dist, 'audio');
  const audioInfo = await stat(audio).catch(error => {
    if (error.code !== 'ENOENT') throw error;
    return null;
  });
  await Promise.all([
    cp(join(dist, 'data'), join(client, 'data'), { recursive: true }),
    audioInfo ? cp(audio, join(client, 'audio'), { recursive: true }) : null,
    cp(join(root, 'server'), join(worker, 'server'), { recursive: true }),
    cp(join(dist, 'game.mjs'), join(worker, 'dist', 'game.mjs')),
    cp(join(dist, 'audio.mjs'), join(worker, 'dist', 'audio.mjs')),
    cp(join(dist, 'bands.mjs'), join(worker, 'dist', 'bands.mjs')),
    cp(join(dist, 'song-difficulty.mjs'), join(worker, 'dist', 'song-difficulty.mjs')),
    cp(join(dist, 'song-pools.mjs'), join(worker, 'dist', 'song-pools.mjs')),
    cp(join(dist, 'song-weights.mjs'), join(worker, 'dist', 'song-weights.mjs')),
    cp(join(dist, 'stamps.mjs'), join(worker, 'dist', 'stamps.mjs')),
    cp(hostingPath, join(metadata, 'hosting.json')),
    cp(join(root, 'drizzle'), join(metadata, 'drizzle'), { recursive: true }),
  ]);
  await readFile(join(worker, 'server', 'index.mjs'));
  await readFile(join(client, 'index.html'));
  if (revision) {
    await buildSourceOffer(root, revision, join(client, 'source', 'bangyiba-source.tar.gz'));
  }
  await Promise.all([
    writeFile(join(worker, 'index.js'), "export { default } from './server/index.mjs';\n"),
    writeFile(join(worker, 'wrangler.json'), JSON.stringify({
      name: 'bangyiba',
      main: 'index.js',
      compatibility_date: '2026-11-25',
      assets: {
        directory: '../client',
        binding: 'ASSETS',
        run_worker_first: ['/api/*'],
      },
    }, null, 2) + '\n'),
  ]);

  for (const name of ['client', 'server', '.openai']) {
    const destination = join(dist, name);
    await mkdir(dirname(destination), { recursive: true });
    await rm(destination, { force: true, recursive: true });
    await rename(join(output, name), destination);
  }
  console.log('Built dist/server/index.js and dist/client/');
} finally {
  await rm(output, { force: true, recursive: true });
}
