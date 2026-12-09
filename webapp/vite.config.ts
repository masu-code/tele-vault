/// <reference types="vitest/config" />
import react from '@vitejs/plugin-react';
import { defineConfig, type Plugin } from 'vite';

/**
 * The page's Content-Security-Policy (also sent as a header by vercel.json,
 * where `frame-ancestors` takes effect; browsers ignore it in a meta tag).
 * Wasm crypto needs 'wasm-unsafe-eval'; Telegram is reached only over
 * wss://*.web.telegram.org.
 */
export const CSP = [
  "default-src 'self'",
  "script-src 'self' 'wasm-unsafe-eval'",
  "connect-src 'self' wss://*.web.telegram.org",
  "img-src 'self' blob: data:",
  "media-src 'self' blob:",
  "worker-src 'self' blob:",
  "style-src 'self' 'unsafe-inline'",
  "font-src 'self'",
  "object-src 'none'",
  "base-uri 'none'",
  "form-action 'none'",
].join('; ');

/** Injects the CSP meta tag into the built index.html only (dev HMR uses inline scripts). */
function cspPlugin(): Plugin {
  return {
    name: 'televault-csp',
    apply: 'build',
    transformIndexHtml() {
      return [{ tag: 'meta', attrs: { 'http-equiv': 'Content-Security-Policy', content: CSP }, injectTo: 'head-prepend' }];
    },
  };
}

// Fixture mode (`npm run dev:fixtures`, i.e. `--mode fixtures`) serves the
// golden fixtures exported from Dart instead of talking to Telegram; see
// src/fixtures/fixtureVault.ts. Other builds never include them.
export default defineConfig(({ mode }) => ({
  plugins: [react(), cspPlugin()],
  // mtcute's Wasm crypto is located with `new URL('./mtcute.wasm', import.meta.url)`,
  // which dependency pre-bundling would break.
  optimizeDeps: { exclude: ['@mtcute/wasm'] },
  worker: { format: 'es' },
  build: { target: 'es2022' },
  define: {
    __TV_FIXTURE_MODE__: JSON.stringify(mode === 'fixtures'),
  },
  test: {
    environment: 'node',
    include: ['test/**/*.test.ts'],
  },
}));
