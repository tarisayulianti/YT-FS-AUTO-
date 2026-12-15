import tailwindcss from '@tailwindcss/vite';
import react from '@vitejs/plugin-react';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { defineConfig, type Plugin } from 'vite';

const rootDir = path.dirname(fileURLToPath(import.meta.url));

/**
 * Tunnel ke HP lambat (~1 dtk/request): kurangi jumlah request muat awal.
 * - Chunk shell digabung satu (grup $initial), chunk bersama kecil di-inline.
 * - Chunk tab pertama (SetupChannel) di-modulepreload dari HTML agar
 *   diunduh paralel dengan shell, bukan menunggu JS shell selesai parse.
 * - Service worker cache-first hanya untuk aset ber-hash (nama berubah tiap
 *   build, jadi tidak basi); navigasi network-first, API tidak di-cache,
 *   ffmpeg wasm 31MB tidak pernah di-cache/di-precache.
 */
function initialLoadPlugin(): Plugin {
  return {
    name: 'faceless-initial-load',
    apply: 'build',
    enforce: 'post',
    generateBundle: {
      order: 'post',
      handler(_options, bundle) {
      const fileNames = Object.keys(bundle);
      const firstTabChunks = fileNames.filter((name) =>
        /assets\/(SetupChannel|StyleReferenceAnalyzerForm)-[^/]+\.js$/.test(name)
      );
      const htmlAsset = bundle['index.html'];
      if (htmlAsset && htmlAsset.type === 'asset') {
        const preload = firstTabChunks
          .map((name) => `    <link rel="modulepreload" crossorigin href="/${name}">`)
          .join('\n');
        htmlAsset.source = String(htmlAsset.source).replace(
          '</head>',
          `${preload}\n  </head>`
        );
      }
      const critical = fileNames.filter(
        (name) =>
          name.startsWith('assets/') &&
          !name.includes('ffmpeg') &&
          (firstTabChunks.includes(name) ||
            /assets\/(index|faceless-studio-vm|rolldown-runtime)-[^/]+\.(js|css)$/.test(name))
      );
      let hash = 0;
      for (const ch of fileNames.join('|')) hash = (hash * 31 + ch.charCodeAt(0)) >>> 0;
      const version = hash.toString(36);
      const precache = ['/', ...critical.map((name) => `/${name}`)];
      const sw = [
        `const CACHE = 'faceless-studio-${version}';`,
        `const PRECACHE = ${JSON.stringify(precache)};`,
        `self.addEventListener('install', (event) => {`,
        `  event.waitUntil(caches.open(CACHE).then((cache) => cache.addAll(PRECACHE)).then(() => self.skipWaiting()));`,
        `});`,
        `self.addEventListener('activate', (event) => {`,
        `  event.waitUntil(caches.keys().then((keys) => Promise.all(keys.filter((k) => k !== CACHE).map((k) => caches.delete(k)))).then(() => self.clients.claim()));`,
        `});`,
        `self.addEventListener('fetch', (event) => {`,
        `  const url = new URL(event.request.url);`,
        `  if (event.request.method !== 'GET' || url.origin !== self.location.origin) return;`,
        `  if (url.pathname.startsWith('/api/')) return;`,
        `  if (url.pathname.includes('ffmpeg') || url.pathname.endsWith('.wasm')) return;`,
        `  if (event.request.mode === 'navigate') {`,
        `    event.respondWith(fetch(event.request).then((res) => {`,
        `      const copy = res.clone();`,
        `      caches.open(CACHE).then((cache) => cache.put('/', copy));`,
        `      return res;`,
        `    }).catch(() => caches.match('/')));`,
        `    return;`,
        `  }`,
        `  if (url.pathname.startsWith('/assets/')) {`,
        `    event.respondWith(caches.match(event.request).then((hit) => hit || fetch(event.request).then((res) => {`,
        `      if (res.ok) { const copy = res.clone(); caches.open(CACHE).then((cache) => cache.put(event.request, copy)); }`,
        `      return res;`,
        `    })));`,
        `  }`,
        `});`,
        ``,
      ].join('\n');
        this.emitFile({ type: 'asset', fileName: 'sw.js', source: sw });
      },
    },
  };
}

export default defineConfig(() => {
  return {
    plugins: [react(), tailwindcss(), initialLoadPlugin()],
    resolve: {
      alias: {
        '@': path.resolve(rootDir, '.'),
        '@shared': path.resolve(rootDir, 'shared'),
      },
    },
    server: {
      hmr: process.env.DISABLE_HMR !== 'true',
      watch: process.env.DISABLE_HMR === 'true' ? null : {},
    },
    optimizeDeps: {
      exclude: ['@ffmpeg/ffmpeg', '@ffmpeg/core'],
    },
    build: {
      // Chunk initial sengaja digabung: di tunnel ~1 dtk/request, 1 request
      // besar lebih cepat daripada banyak request kecil.
      chunkSizeWarningLimit: 800,
      rolldownOptions: {
        preserveEntrySignatures: false as const,
        output: {
          codeSplitting: {
            groups: [{ name: 'initial', tags: ['$initial' as const] }],
            experimentalInlineCommonChunks: { maxSize: 30000 },
          },
        },
      },
    },
  };
});
