import { cp, mkdir, mkdtemp, readFile, readdir, rename, rm, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('../', import.meta.url));
const dist = join(root, 'dist');
const hostingPath = join(root, '.openai', 'hosting.json');
const hosting = JSON.parse(await readFile(hostingPath, 'utf8'));
if (!hosting.project_id || hosting.static != null || hosting.d1 !== 'DB') {
  throw new Error('Expected a Sites Worker manifest with the DB binding');
}

const output = await mkdtemp(join(root, '.worker-build-'));
try {
  const worker = join(output, 'server');
  const client = join(output, 'client');
  const metadata = join(output, '.openai');
  await Promise.all([
    mkdir(join(worker, 'dist'), { recursive: true }),
    mkdir(client),
    mkdir(metadata),
  ]);

  const existing = await readdir(dist, { withFileTypes: true });
  const assets = existing.filter(({ name }) => (
    !name.startsWith('.') && !['client', 'server', 'local-media'].includes(name)
  ));
  await Promise.all([
    ...assets.map(({ name }) => cp(join(dist, name), join(client, name), { recursive: true })),
    cp(join(root, 'server'), join(worker, 'server'), { recursive: true }),
    cp(join(dist, 'game.mjs'), join(worker, 'dist', 'game.mjs')),
    cp(join(dist, 'audio.mjs'), join(worker, 'dist', 'audio.mjs')),
    cp(hostingPath, join(metadata, 'hosting.json')),
    cp(join(root, 'drizzle'), join(metadata, 'drizzle'), { recursive: true }),
  ]);
  await readFile(join(worker, 'server', 'index.mjs'));
  await readFile(join(client, 'index.html'));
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
