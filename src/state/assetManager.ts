/**
 * Pengelola aset media lokal (video, gambar, audio) berbasis IndexedDB.
 * JANGAN pernah menyimpan file media ke localStorage.
 */

import {
  deleteServerAsset,
  downloadServerAsset,
  fetchServerAssetMeta,
  listServerAssets,
  uploadAssetToServer,
} from './assetServerSync';
import { isServerStorageReady } from './serverStorageState';

export const ASSET_DB_NAME = 'faceless_studio_assets_v1';
export const ASSET_STORE_NAME = 'assets';
export const ASSET_DB_VERSION = 1;
export const MAX_MEDIA_ASSET_BYTES = 250 * 1024 * 1024; // 250 MB per aset

export type MediaAssetKind = 'video' | 'image' | 'audio';

export interface StoredMediaAsset {
  id: string;
  projectId: string;
  clipId?: string;
  kind: MediaAssetKind;
  name: string;
  mimeType: string;
  sizeBytes: number;
  blob: Blob;
  createdAt: string;
}

export type MediaAssetMeta = Omit<StoredMediaAsset, 'blob'>;

const ALLOWED_IMAGE_MIME_TYPES = new Set([
  'image/png',
  'image/jpeg',
  'image/jpg',
  'image/webp',
  'image/gif',
]);

const ALLOWED_VIDEO_EXTENSIONS = /\.(mp4|webm|mov|m4v|ogv)$/i;
const ALLOWED_IMAGE_EXTENSIONS = /\.(png|jpe?g|webp|gif)$/i;
const ALLOWED_AUDIO_EXTENSIONS = /\.(mp3|wav|ogg|m4a|aac|webm|flac)$/i;

export function detectMediaKindFromFile(file: Pick<File, 'type' | 'name'>): MediaAssetKind | null {
  const mime = (file.type || '').toLowerCase().trim();
  if (mime === 'image/svg+xml') {
    return null;
  }
  if (mime.startsWith('video/')) return 'video';
  if (ALLOWED_IMAGE_MIME_TYPES.has(mime)) return 'image';
  if (mime.startsWith('audio/')) return 'audio';

  const name = file.name || '';
  if (ALLOWED_VIDEO_EXTENSIONS.test(name)) return 'video';
  if (ALLOWED_IMAGE_EXTENSIONS.test(name)) return 'image';
  if (ALLOWED_AUDIO_EXTENSIONS.test(name)) return 'audio';
  return null;
}

export function validateMediaFile(
  file: Pick<File, 'type' | 'name' | 'size'>,
  expectedKind?: MediaAssetKind
): { ok: true; kind: MediaAssetKind; mimeType: string } | { ok: false; error: string } {
  if (!file || typeof file.size !== 'number' || file.size <= 0) {
    return { ok: false, error: 'File media kosong atau tidak terbaca.' };
  }
  if (file.size > MAX_MEDIA_ASSET_BYTES) {
    return {
      ok: false,
      error: `Ukuran file (${Math.round(file.size / (1024 * 1024))} MB) melebihi batas 250 MB per aset.`,
    };
  }
  if ((file.type || '').toLowerCase().trim() === 'image/svg+xml') {
    return { ok: false, error: 'Format SVG tidak diizinkan untuk aset media produksi.' };
  }

  const detectedKind = detectMediaKindFromFile(file);
  if (!detectedKind) {
    return {
      ok: false,
      error: 'Format file tidak didukung. Gunakan video (MP4/WebM/MOV), gambar (PNG/JPG/WebP), atau audio (MP3/WAV/OGG/M4A).',
    };
  }

  if (expectedKind && detectedKind !== expectedKind) {
    const labelMap: Record<MediaAssetKind, string> = {
      video: 'video',
      image: 'gambar',
      audio: 'audio',
    };
    return {
      ok: false,
      error: `Tipe file harus berupa ${labelMap[expectedKind]}, tetapi terdeteksi ${labelMap[detectedKind]}.`,
    };
  }

  const fallbackMime: Record<MediaAssetKind, string> = {
    video: 'video/mp4',
    image: 'image/png',
    audio: 'audio/mpeg',
  };

  return {
    ok: true,
    kind: detectedKind,
    mimeType: (file.type || '').trim() || fallbackMime[detectedKind],
  };
}

export function toAssetMeta(asset: StoredMediaAsset): MediaAssetMeta {
  const { blob: _blob, ...meta } = asset;
  return meta;
}

export function formatBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0 B';
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

function getIdbFactory(customIdb?: IDBFactory): IDBFactory {
  if (customIdb) return customIdb;
  if (typeof indexedDB !== 'undefined') return indexedDB;
  if (typeof window !== 'undefined' && window.indexedDB) return window.indexedDB;
  throw new Error('IndexedDB tidak tersedia pada lingkungan browser ini.');
}

function openAssetDatabase(customIdb?: IDBFactory): Promise<IDBDatabase> {
  const idb = getIdbFactory(customIdb);
  return new Promise((resolve, reject) => {
    const req = idb.open(ASSET_DB_NAME, ASSET_DB_VERSION);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(ASSET_STORE_NAME)) {
        const store = db.createObjectStore(ASSET_STORE_NAME, { keyPath: 'id' });
        store.createIndex('by_projectId', 'projectId', { unique: false });
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error ?? new Error('Gagal membuka IndexedDB aset.'));
  });
}

function generateAssetId(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return `asset_${crypto.randomUUID()}`;
  }
  return `asset_${Date.now()}_${Math.random().toString(36).slice(2, 10)}`;
}

/**
 * Cermin ke server (best effort, tidak menghalangi alur lokal). Unggahan
 * yang gagal disusul otomatis oleh migrasi aset saat aplikasi dibuka lagi.
 */
function mirrorUploadToServer(record: StoredMediaAsset): void {
  if (!isServerStorageReady()) return;
  void uploadAssetToServer(record).catch(() => {});
}

async function cacheAssetLocally(record: StoredMediaAsset, customIdb?: IDBFactory): Promise<void> {
  const db = await openAssetDatabase(customIdb);
  try {
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(ASSET_STORE_NAME, 'readwrite');
      tx.objectStore(ASSET_STORE_NAME).put(record);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error ?? new Error('Gagal menyimpan cache aset.'));
      tx.onabort = () => reject(tx.error ?? new Error('Transaksi cache aset dibatalkan.'));
    });
  } finally {
    db.close();
  }
}

export interface SaveAssetInput {
  projectId: string;
  clipId?: string;
  file: File | Blob;
  name?: string;
  expectedKind?: MediaAssetKind;
}

export async function saveAsset(
  input: SaveAssetInput,
  customIdb?: IDBFactory
): Promise<StoredMediaAsset> {
  const fileName =
    input.name?.trim() ||
    ('name' in input.file && typeof input.file.name === 'string' && input.file.name.trim()) ||
    'media-aset';

  const check = validateMediaFile(
    {
      name: fileName,
      type: input.file.type || '',
      size: input.file.size,
    },
    input.expectedKind
  );
  if (!check.ok) {
    throw new Error(check.error);
  }

  const record: StoredMediaAsset = {
    id: generateAssetId(),
    projectId: input.projectId,
    clipId: input.clipId,
    kind: check.kind,
    name: fileName.slice(0, 200),
    mimeType: check.mimeType,
    sizeBytes: input.file.size,
    blob: input.file,
    createdAt: new Date().toISOString(),
  };

  const db = await openAssetDatabase(customIdb);
  try {
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(ASSET_STORE_NAME, 'readwrite');
      const store = tx.objectStore(ASSET_STORE_NAME);
      store.put(record);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error ?? new Error('Gagal menyimpan aset ke IndexedDB.'));
      tx.onabort = () => reject(tx.error ?? new Error('Transaksi IndexedDB dibatalkan.'));
    });
    mirrorUploadToServer(record);
    return record;
  } catch (err) {
    if (err && typeof err === 'object' && (err as { name?: string }).name === 'QuotaExceededError') {
      throw new Error(
        'Kuota penyimpanan browser (IndexedDB) penuh; file belum tersimpan. Hapus aset/data lokal yang tidak perlu, lalu coba lagi.'
      );
    }
    throw err;
  } finally {
    db.close();
  }
}

export async function getAsset(
  assetId: string,
  customIdb?: IDBFactory
): Promise<StoredMediaAsset | null> {
  const local = await getLocalAsset(assetId, customIdb);
  if (local || !assetId.trim() || !isServerStorageReady()) return local;
  // Tidak ada di cache browser ini (mis. alamat tunnel/perangkat baru): ambil dari server.
  try {
    const meta = await fetchServerAssetMeta(assetId);
    if (!meta) return null;
    const fetched = await downloadServerAsset(meta);
    await cacheAssetLocally(fetched, customIdb).catch(() => {});
    return fetched;
  } catch {
    return null;
  }
}

async function getLocalAsset(
  assetId: string,
  customIdb?: IDBFactory
): Promise<StoredMediaAsset | null> {
  if (!assetId.trim()) return null;
  const db = await openAssetDatabase(customIdb);
  try {
    return await new Promise<StoredMediaAsset | null>((resolve, reject) => {
      const tx = db.transaction(ASSET_STORE_NAME, 'readonly');
      const store = tx.objectStore(ASSET_STORE_NAME);
      const req = store.get(assetId);
      req.onsuccess = () => resolve((req.result as StoredMediaAsset | undefined) ?? null);
      req.onerror = () => reject(req.error ?? new Error('Gagal membaca aset dari IndexedDB.'));
    });
  } finally {
    db.close();
  }
}

export async function listAssetsForProject(
  projectId: string,
  customIdb?: IDBFactory
): Promise<StoredMediaAsset[]> {
  const local = await listLocalAssetsForProject(projectId, customIdb);
  if (!projectId.trim() || !isServerStorageReady()) return local;
  try {
    const have = new Set(local.map((a) => a.id));
    const missing = (await listServerAssets(projectId)).filter((m) => !have.has(m.id));
    if (missing.length === 0) return local;
    const merged = [...local];
    for (const meta of missing) {
      try {
        const fetched = await downloadServerAsset(meta);
        await cacheAssetLocally(fetched, customIdb).catch(() => {});
        merged.push(fetched);
      } catch {
        /* satu aset gagal diunduh tidak menggagalkan daftar */
      }
    }
    merged.sort((a, b) => b.createdAt.localeCompare(a.createdAt));
    return merged;
  } catch {
    return local;
  }
}

async function listLocalAssetsForProject(
  projectId: string,
  customIdb?: IDBFactory
): Promise<StoredMediaAsset[]> {
  if (!projectId.trim()) return [];
  const db = await openAssetDatabase(customIdb);
  try {
    return await new Promise<StoredMediaAsset[]>((resolve, reject) => {
      const tx = db.transaction(ASSET_STORE_NAME, 'readonly');
      const store = tx.objectStore(ASSET_STORE_NAME);
      const index = store.index('by_projectId');
      const req = index.getAll(projectId);
      req.onsuccess = () => {
        const rows = (req.result as StoredMediaAsset[] | undefined) ?? [];
        rows.sort((a, b) => b.createdAt.localeCompare(a.createdAt));
        resolve(rows);
      };
      req.onerror = () => reject(req.error ?? new Error('Gagal memuat daftar aset dari IndexedDB.'));
    });
  } finally {
    db.close();
  }
}

export async function deleteAsset(assetId: string, customIdb?: IDBFactory): Promise<void> {
  if (!assetId.trim()) return;
  await deleteLocalAsset(assetId, customIdb);
  if (isServerStorageReady()) await deleteServerAsset(assetId).catch(() => {});
}

async function deleteLocalAsset(assetId: string, customIdb?: IDBFactory): Promise<void> {
  const db = await openAssetDatabase(customIdb);
  try {
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(ASSET_STORE_NAME, 'readwrite');
      const store = tx.objectStore(ASSET_STORE_NAME);
      store.delete(assetId);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error ?? new Error('Gagal menghapus aset dari IndexedDB.'));
    });
  } finally {
    db.close();
  }
}

export async function clearProjectAssets(projectId: string, customIdb?: IDBFactory): Promise<void> {
  const existing = await listLocalAssetsForProject(projectId, customIdb);
  if (isServerStorageReady()) {
    const onServer = await listServerAssets(projectId).catch(() => []);
    await Promise.all(onServer.map((m) => deleteServerAsset(m.id).catch(() => {})));
  }
  if (existing.length === 0) return;
  const db = await openAssetDatabase(customIdb);
  try {
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(ASSET_STORE_NAME, 'readwrite');
      const store = tx.objectStore(ASSET_STORE_NAME);
      for (const item of existing) {
        store.delete(item.id);
      }
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error ?? new Error('Gagal membersihkan aset proyek di IndexedDB.'));
    });
  } finally {
    db.close();
  }
}

export async function clearAllAssets(customIdb?: IDBFactory): Promise<void> {
  await clearAllLocalAssets(customIdb);
  if (!isServerStorageReady()) return;
  // Salinan di server ikut dihapus; kegagalan dilaporkan, bukan ditelan.
  const onServer = await listServerAssets();
  const results = await Promise.allSettled(onServer.map((m) => deleteServerAsset(m.id)));
  const failed = results.filter((r) => r.status === 'rejected').length;
  if (failed > 0) throw new Error(`${failed} aset gagal dihapus dari server`);
}

async function clearAllLocalAssets(customIdb?: IDBFactory): Promise<void> {
  const db = await openAssetDatabase(customIdb);
  try {
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(ASSET_STORE_NAME, 'readwrite');
      const store = tx.objectStore(ASSET_STORE_NAME);
      store.clear();
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error ?? new Error('Gagal mengosongkan seluruh aset dari IndexedDB.'));
    });
  } finally {
    db.close();
  }
}

export function createAssetObjectUrl(blob: Blob): string {
  return URL.createObjectURL(blob);
}

export function revokeAssetObjectUrl(url: string | undefined | null): void {
  if (!url) return;
  try {
    URL.revokeObjectURL(url);
  } catch {
    // Abaikan jika URL sudah dicabut
  }
}

/** Jumlah seluruh aset IndexedDB; dipakai memverifikasi Hapus Semua Data Lokal. */
export async function countAllAssets(customIdb?: IDBFactory): Promise<number> {
  const db = await openAssetDatabase(customIdb);
  try {
    return await new Promise<number>((resolve, reject) => {
      const tx = db.transaction(ASSET_STORE_NAME, 'readonly');
      const req = tx.objectStore(ASSET_STORE_NAME).count();
      req.onsuccess = () => resolve(req.result ?? 0);
      req.onerror = () => reject(req.error ?? new Error('Gagal menghitung aset IndexedDB.'));
    });
  } finally {
    db.close();
  }
}

/** Semua aset IndexedDB (untuk ekspor cadangan terbatas). */
export async function listAllAssets(
  customIdb?: IDBFactory
): Promise<StoredMediaAsset[]> {
  const db = await openAssetDatabase(customIdb);
  try {
    return await new Promise<StoredMediaAsset[]>((resolve, reject) => {
      const tx = db.transaction(ASSET_STORE_NAME, 'readonly');
      const req = tx.objectStore(ASSET_STORE_NAME).getAll();
      req.onsuccess = () => {
        const rows = (req.result as StoredMediaAsset[] | undefined) ?? [];
        rows.sort((a, b) => b.createdAt.localeCompare(a.createdAt));
        resolve(rows);
      };
      req.onerror = () =>
        reject(req.error ?? new Error('Gagal memuat semua aset dari IndexedDB.'));
    });
  } finally {
    db.close();
  }
}
