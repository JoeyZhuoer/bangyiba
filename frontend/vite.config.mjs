import { fileURLToPath } from 'node:url';
import { defineConfig } from 'vite';

const frontend = fileURLToPath(new URL('./', import.meta.url));
const dist = fileURLToPath(new URL('../dist/', import.meta.url));
const api = process.env.BANGYIBA_DEV_API ?? 'http://127.0.0.1:8787';

export default defineConfig({
  base: '/',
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
    proxy: {
      '/api': api,
      '/data': api,
      '/audio': api,
      '/source': api,
    },
  },
});
