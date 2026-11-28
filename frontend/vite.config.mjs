import { fileURLToPath } from 'node:url';
import { defineConfig } from 'vite';

const frontend = fileURLToPath(new URL('./', import.meta.url));
const dist = fileURLToPath(new URL('../dist/', import.meta.url));
const api = process.env.BANGYIBA_DEV_API ?? 'http://127.0.0.1:8787';
const prefix = (process.env.BANGYIBA_BASE_PATH ?? '').trim().replace(/^\/+|\/+$/g, '');
const base = prefix ? `/${prefix}/` : '/';

export default defineConfig({
  base,
  publicDir: false,
  esbuild: {
    jsx: 'automatic',
  },
  build: {
    outDir: fileURLToPath(new URL('../dist/react-ui/', import.meta.url)),
    emptyOutDir: true,
  },
  server: {
    host: '127.0.0.1',
    strictPort: true,
    fs: { allow: [frontend, dist] },
    proxy: Object.fromEntries(['api', 'data', 'audio', 'source'].map(path => [base + path, {
      target: api,
      rewrite: url => url.slice(base.length - 1),
    }])),
  },
});
