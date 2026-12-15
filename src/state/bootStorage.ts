import { listAllAssets } from './assetManager';
import { syncLocalAssetsToServer } from './assetServerSync';
import { flushServerStorage, startServerStorage } from './serverStorage';

/**
 * Dipanggil sekali sebelum React dirender: muat data dari server ke cache
 * localStorage (atau unggah data browser lama sekali), pasang pencerminan,
 * lalu — di latar belakang — unggah aset IndexedDB lama yang belum ada di
 * server. Server tak terjangkau = aplikasi tetap jalan dari cache browser.
 */
export async function bootServerStorage(): Promise<void> {
  if (typeof window === 'undefined' || typeof Storage === 'undefined') return;
  let handle: Awaited<ReturnType<typeof startServerStorage>>;
  try {
    handle = await startServerStorage({
      storage: window.localStorage,
      proto: Storage.prototype,
    });
  } catch {
    return;
  }
  if (handle.status !== 'ok') return;

  // Simpan perubahan tertunda saat tab disembunyikan/ditutup.
  const flush = () => void flushServerStorage();
  window.addEventListener('pagehide', flush);
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'hidden') flush();
  });

  // Migrasi aset IndexedDB lama (sekali; aset yang sudah ada di server dilewati).
  void (async () => {
    try {
      await syncLocalAssetsToServer(await listAllAssets());
    } catch {
      /* diulang otomatis pada pembukaan aplikasi berikutnya */
    }
  })();
}
