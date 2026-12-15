import {
  ResearchCacheEntrySchema,
  type ResearchCacheEntry,
} from '../../shared/researchCache';

export const RESEARCH_CACHE_STORAGE_KEY = 'faceless_studio_research_cache_v1';

const UNLABELED_KEY = '__tanpa_label__';

type ResearchCacheMap = Record<string, ResearchCacheEntry>;

function readMap(): ResearchCacheMap {
  if (typeof window === 'undefined') return {};
  try {
    const raw = window.localStorage.getItem(RESEARCH_CACHE_STORAGE_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw) as unknown;
    // Format lama: satu entri cache (tanpa label profil).
    const legacy = ResearchCacheEntrySchema.safeParse(parsed);
    if (legacy.success) {
      return {
        [legacy.data.profileLabel?.profileId ?? UNLABELED_KEY]: legacy.data,
      };
    }
    if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
      const entries = (parsed as { entries?: unknown }).entries;
      if (entries && typeof entries === 'object' && !Array.isArray(entries)) {
        const map: ResearchCacheMap = {};
        for (const [key, value] of Object.entries(entries)) {
          const checked = ResearchCacheEntrySchema.safeParse(value);
          if (checked.success) map[key] = checked.data;
        }
        return map;
      }
    }
    return {};
  } catch {
    return {};
  }
}

function writeMap(map: ResearchCacheMap): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(
      RESEARCH_CACHE_STORAGE_KEY,
      JSON.stringify({ version: 2, entries: map })
    );
  } catch {
    // Cache gagal tersimpan bukan kegagalan pipeline; episode berikut riset ulang.
  }
}

/**
 * Muat cache riset milik profil tertentu. Tanpa profileId: cache lama
 * tanpa label. Cache profil lain tidak dikembalikan.
 */
export function loadResearchCache(
  profileId?: string,
  firstProfileId?: string
): ResearchCacheEntry | null {
  const map = readMap();
  if (profileId) {
    if (map[profileId]) return map[profileId];
    // Cache lama tanpa label hanya untuk profil pertama.
    if (firstProfileId && profileId === firstProfileId) {
      return map[UNLABELED_KEY] ?? null;
    }
    return null;
  }
  return map[UNLABELED_KEY] ?? Object.values(map)[0] ?? null;
}

export function saveResearchCache(entry: ResearchCacheEntry): void {
  const map = readMap();
  map[entry.profileLabel?.profileId ?? UNLABELED_KEY] = entry;
  writeMap(map);
}

/** Hapus cache satu profil; tanpa argumen hapus semua cache riset. */
export function clearResearchCache(profileId?: string): void {
  if (typeof window === 'undefined') return;
  try {
    if (!profileId) {
      window.localStorage.removeItem(RESEARCH_CACHE_STORAGE_KEY);
      return;
    }
    const map = readMap();
    delete map[profileId];
    writeMap(map);
  } catch {
    // Abaikan: cache yang tidak bisa dihapus tetap divalidasi sebelum dipakai.
  }
}

export type ResearchCacheEntriesMap = ResearchCacheMap;
export const RESEARCH_CACHE_UNLABELED_KEY = UNLABELED_KEY;

/** Semua cache riset semua profil (untuk ekspor cadangan). */
export function loadAllResearchCacheEntries(): ResearchCacheMap {
  return readMap();
}

/**
 * Ganti seluruh cache riset (impor cadangan). Entri tidak valid ditolak
 * seluruhnya; kegagalan tulis dilempar agar impor tidak mengklaim pulih.
 */
export function replaceResearchCacheEntries(map: ResearchCacheMap): void {
  const clean: ResearchCacheMap = {};
  for (const [key, entry] of Object.entries(map)) {
    const checked = ResearchCacheEntrySchema.safeParse(entry);
    if (!checked.success) {
      throw new Error(`Cache riset ${key} tidak valid dan tidak dipulihkan.`);
    }
    clean[key] = checked.data;
  }
  if (typeof window === 'undefined' || !window.localStorage) {
    throw new Error('Penyimpanan browser tidak tersedia untuk cache riset.');
  }
  window.localStorage.setItem(
    RESEARCH_CACHE_STORAGE_KEY,
    JSON.stringify({ version: 2, entries: clean })
  );
}
