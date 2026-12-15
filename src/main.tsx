import { createRoot } from 'react-dom/client';
import './index.css';
import { ErrorBoundary } from './ui/components/ErrorBoundary';
import { bootServerStorage } from './state/bootStorage';

// Data dari server harus sudah masuk cache localStorage SEBELUM state
// aplikasi dibaca, jadi aplikasi dimuat setelah hidrasi (maks ~6 detik).
void (async () => {
  await bootServerStorage();
  const { default: App } = await import('./App.tsx');
  createRoot(document.getElementById('root')!).render(
    <ErrorBoundary>
      <App />
    </ErrorBoundary>
  );
})();

// Pekerjaan tidak kritis ditunda sampai browser idle agar tidak berebut
// bandwidth tunnel dengan aset muat awal: font Google (async, font sistem
// tampil dulu) dan service worker cache aset ber-hash untuk kunjungan ulang.
const whenIdle = (fn: () => void) => {
  const idle = window.requestIdleCallback as
    | ((cb: () => void, opts?: { timeout: number }) => number)
    | undefined;
  if (idle) idle(fn, { timeout: 4000 });
  else window.setTimeout(fn, 1500);
};

whenIdle(() => {
  const font = document.createElement('link');
  font.rel = 'stylesheet';
  font.href =
    'https://fonts.googleapis.com/css2?family=DM+Sans:ital,opsz,wght@0,9..40,400..700;1,9..40,400..700&family=JetBrains+Mono:wght@400;500;600&family=Plus+Jakarta+Sans:wght@500;600;700&display=swap';
  document.head.appendChild(font);

  if (import.meta.env.PROD && 'serviceWorker' in navigator) {
    navigator.serviceWorker.register('/sw.js').catch(() => {
      // Cache kunjungan ulang gagal daftar tidak boleh mengganggu app.
    });
  }
});
