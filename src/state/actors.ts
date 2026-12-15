import { ActorProfileSchema, type ActorProfile } from '../../shared/production';

export const ACTORS_STORAGE_KEY = 'faceless_studio_actors_v1';
export const ACTORS_CORRUPT_BACKUP_KEY = 'faceless_studio_actors_corrupt_backup_v1';
/** Event lokal agar halaman Aktor/Studio Video memuat ulang setelah impor/hapus semua data. */
export const ACTORS_CHANGED_EVENT = 'faceless-studio:actors-changed';

export interface ActorStorageLike {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
  removeItem(key: string): void;
}

export class ActorStorageError extends Error {
  readonly quota: boolean;
  constructor(message: string, quota = false) {
    super(message);
    this.name = 'ActorStorageError';
    this.quota = quota;
  }
}

function resolveStorage(custom?: ActorStorageLike): ActorStorageLike | null {
  if (custom) return custom;
  try {
    if (typeof window !== 'undefined' && window.localStorage) return window.localStorage;
  } catch {
    return null;
  }
  try {
    const ls = (globalThis as { localStorage?: ActorStorageLike }).localStorage;
    return ls ?? null;
  } catch {
    return null;
  }
}

function isQuotaError(err: unknown): boolean {
  if (!err || typeof err !== 'object') return false;
  const e = err as { name?: string; code?: number };
  return (
    e.name === 'QuotaExceededError' ||
    e.name === 'NS_ERROR_DOM_QUOTA_REACHED' ||
    e.code === 22 ||
    e.code === 1014
  );
}

export interface LoadActorsResult {
  actors: ActorProfile[];
  /** Peringatan bila data tersimpan korup/sebagian tidak valid; aktor valid tetap dimuat. */
  warning?: string;
  /** Jumlah entri yang dilewati karena tidak valid/duplikat. */
  droppedCount: number;
  /** True bila salinan mentah data korup berhasil dicadangkan sebelum ditimpa. */
  corruptBackedUp: boolean;
}

interface ParsedActors {
  actors: ActorProfile[];
  droppedCount: number;
  corrupt: boolean;
  reason?: string;
}

function parseActorsRaw(raw: string): ParsedActors {
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return { actors: [], droppedCount: 0, corrupt: true, reason: 'JSON tidak valid' };
  }
  if (!Array.isArray(parsed)) {
    return { actors: [], droppedCount: 0, corrupt: true, reason: 'format bukan daftar aktor' };
  }
  const actors: ActorProfile[] = [];
  const seenIds = new Set<string>();
  let droppedCount = 0;
  for (const item of parsed) {
    const result = ActorProfileSchema.safeParse(item);
    if (!result.success || seenIds.has(result.data.id)) {
      droppedCount += 1;
      continue;
    }
    seenIds.add(result.data.id);
    actors.push(result.data);
  }
  return {
    actors,
    droppedCount,
    corrupt: droppedCount > 0,
    reason: droppedCount > 0 ? `${droppedCount} entri aktor tidak valid/duplikat dilewati` : undefined,
  };
}

/**
 * Cadangkan payload aktor korup apa adanya. Cadangan lama yang berbeda tidak
 * ditimpa diam-diam: kembalikan false agar penulisan berikutnya ditolak
 * sampai user menghapus/mengunduh cadangan lama (lihat halaman Aktor).
 */
function backupCorruptActors(storage: ActorStorageLike, raw: string): boolean {
  try {
    const existing = storage.getItem(ACTORS_CORRUPT_BACKUP_KEY);
    if (existing === raw) return true;
    if (existing !== null) return false;
    storage.setItem(ACTORS_CORRUPT_BACKUP_KEY, raw);
    return storage.getItem(ACTORS_CORRUPT_BACKUP_KEY) === raw;
  } catch {
    return false;
  }
}

export function getActorsCorruptBackup(customStorage?: ActorStorageLike): string | null {
  const storage = resolveStorage(customStorage);
  if (!storage) return null;
  try {
    return storage.getItem(ACTORS_CORRUPT_BACKUP_KEY);
  } catch {
    return null;
  }
}

export function clearActorsCorruptBackup(customStorage?: ActorStorageLike): void {
  const storage = resolveStorage(customStorage);
  if (!storage) return;
  try {
    storage.removeItem(ACTORS_CORRUPT_BACKUP_KEY);
  } catch {
    // Abaikan; pemanggil UI memuat ulang status cadangan.
  }
}

/**
 * Muat aktor beserta status korupnya. Data korup TIDAK lagi diam-diam
 * menjadi daftar kosong: aktor valid tetap dimuat, sisanya dicadangkan
 * mentah dan diberi peringatan agar tidak tertimpa tanpa jejak.
 */
export function loadActorsWithStatus(customStorage?: ActorStorageLike): LoadActorsResult {
  const storage = resolveStorage(customStorage);
  if (!storage) {
    return {
      actors: [],
      droppedCount: 0,
      corruptBackedUp: false,
      warning: 'Penyimpanan browser (localStorage) tidak tersedia; daftar aktor tidak bisa dimuat.',
    };
  }
  let raw: string | null;
  try {
    raw = storage.getItem(ACTORS_STORAGE_KEY);
  } catch {
    return {
      actors: [],
      droppedCount: 0,
      corruptBackedUp: false,
      warning: 'Gagal membaca daftar aktor dari penyimpanan browser.',
    };
  }
  if (!raw) return { actors: [], droppedCount: 0, corruptBackedUp: false };

  const parsed = parseActorsRaw(raw);
  if (!parsed.corrupt) {
    return { actors: parsed.actors, droppedCount: 0, corruptBackedUp: false };
  }
  const backedUp = backupCorruptActors(storage, raw);
  return {
    actors: parsed.actors,
    droppedCount: parsed.droppedCount,
    corruptBackedUp: backedUp,
    warning:
      `Data aktor tersimpan bermasalah (${parsed.reason ?? 'tidak valid'}). ` +
      `${parsed.actors.length} aktor valid tetap dimuat. ` +
      (backedUp
        ? 'Salinan mentah data bermasalah dicadangkan di browser dan bisa diunduh dari halaman Aktor sebelum ditimpa.'
        : 'Salinan mentah GAGAL dicadangkan (cadangan lama masih ada atau kuota penuh); penyimpanan aktor baru ditolak sampai cadangan lama diunduh/dihapus di halaman Aktor.'),
  };
}

export function loadActors(customStorage?: ActorStorageLike): ActorProfile[] {
  return loadActorsWithStatus(customStorage).actors;
}

function validateActorsForSave(actors: readonly ActorProfile[]): ActorProfile[] {
  const seenIds = new Set<string>();
  return actors.map((actor) => {
    const result = ActorProfileSchema.safeParse(actor);
    if (!result.success) {
      throw new ActorStorageError(
        `Aktor "${actor?.characterName ?? actor?.id ?? 'tanpa nama'}" tidak valid dan belum tersimpan: ${result.error.issues[0]?.message ?? 'data tidak lengkap'}.`
      );
    }
    if (seenIds.has(result.data.id)) {
      throw new ActorStorageError(
        `ID aktor ${result.data.id} duplikat; daftar aktor belum tersimpan.`
      );
    }
    seenIds.add(result.data.id);
    return result.data;
  });
}

/**
 * Simpan metadata aktor secara atomik sebisa mungkin: validasi dulu, satu
 * kali tulis satu kunci, lalu verifikasi baca-ulang. Bila data lama korup,
 * cadangkan dulu; bila cadangan gagal, TOLAK menimpa. Error kuota diberi
 * pesan jelas dan data lama dibiarkan utuh.
 */
export function saveActors(actors: readonly ActorProfile[], customStorage?: ActorStorageLike): void {
  const storage = resolveStorage(customStorage);
  if (!storage) {
    throw new ActorStorageError(
      'Penyimpanan browser (localStorage) tidak tersedia; aktor belum tersimpan.'
    );
  }
  const validated = validateActorsForSave(actors);
  const serialized = JSON.stringify(validated);

  let previousRaw: string | null = null;
  try {
    previousRaw = storage.getItem(ACTORS_STORAGE_KEY);
  } catch {
    throw new ActorStorageError('Gagal membaca data aktor lama; aktor belum tersimpan.');
  }
  if (previousRaw && previousRaw !== serialized) {
    const previous = parseActorsRaw(previousRaw);
    if (previous.corrupt && !backupCorruptActors(storage, previousRaw)) {
      throw new ActorStorageError(
        'Data aktor lama bermasalah dan belum bisa dicadangkan (cadangan korup lama masih ada atau kuota penuh), jadi tidak ditimpa. Unduh/hapus cadangan korup di halaman Aktor dulu, lalu coba lagi.'
      );
    }
  }

  try {
    storage.setItem(ACTORS_STORAGE_KEY, serialized);
  } catch (err) {
    if (isQuotaError(err)) {
      throw new ActorStorageError(
        'Kuota penyimpanan browser penuh; aktor belum tersimpan dan data aktor lama tidak berubah. Hapus data lokal yang tidak perlu atau ekspor cadangan, lalu coba lagi.',
        true
      );
    }
    throw new ActorStorageError(
      `Gagal menyimpan aktor ke penyimpanan browser (${err instanceof Error ? err.message : 'izin browser'}); data aktor lama tidak berubah.`
    );
  }

  // Verifikasi baca-ulang; bila tidak cocok, pulihkan nilai lama.
  let readBack: string | null = null;
  try {
    readBack = storage.getItem(ACTORS_STORAGE_KEY);
  } catch {
    readBack = null;
  }
  if (readBack !== serialized) {
    try {
      if (previousRaw === null) storage.removeItem(ACTORS_STORAGE_KEY);
      else storage.setItem(ACTORS_STORAGE_KEY, previousRaw);
    } catch {
      // Pemulihan gagal; laporkan apa adanya di bawah.
    }
    throw new ActorStorageError(
      'Verifikasi penyimpanan aktor gagal (data terbaca tidak sama dengan yang ditulis); nilai lama dipulihkan sebisa mungkin.'
    );
  }
  notifyActorsChanged();
}

/** Hapus metadata aktor + cadangan korupnya, terverifikasi. Melempar bila gagal. */
export function clearActors(customStorage?: ActorStorageLike): void {
  const storage = resolveStorage(customStorage);
  if (!storage) {
    throw new ActorStorageError('Penyimpanan browser (localStorage) tidak tersedia; metadata aktor belum terhapus.');
  }
  try {
    storage.removeItem(ACTORS_STORAGE_KEY);
    storage.removeItem(ACTORS_CORRUPT_BACKUP_KEY);
  } catch (err) {
    throw new ActorStorageError(
      `Gagal menghapus metadata aktor (${err instanceof Error ? err.message : 'izin browser'}).`
    );
  }
  if (storage.getItem(ACTORS_STORAGE_KEY) !== null || storage.getItem(ACTORS_CORRUPT_BACKUP_KEY) !== null) {
    throw new ActorStorageError('Metadata aktor masih terbaca setelah dihapus; penghapusan belum terkonfirmasi.');
  }
  notifyActorsChanged();
}

export function notifyActorsChanged(): void {
  try {
    if (typeof window !== 'undefined' && typeof window.dispatchEvent === 'function') {
      window.dispatchEvent(new Event(ACTORS_CHANGED_EVENT));
    }
  } catch {
    // Lingkungan non-browser: tidak ada pendengar.
  }
}

export interface ActorCommitDeps {
  persistActors?: (actors: ActorProfile[]) => void;
  deletePhoto?: (assetId: string) => Promise<void>;
}

/**
 * Commit aktor baru yang fotonya sudah tersimpan di IndexedDB.
 * Metadata ditulis dulu; bila gagal (mis. kuota), foto yang baru diunggah
 * dihapus kembali (rollback) agar tidak jadi yatim. UI hanya boleh
 * menampilkan aktor setelah fungsi ini berhasil.
 */
export async function commitNewActor(
  existing: readonly ActorProfile[],
  actor: ActorProfile,
  deps: ActorCommitDeps = {}
): Promise<ActorProfile[]> {
  const persist = deps.persistActors ?? ((list) => saveActors(list));
  const next = [actor, ...existing];
  try {
    persist(next);
  } catch (err) {
    const rollbackFailures: string[] = [];
    if (deps.deletePhoto) {
      for (const photo of actor.referencePhotos) {
        try {
          await deps.deletePhoto(photo.assetId);
        } catch {
          rollbackFailures.push(photo.assetId);
        }
      }
    }
    const base = err instanceof Error ? err.message : 'Gagal menyimpan aktor.';
    throw new ActorStorageError(
      rollbackFailures.length > 0
        ? `${base} Foto yang baru diunggah juga gagal dihapus kembali (aset ${rollbackFailures.join(', ')} mungkin tersisa di IndexedDB).`
        : base,
      err instanceof ActorStorageError ? err.quota : false
    );
  }
  return next;
}

/**
 * Hapus aktor atomik sebisa mungkin: metadata dihapus dulu (bila gagal,
 * aktor + foto utuh), baru foto dihapus. Bila foto gagal dihapus, metadata
 * dipulihkan; bila pemulihan pun gagal, laporkan jujur bahwa foto mungkin
 * tersisa sebagai yatim.
 */
export async function deleteActorAtomically(
  existing: readonly ActorProfile[],
  actor: ActorProfile,
  deps: ActorCommitDeps = {}
): Promise<ActorProfile[]> {
  const persist = deps.persistActors ?? ((list) => saveActors(list));
  const next = existing.filter((item) => item.id !== actor.id);
  persist(next); // Melempar = belum ada yang berubah.

  const failures: string[] = [];
  if (deps.deletePhoto) {
    for (const photo of actor.referencePhotos) {
      try {
        await deps.deletePhoto(photo.assetId);
      } catch {
        failures.push(photo.assetId);
      }
    }
  }
  if (failures.length > 0) {
    try {
      persist([...existing]);
    } catch {
      throw new ActorStorageError(
        `Metadata aktor ${actor.characterName} sudah terhapus, tetapi foto (${failures.join(', ')}) gagal dihapus dan metadata gagal dipulihkan. Foto mungkin tersisa di IndexedDB; gunakan Hapus Semua Data Lokal untuk membersihkannya.`
      );
    }
    throw new ActorStorageError(
      `Foto aktor ${actor.characterName} gagal dihapus dari IndexedDB (${failures.join(', ')}); aktor dikembalikan seperti semula, belum terhapus.`
    );
  }
  return next;
}
