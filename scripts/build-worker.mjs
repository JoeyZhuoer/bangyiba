import { spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import { cp, mkdir, mkdtemp, readFile, readdir, rename, rm, stat, writeFile } from 'node:fs/promises';
import { dirname, extname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { buildSourceOffer, sourceOfferRevision } from './build-source-offer.mjs';

const root = fileURLToPath(new URL('../', import.meta.url));
const dist = join(root, 'dist');
const frontend = join(root, 'frontend');
const hostingPath = join(root, '.openai', 'hosting.json');
const { values } = parseArgs({ options: {
  'source-offer': { type: 'boolean' },
  'match-voice-dir': { type: 'string' },
} });
const matchVoiceExtensions = new Set(['.mp3', '.m4a', '.ogg', '.wav', '.webm']);
// Full-combo clip names use the Japanese game's character IDs. See Bestdori's character catalog.
const fullComboClip = /^full_combo_(\d{3})_\d{2}\.[^.]+$/i;
const fullComboBands = [
  'poppin-party', 'afterglow', 'hello-happy-world', 'pastel-palettes',
  'roselia', 'morfonica', 'raise-a-suilen', 'mygo',
];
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

async function copyVoiceClips(client, directory, optional, onClip) {
  const entries = await readdir(directory, { withFileTypes: true }).catch(error => {
    if (error.code === 'ENOENT' && optional) return [];
    throw new Error(`Cannot read match voice directory ${directory}: ${error.message}`, { cause: error });
  });
  const names = entries
    .filter(entry => entry.isFile() && !entry.name.startsWith('.') && matchVoiceExtensions.has(extname(entry.name).toLowerCase()))
    .map(entry => entry.name)
    .sort();
  const voicePaths = new Set();
  const voiceFolder = 'audio/match-voices';
  if (names.length) await mkdir(join(client, voiceFolder), { recursive: true });
  for (const name of names) {
    const audio = await readFile(join(directory, name));
    const filename = createHash('sha256').update(audio).digest('hex') + extname(name).toLowerCase();
    const voicePath = `${voiceFolder}/${filename}`;
    onClip?.(name, voicePath);
    if (voicePaths.has(voicePath)) continue;
    await writeFile(join(client, voicePath), audio);
    voicePaths.add(voicePath);
  }
  return [...voicePaths];
}

async function packageMatchVoices(client) {
  const configuredPath = values['match-voice-dir'];
  if (configuredPath !== undefined && !configuredPath.trim()) throw new Error('--match-voice-dir requires a directory.');
  const directory = resolve(configuredPath ?? join(root, 'local-media', 'match-voices'));
  const opening = await copyVoiceClips(client, directory, configuredPath === undefined);
  const byBand = new Map();
  const success = await copyVoiceClips(client, join(directory, 'success'), true, (name, path) => {
    const characterId = Number(fullComboClip.exec(name)?.[1]);
    const band = fullComboBands[Math.floor((characterId - 1) / 5)];
    if (!band) return;
    if (!byBand.has(band)) byBand.set(band, new Set());
    byBand.get(band).add(path);
  });
  const successByBand = Object.fromEntries(Array.from(byBand, ([band, paths]) => [band, [...paths]]));
  const failure = await copyVoiceClips(client, join(directory, 'failure'), true);
  await writeFile(join(client, 'data', 'match-voices.json'), JSON.stringify(opening) + '\n');
  await writeFile(join(client, 'data', 'result-voices.json'), JSON.stringify({ success, failure, successByBand }) + '\n');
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
    cp(join(dist, 'catalog-search.mjs'), join(worker, 'dist', 'catalog-search.mjs')),
    cp(join(dist, 'search-terms.mjs'), join(worker, 'dist', 'search-terms.mjs')),
    cp(join(dist, 'audio.mjs'), join(worker, 'dist', 'audio.mjs')),
    cp(join(dist, 'voice-quiz.mjs'), join(worker, 'dist', 'voice-quiz.mjs')),
    cp(join(dist, 'bands.mjs'), join(worker, 'dist', 'bands.mjs')),
    cp(join(dist, 'song-difficulty.mjs'), join(worker, 'dist', 'song-difficulty.mjs')),
    cp(join(dist, 'song-pools.mjs'), join(worker, 'dist', 'song-pools.mjs')),
    cp(join(dist, 'song-weights.mjs'), join(worker, 'dist', 'song-weights.mjs')),
    cp(join(dist, 'stamps.mjs'), join(worker, 'dist', 'stamps.mjs')),
    cp(hostingPath, join(metadata, 'hosting.json')),
    cp(join(root, 'drizzle'), join(metadata, 'drizzle'), { recursive: true }),
  ]);
  await packageMatchVoices(client);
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
        run_worker_first: ['/api/*', '/data/fever-clips.json', '/audio/fever/*'],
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
