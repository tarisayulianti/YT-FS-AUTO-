import { deleteStorageKv, getStorageKv, putStorageKv } from '../api/client';
import { KV_KEYS, isKvKey } from '../../shared/storageKeys';
import { setServerStorageReady } from './serverStorageState';

/**
 * Penyimpanan persisten di server untuk data yang dulu hanya di
 * localStorage browser. Server = sumber utama; localStorage = cache cepat
 * per-origin. Alur:
 *  1. Saat start: baca semua dokumen dari server. Server punya → pakai
 *     (nilai lokal yang berbeda disimpan di `fs.replacedLocal.<kunci>`).
 *     Server kosong + lokal ada → unggah sekali (migrasi data lama).
 *  2. Setelah itu setiap setItem/removeItem kunci terdaftar dicerminkan ke
 *     server (debounce). Gagal = ditandai tertunda dan diulang.
 *  3. Server tak terjangkau saat start → cermin TIDAK dipasang (tidak ada
 *     penulisan yang bisa menimpa data server dengan cache usang).
 */

export const REPLACED_LOCAL_PREFIX = 'fs.replacedLocal.';
const HYDRATE_TIMEOUT_MS = 6000;
const RETRY_INTERVAL_MS = 30_000;
const MAX_STASH_BYTES = 4 * 1024 * 1024;

export interface StorageLike {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
  removeItem(key: string): void;
}

export interface StartOptions {
  storage: StorageLike;
  /** Objek yang metode setItem/removeItem-nya dibungkus (Storage.prototype). */
  proto: { setItem: (...a: never[]) => unknown; removeItem: (...a: never[]) => unknown };
  debounceMs?: number;
}

export type KvSyncAction = 'use-server' | 'upload-local' | 'keep';

export function decideKvSync(server: string | null, local: string | null): KvSyncAction {
  if (server !== null) return server === local ? 'keep' : 'use-server';
  return local ? 'upload-local' : 'keep';
}

export interface ServerStorageHandle {
  status: 'ok' | 'offline';
  uploaded: string[];
  replaced: string[];
  /** Kunci yang belum berhasil disimpan ke server. */
  pendingKeys: () => string[];
  /** Simpan sekarang semua perubahan tertunda. */
  flush: () => Promise<void>;
  dispose: () => void;
}

let activeHandle: ServerStorageHandle | null = null;

/** Simpan sekarang semua perubahan tertunda (mis. sebelum hapus data / tutup tab). */
export async function flushServerStorage(): Promise<string[]> {
  if (!activeHandle) return [];
  await activeHandle.flush();
  return activeHandle.pendingKeys();
}

/** Buang cadangan data lokal lama yang dibuat saat server menggantikan cache. */
export function purgeReplacedLocal(storage: StorageLike & { key?: (i: number) => string | null; length?: number }): void {
  const keys: string[] = [];
  for (const key of KV_KEYS) keys.push(`${REPLACED_LOCAL_PREFIX}${key}`);
  for (const k of keys) {
    try {
      storage.removeItem(k);
    } catch {
      /* diabaikan */
    }
  }
}

export async function startServerStorage(options: StartOptions): Promise<ServerStorageHandle> {
  const { storage } = options;
  const proto = options.proto as unknown as {
    setItem: (this: unknown, k: string, v: string) => void;
    removeItem: (this: unknown, k: string) => void;
  };
  const debounceMs = options.debounceMs ?? 1500;
  const origSet = proto.setItem;
  const origRemove = proto.removeItem;

  const offline: ServerStorageHandle = {
    status: 'offline',
    uploaded: [],
    replaced: [],
    pendingKeys: () => [],
    flush: async () => {},
    dispose: () => {},
  };

  let entries: Awaited<ReturnType<typeof getStorageKv>>;
  try {
    entries = await getStorageKv(AbortSignal.timeout(HYDRATE_TIMEOUT_MS));
  } catch {
    setServerStorageReady(false);
    return offline;
  }

  const uploaded: string[] = [];
  const replaced: string[] = [];
  const pending = new Map<string, 'set' | 'remove'>();

  for (const key of KV_KEYS) {
    const server = entries[key]?.value ?? null;
    const local = storage.getItem(key);
    const action = decideKvSync(server, local);
    if (action === 'use-server') {
      if (local && local.length <= MAX_STASH_BYTES) {
        try {
          origSet.call(storage, `${REPLACED_LOCAL_PREFIX}${key}`, local);
          replaced.push(key);
        } catch {
          /* kuota penuh: cadangan lokal dilewati, server tetap menang */
        }
      }
      try {
        origSet.call(storage, key, server as string);
      } catch {
        /* kuota penuh: cache lokal gagal diperbarui, data server tetap aman */
      }
    } else if (action === 'upload-local') {
      try {
        await putStorageKv(key, local as string);
        uploaded.push(key);
      } catch {
        pending.set(key, 'set');
      }
    }
  }

  const timers = new Map<string, ReturnType<typeof setTimeout>>();
  let disposed = false;

  async function pushKey(key: string): Promise<void> {
    const op = pending.get(key);
    if (!op) return;
    try {
      if (op === 'set') {
        const value = storage.getItem(key);
        if (value === null) await deleteStorageKv(key);
        else await putStorageKv(key, value);
      } else {
        await deleteStorageKv(key);
      }
      if (pending.get(key) === op) pending.delete(key);
    } catch {
      /* tetap tertunda; diulang pada flush / perubahan berikutnya */
    }
  }

  function schedule(key: string, op: 'set' | 'remove'): void {
    pending.set(key, op);
    const old = timers.get(key);
    if (old) clearTimeout(old);
    timers.set(
      key,
      setTimeout(() => {
        timers.delete(key);
        void pushKey(key);
      }, debounceMs)
    );
  }

  proto.setItem = function patchedSet(this: unknown, k: string, v: string): void {
    origSet.call(this, k, v);
    if (!disposed && this === storage && isKvKey(k)) schedule(k, 'set');
  };
  proto.removeItem = function patchedRemove(this: unknown, k: string): void {
    origRemove.call(this, k);
    if (!disposed && this === storage && isKvKey(k)) schedule(k, 'remove');
  };

  const retryTimer = setInterval(() => {
    for (const key of [...pending.keys()]) if (!timers.has(key)) void pushKey(key);
  }, RETRY_INTERVAL_MS);
  (retryTimer as { unref?: () => void }).unref?.();

  for (const key of [...pending.keys()]) void pushKey(key);
  setServerStorageReady(true);

  const handle: ServerStorageHandle = {
    status: 'ok',
    uploaded,
    replaced,
    pendingKeys: () => [...pending.keys()],
    flush: async () => {
      for (const [key, t] of timers) {
        clearTimeout(t);
        timers.delete(key);
      }
      await Promise.all([...pending.keys()].map(pushKey));
    },
    dispose: () => {
      disposed = true;
      clearInterval(retryTimer);
      for (const t of timers.values()) clearTimeout(t);
      timers.clear();
      proto.setItem = origSet;
      proto.removeItem = origRemove;
      setServerStorageReady(false);
      if (activeHandle === handle) activeHandle = null;
    },
  };
  activeHandle = handle;
  return handle;
}
