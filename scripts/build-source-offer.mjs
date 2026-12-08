import { execFile } from 'node:child_process';
import { mkdir } from 'node:fs/promises';
import { dirname } from 'node:path';
import { promisify } from 'node:util';

const exec = promisify(execFile);
const sourcePaths = [
  'frontend/',
  'dist/audio.mjs',
  'dist/voice-quiz.mjs',
  'dist/bands.mjs',
  'dist/catalog-search.mjs',
  'dist/daily.mjs',
  'dist/game.mjs',
  'dist/search-terms.mjs',
  'dist/song-difficulty.mjs',
  'dist/song-pools.mjs',
  'dist/song-search.mjs',
  'dist/song-weights.mjs',
  'dist/stamps.mjs',
  'dist/data/',
];

async function git(root, args) {
  const { stdout } = await exec('git', ['--no-optional-locks', ...args], { cwd: root });
  return stdout.trim();
}

export async function sourceOfferRevision(root) {
  const changes = await git(root, ['status', '--porcelain', '--untracked-files=all']);
  if (changes) {
    throw new Error('Commit the release source before building with --source-offer.');
  }
  return git(root, ['rev-parse', '--verify', 'HEAD^{commit}']);
}

export async function buildSourceOffer(root, revision, destination) {
  if (await sourceOfferRevision(root) !== revision) {
    throw new Error('The source revision changed while building the release.');
  }
  await mkdir(dirname(destination), { recursive: true });
  await git(root, [
    'archive', '--format=tar.gz', '--prefix=bangyiba/', `--output=${destination}`,
    revision, '--', ...sourcePaths,
  ]);
}
