import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';

const root = path.resolve(import.meta.dirname, '..');
const read = (rel: string) => fs.readFileSync(path.join(root, rel), 'utf8');

test('muat awal: font tidak render-blocking, chunk digabung, tab pertama preload, SW aman', () => {
  const html = read('index.html');
  assert.ok(!html.includes('fonts.googleapis.com/css2'), 'stylesheet font eksternal memblokir render');

  const main = read('src/main.tsx');
  assert.ok(main.includes('requestIdleCallback'), 'pekerjaan tidak kritis ditunda idle');
  assert.ok(main.includes("navigator.serviceWorker.register('/sw.js')"));
  assert.ok(main.includes('fonts.googleapis.com/css2'), 'font tetap dimuat async');

  const vite = read('vite.config.ts');
  assert.ok(vite.includes("tags: ['$initial' as const]"), 'chunk shell digabung satu request');
  assert.ok(vite.includes('experimentalInlineCommonChunks'), 'chunk bersama kecil di-inline');
  assert.ok(vite.includes('SetupChannel|StyleReferenceAnalyzerForm'), 'tab pertama di-preload');
  assert.ok(vite.includes("url.pathname.startsWith('/api/')"), 'API tidak di-cache SW');
  assert.ok(vite.includes("endsWith('.wasm')"), 'ffmpeg wasm tidak di-cache SW');
});
