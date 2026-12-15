import { lazy, type ComponentType } from 'react';

export const CHUNK_RELOAD_STORAGE_KEY = 'faceless-studio:chunk-reload-once';

export interface ChunkReloadStorage {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
  removeItem(key: string): void;
}

export interface LazyImportRetryOptions {
  /** Total percobaan, termasuk percobaan pertama. */
  attempts?: number;
  delaysMs?: readonly number[];
  sleep?: (delayMs: number) => Promise<void>;
}

export interface LazyPageRecoveryOptions extends LazyImportRetryOptions {
  storage?: ChunkReloadStorage | null;
  reload?: () => void;
}

const CHUNK_LOAD_ERROR_PATTERN =
  /failed to fetch dynamically imported module|error loading dynamically imported module|importing a module script failed|loading chunk [\w-]+ failed|chunkloaderror/i;

export function isChunkLoadError(error: unknown): boolean {
  if (!error) return false;
  const name =
    typeof error === 'object' && 'name' in error ? String(error.name ?? '') : '';
  const message = error instanceof Error ? error.message : String(error);
  return CHUNK_LOAD_ERROR_PATTERN.test(`${name} ${message}`);
}

function defaultSleep(delayMs: number): Promise<void> {
  return new Promise((resolve) => window.setTimeout(resolve, delayMs));
}

/**
 * Ulangi dynamic import hanya untuk kegagalan chunk/jaringan sesaat.
 * Error pemrograman dari modul halaman tidak disembunyikan dengan retry.
 */
export async function importWithRetry<T>(
  loader: () => Promise<T>,
  options: LazyImportRetryOptions = {}
): Promise<T> {
  const attempts = Math.max(1, Math.floor(options.attempts ?? 4));
  const delaysMs = options.delaysMs ?? [400, 1_000, 2_000];
  const sleep = options.sleep ?? defaultSleep;

  let lastError: unknown;
  for (let attempt = 1; attempt <= attempts; attempt += 1) {
    try {
      return await loader();
    } catch (error) {
      lastError = error;
      if (!isChunkLoadError(error) || attempt >= attempts) throw error;
      const delayMs = delaysMs[Math.min(attempt - 1, delaysMs.length - 1)] ?? 0;
      if (delayMs > 0) await sleep(delayMs);
    }
  }
  throw lastError;
}

function browserSessionStorage(): ChunkReloadStorage | null {
  try {
    return window.sessionStorage;
  } catch {
    return null;
  }
}

function chunkReloadMarker(error: unknown): string {
  const message = error instanceof Error ? error.message : String(error);
  const asset = message.match(/\/assets\/[^\s'")]+/)?.[0];
  return asset ?? message.slice(0, 300);
}

/**
 * Muat ulang sekali untuk chunk lama sesudah build/tunnel berubah.
 * Penanda per-asset di sessionStorage mencegah reload loop bila asset yang
 * sama tetap gagal sesudah halaman segar dimuat.
 */
export function reloadOnceForChunkError(
  error: unknown,
  options: Pick<LazyPageRecoveryOptions, 'storage' | 'reload'> = {}
): boolean {
  if (!isChunkLoadError(error)) return false;
  const storage = options.storage === undefined ? browserSessionStorage() : options.storage;
  if (!storage) return false;

  const marker = chunkReloadMarker(error);
  try {
    if (storage.getItem(CHUNK_RELOAD_STORAGE_KEY) === marker) return false;
    storage.setItem(CHUNK_RELOAD_STORAGE_KEY, marker);
  } catch {
    // Tanpa penanda yang bisa dibaca lagi sesudah reload, jangan ambil risiko loop.
    return false;
  }

  (options.reload ?? (() => window.location.reload()))();
  return true;
}

export async function loadPageWithRecovery<T>(
  loader: () => Promise<T>,
  options: LazyPageRecoveryOptions = {}
): Promise<T> {
  try {
    const loaded = await importWithRetry(loader, options);
    const storage =
      options.storage === undefined ? browserSessionStorage() : options.storage;
    try {
      storage?.removeItem(CHUNK_RELOAD_STORAGE_KEY);
    } catch {
      // Keberhasilan import tidak boleh digagalkan oleh sessionStorage.
    }
    return loaded;
  } catch (error) {
    if (reloadOnceForChunkError(error, options)) {
      // Halaman sedang dimuat ulang; jangan tampilkan ErrorBoundary sekilas.
      return new Promise<T>(() => undefined);
    }
    throw error;
  }
}

export function lazyPage<T extends ComponentType<Record<string, never>>>(
  loader: () => Promise<{ default: T }>
) {
  return lazy(() => loadPageWithRecovery(loader));
}
