import { z } from 'zod';
import { EXPORT_SCHEMA_VERSION, HISTORY_MAX } from '../../shared/constants';
import {
  AgentModelConfigSchema,
  AgentResultSchema,
  AuditHistoryEntrySchema,
  ChannelProfileSchema,
  StoredChannelProfileSchema,
  ChannelWorkspaceSchema,
  MAX_CHANNEL_PROFILES,
  MAX_USER_PROFILE_PRESETS,
  UserProfilePresetSchema,
  ExportFileSchema,
  HistoryEntrySchema,
  KnowledgeBlockSchema,
  normalizeComplianceVerdict,
  PipelineRunSchema,
  ProductionModelConfigSchema,
  StyleProfileSchema,
  StyleReferenceSchema,
  TtsConfigSchema,
  type AgentModelConfig,
  type AgentResult,
  type AuditHistoryEntry,
  type ChannelProfile,
  type ChannelWorkspace,
  type UserProfilePreset,
  type ExportFile,
  type HistoryEntry,
  type KnowledgeBlock,
  type PipelineRun,
  type ProductionModelConfig,
  type StyleProfile,
  type StyleReference,
  type TtsConfig,
} from '../../shared/schemas';
import {
  NicheValidationThresholdsSchema,
  type NicheValidationThresholds,
} from '../../shared/nicheValidationConfig';
import {
  VideoAnalyticsEntrySchema,
  type VideoAnalyticsEntry,
} from '../../shared/analyticsLoop';
import { label } from '../config/labels';
import {
  MUSIC_LICENSE_EVIDENCE_STORAGE_KEY,
  validateMusicLicenseEvidence,
  type MusicLicenseEvidence,
} from '../config/musicLibrary';
import {
  clearTimelineState,
  TimelineStateSchema,
  TIMELINE_STORAGE_KEY,
  type TimelineState,
} from './timelineEngine';
import { EdlProjectSchema } from '../../shared/edl';
import {
  ResearchCacheEntrySchema,
  type ResearchCacheEntry,
} from '../../shared/researchCache';
import { decodedBase64ByteLength } from '../../shared/production';
import { RESEARCH_CACHE_STORAGE_KEY } from './researchCache';
import { clearAllAssets, countAllAssets } from './assetManager';
import { flushServerStorage, purgeReplacedLocal } from './serverStorage';
import {
  ACTORS_CORRUPT_BACKUP_KEY,
  ACTORS_STORAGE_KEY,
  clearActors,
} from './actors';
import {
  ActorProfileSchema,
  ActorReferencePhotoPayloadSchema,
  MAX_EXPORT_ACTORS,
  MAX_EXPORT_ACTOR_PHOTOS,
  type ActorProfile,
  type ActorReferencePhotoPayload,
} from '../../shared/production';

export const STORAGE_KEY = 'faceless_studio_state_v1';
export const CORRUPT_BACKUP_KEY = 'faceless_studio_state_corrupt_backup_v1';
export const MAX_IMPORT_BYTES = 15 * 1024 * 1024;
export const MAX_CORRUPT_BACKUP_BYTES = 2 * 1024 * 1024;

/**
 * Batas ekspor cadangan Prioritas 5: timeline, aset rakitan, cache
 * riset, dan bukti lisensi musik ikut sejauh aman. Aset rakitan dibatasi
 * per aset/total agar file tetap di bawah batas impor 15 MB bersama foto
 * aktor (maks 4 MB); aset yang tidak ikut wajib diperingatkan ke user.
 */
export const MAX_EXPORT_TIMELINE_PROJECTS = 20;
export const MAX_EXPORT_ASSEMBLY_ASSETS = 50;
export const MAX_EXPORT_ASSEMBLY_ASSET_BYTES = 2 * 1024 * 1024;
export const MAX_EXPORT_ASSEMBLY_ASSETS_TOTAL_BYTES = 4 * 1024 * 1024;
export const MAX_EXPORT_RESEARCH_CACHE_ENTRIES = MAX_CHANNEL_PROFILES + 1;
export const MAX_EXPORT_MUSIC_LICENSE_EVIDENCE = 50;

const BASE64_EXPORT_REGEX =
  /^(?:[A-Za-z0-9+/]{4})*(?:[A-Za-z0-9+/]{2}==|[A-Za-z0-9+/]{3}=)?$/;

export const AssemblyAssetPayloadSchema = z
  .object({
    id: z.string().trim().min(1).max(200),
    projectId: z.string().trim().min(1).max(200),
    clipId: z.string().trim().min(1).max(200).optional(),
    kind: z.enum(['video', 'image', 'audio']),
    name: z.string().trim().min(1).max(200),
    mimeType: z.string().trim().min(1).max(100),
    sizeBytes: z.number().int().min(1).max(MAX_EXPORT_ASSEMBLY_ASSET_BYTES),
    createdAt: z.string().min(1).max(64),
    data: z
      .string()
      .min(4)
      .max(Math.ceil(MAX_EXPORT_ASSEMBLY_ASSET_BYTES / 3) * 4)
      .regex(BASE64_EXPORT_REGEX, 'Data aset rakitan harus base64 yang valid.'),
  })
  .superRefine((asset, ctx) => {
    if (decodedBase64ByteLength(asset.data) !== asset.sizeBytes) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: 'sizeBytes aset rakitan tidak cocok dengan data base64.',
        path: ['sizeBytes'],
      });
    }
    const mime = asset.mimeType.toLowerCase();
    const mimeOk =
      asset.kind === 'video'
        ? mime.startsWith('video/')
        : asset.kind === 'audio'
          ? mime.startsWith('audio/')
          : ['image/png', 'image/jpeg', 'image/jpg', 'image/webp', 'image/gif'].includes(mime);
    if (!mimeOk) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: `mimeType aset rakitan tidak cocok dengan kind ${asset.kind}.`,
        path: ['mimeType'],
      });
    }
  });
export type AssemblyAssetPayload = z.infer<typeof AssemblyAssetPayloadSchema>;

export const MusicLicenseEvidenceSchema = z
  .object({
    youtubeAudioLibraryId: z.string().trim().min(1).max(200),
    libraryUrl: z.string().trim().min(1).max(1000),
    downloadedAt: z.string().trim().min(1).max(32),
  })
  .superRefine((evidence, ctx) => {
    const check = validateMusicLicenseEvidence(evidence);
    if (!check.ok) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: `Bukti lisensi musik tidak valid: ${check.missing.join(', ')}.`,
      });
    }
  });

export const ExportTimelineSchema = TimelineStateSchema.superRefine(
  (timeline, ctx) => {
    if (Object.keys(timeline.projects).length > MAX_EXPORT_TIMELINE_PROJECTS) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: `Timeline melebihi batas ${MAX_EXPORT_TIMELINE_PROJECTS} proyek per file ekspor.`,
        path: ['projects'],
      });
    }
    if (
      timeline.activeProjectId &&
      !timeline.projects[timeline.activeProjectId]
    ) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: 'activeProjectId timeline tidak ada di daftar proyek.',
        path: ['activeProjectId'],
      });
    }
  }
);

export const ExportExtrasSchema = z
  .object({
    timeline: ExportTimelineSchema.optional(),
    assemblyAssets: z
      .array(AssemblyAssetPayloadSchema)
      .max(MAX_EXPORT_ASSEMBLY_ASSETS)
      .optional(),
    researchCache: z
      .record(z.string().min(1).max(200), ResearchCacheEntrySchema)
      .optional(),
    musicLicenseEvidence: z
      .record(z.string().min(1).max(200), MusicLicenseEvidenceSchema)
      .optional(),
  })
  .superRefine((extras, ctx) => {
    const assets = extras.assemblyAssets ?? [];
    const total = assets.reduce((sum, a) => sum + a.sizeBytes, 0);
    if (total > MAX_EXPORT_ASSEMBLY_ASSETS_TOTAL_BYTES) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: 'Total aset rakitan dalam file melebihi batas 4 MB.',
        path: ['assemblyAssets'],
      });
    }
    const seen = new Set<string>();
    for (const asset of assets) {
      if (seen.has(asset.id)) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          message: `ID aset rakitan ${asset.id} duplikat dalam file ekspor.`,
          path: ['assemblyAssets'],
        });
      }
      seen.add(asset.id);
    }
    if (
      extras.researchCache &&
      Object.keys(extras.researchCache).length >
        MAX_EXPORT_RESEARCH_CACHE_ENTRIES
    ) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: 'Cache riset dalam file melebihi batas jumlah profil.',
        path: ['researchCache'],
      });
    }
    if (
      extras.musicLicenseEvidence &&
      Object.keys(extras.musicLicenseEvidence).length >
        MAX_EXPORT_MUSIC_LICENSE_EVIDENCE
    ) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: 'Bukti lisensi musik dalam file melebihi batas.',
        path: ['musicLicenseEvidence'],
      });
    }
  });

/** File ekspor penuh: ExportFile lama + bagian Prioritas 5 (opsional). */
export const FullExportFileSchema = ExportFileSchema.and(ExportExtrasSchema);
export type FullExportFile = ExportFile & z.infer<typeof ExportExtrasSchema>;

export interface PersistedAppData {
  profile: ChannelProfile;
  profileConfigured: boolean;
  /** Semua profil channel; data lama tanpa field ini dimigrasi jadi profil pertama. */
  channelProfiles?: ChannelWorkspace[];
  activeChannelProfileId?: string;
  /** Preset profil buatan user; data lama tanpa field ini = belum ada. */
  userProfilePresets?: UserProfilePreset[];
  styleProfiles: StyleProfile[];
  styleReferences: StyleReference[];
  modelConfigs: AgentModelConfig[];
  /** Versi migrasi pilihan model satu kali yang sudah diterapkan (lihat shared/defaults). */
  modelMigrationVersion?: number;
  ttsConfig?: TtsConfig;
  productionModelConfigs?: ProductionModelConfig[];
  /** Ambang validasi niche pilihan user; data lama tanpa field ini = bawaan. */
  nicheThresholds?: NicheValidationThresholds;
  knowledge: KnowledgeBlock[];
  /** ID blok bawaan yang sengaja dihapus user — jangan dihidupkan lagi oleh merge. */
  deletedKnowledgeBlockIds?: string[];
  history: HistoryEntry[];
  analyticsEntries?: VideoAnalyticsEntry[];
  activeRun: PipelineRun | null;
  lastIdeas?: AgentResult;
  lastAudit?: AgentResult;
  /** Riwayat audit (terbaru dulu, maks 10) — hasil lama tidak hilang saat audit ulang. */
  auditHistory?: AuditHistoryEntry[];
  lastAnalysis?: AgentResult;
  lastExportedAt?: string;
  changesSinceExport: number;
}

let inMemoryFallback: PersistedAppData | null = null;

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

interface BackupCorruptResult {
  backedUp: boolean;
  truncated: boolean;
  overwrittenPrevious: boolean;
}

function byteLengthOf(text: string): number {
  if (typeof TextEncoder !== 'undefined') {
    return new TextEncoder().encode(text).length;
  }
  return text.length * 2;
}

function extractEntryCounts(raw: string): Record<string, number> | undefined {
  try {
    const parsed = JSON.parse(raw) as unknown;
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return undefined;
    const counts: Record<string, number> = {};
    for (const [key, val] of Object.entries(parsed as Record<string, unknown>)) {
      if (Array.isArray(val)) counts[key] = val.length;
      else if (val !== null && val !== undefined) counts[key] = 1;
    }
    return counts;
  } catch {
    return undefined;
  }
}

function fitsMaxCorruptBytes(serialized: string): boolean {
  return (
    serialized.length <= MAX_CORRUPT_BACKUP_BYTES &&
    byteLengthOf(serialized) <= MAX_CORRUPT_BACKUP_BYTES
  );
}

function buildTruncatedPrefixBackup(raw: string, rawBytes: number): string {
  const backedUpAt = new Date().toISOString();
  let lo = 0;
  let hi = Math.min(raw.length, MAX_CORRUPT_BACKUP_BYTES);
  let best = JSON.stringify({
    truncated: true,
    originalBytes: rawBytes,
    backedUpAt,
    rawPrefix: '',
  });

  while (lo <= hi) {
    const mid = Math.floor((lo + hi) / 2);
    const candidate = JSON.stringify({
      truncated: true,
      originalBytes: rawBytes,
      backedUpAt,
      rawPrefix: raw.slice(0, mid),
    });
    if (fitsMaxCorruptBytes(candidate)) {
      best = candidate;
      lo = mid + 1;
    } else {
      hi = mid - 1;
    }
  }
  return best;
}

function buildPartialDroppedBackup(
  rawBytes: number,
  dropped: Record<string, unknown>
): { payload: string; truncated: boolean } {
  const backedUpAt = new Date().toISOString();
  const fullEnvelope = JSON.stringify({
    backedUpAt,
    originalBytes: rawBytes,
    dropped,
  });
  if (fitsMaxCorruptBytes(fullEnvelope)) {
    return { payload: fullEnvelope, truncated: false };
  }

  type PackedUnit =
    | { kind: 'history'; value: unknown; size: number }
    | { kind: 'section'; key: string; value: unknown; size: number };

  const units: PackedUnit[] = [];
  for (const [key, value] of Object.entries(dropped)) {
    if (key === 'history' && Array.isArray(value)) {
      for (const item of value) {
        let size = MAX_CORRUPT_BACKUP_BYTES + 1;
        try {
          size = byteLengthOf(JSON.stringify(item));
        } catch {
          // Biarkan ukuran di atas batas
        }
        units.push({ kind: 'history', value: item, size });
      }
    } else {
      let size = MAX_CORRUPT_BACKUP_BYTES + 1;
      try {
        size = byteLengthOf(JSON.stringify(value));
      } catch {
        // Biarkan ukuran di atas batas
      }
      units.push({ kind: 'section', key, value, size });
    }
  }

  units.sort((a, b) => a.size - b.size);

  const keptDropped: Record<string, unknown> = {};
  let omittedCount = 0;

  for (const unit of units) {
    if (unit.kind === 'history') {
      const prevArr = Array.isArray(keptDropped.history)
        ? (keptDropped.history as unknown[])
        : [];
      keptDropped.history = [...prevArr, unit.value];
      const testJson = JSON.stringify({
        truncated: true,
        backedUpAt,
        originalBytes: rawBytes,
        omittedCount,
        dropped: keptDropped,
      });
      if (!fitsMaxCorruptBytes(testJson)) {
        if (prevArr.length > 0) keptDropped.history = prevArr;
        else delete keptDropped.history;
        omittedCount += 1;
      }
    } else {
      keptDropped[unit.key] = unit.value;
      const testJson = JSON.stringify({
        truncated: true,
        backedUpAt,
        originalBytes: rawBytes,
        omittedCount,
        dropped: keptDropped,
      });
      if (!fitsMaxCorruptBytes(testJson)) {
        delete keptDropped[unit.key];
        omittedCount += 1;
      }
    }
  }

  if (omittedCount === 0) {
    omittedCount = 1;
  }

  let finalJson = JSON.stringify({
    truncated: true,
    backedUpAt,
    originalBytes: rawBytes,
    omittedCount,
    dropped: keptDropped,
  });

  if (!fitsMaxCorruptBytes(finalJson)) {
    finalJson = JSON.stringify({
      truncated: true,
      backedUpAt,
      originalBytes: rawBytes,
      omittedCount: units.length,
      dropped: {},
    });
  }

  return { payload: finalJson, truncated: true };
}

function backupCorruptRawPayload(
  raw: string,
  droppedOnly?: Record<string, unknown>
): BackupCorruptResult {
  try {
    if (typeof window === 'undefined' || !window.localStorage) {
      return { backedUp: false, truncated: false, overwrittenPrevious: false };
    }
    const overwrittenPrevious = window.localStorage.getItem(CORRUPT_BACKUP_KEY) !== null;
    const rawBytes = byteLengthOf(raw);
    let toStore = raw;
    let truncated = false;

    if (droppedOnly && Object.keys(droppedOnly).length > 0) {
      const partial = buildPartialDroppedBackup(rawBytes, droppedOnly);
      toStore = partial.payload;
      truncated = partial.truncated;
    } else if (!fitsMaxCorruptBytes(raw)) {
      truncated = true;
      toStore = buildTruncatedPrefixBackup(raw, rawBytes);
    }

    window.localStorage.setItem(CORRUPT_BACKUP_KEY, toStore);
    return { backedUp: true, truncated, overwrittenPrevious };
  } catch {
    // Abaikan jika kuota penyimpanan penuh saat membuat cadangan korup
    return { backedUp: false, truncated: false, overwrittenPrevious: false };
  }
}

export function getCorruptBackup(): string | null {
  try {
    if (typeof window !== 'undefined' && window.localStorage) {
      return window.localStorage.getItem(CORRUPT_BACKUP_KEY);
    }
  } catch {
    // Abaikan error akses localStorage
  }
  return null;
}

export function hasCorruptBackup(): boolean {
  return getCorruptBackup() !== null;
}

export function clearCorruptBackup(): void {
  try {
    if (typeof window !== 'undefined' && window.localStorage) {
      window.localStorage.removeItem(CORRUPT_BACKUP_KEY);
    }
  } catch {
    // Abaikan error akses localStorage
  }
}

function normalizeRunForPersistence(run: PipelineRun): PipelineRun {
  if (!run.complianceRounds || run.complianceRounds.length === 0) {
    return run;
  }
  return {
    ...run,
    complianceRounds: run.complianceRounds.map(normalizeComplianceVerdict),
  };
}

/**
 * Menyimpan state ke localStorage dengan try/catch.
 * Bila kuota penuh, membuang entri Riwayat tertua secara bertahap (maks HISTORY_MAX = 30).
 * Bila localStorage tidak tersedia, jatuh ke memori sementara dan mengembalikan peringatan.
 */
export function save(data: PersistedAppData): { ok: boolean; warning?: string } {
  const normalized: PersistedAppData = {
    ...data,
    activeRun: data.activeRun ? normalizeRunForPersistence(data.activeRun) : null,
    history: data.history.slice(0, HISTORY_MAX).map((entry) => ({
      ...entry,
      run: normalizeRunForPersistence(entry.run),
    })),
  };
  inMemoryFallback = normalized;

  try {
    if (typeof window === 'undefined' || !window.localStorage) {
      return {
        ok: false,
        warning: 'localStorage tidak tersedia; data hanya disimpan sementara di memori sesi.',
      };
    }

    const working = { ...normalized, history: [...normalized.history] };
    let clearedCorruptBackup = false;
    while (true) {
      try {
        window.localStorage.setItem(STORAGE_KEY, JSON.stringify(working));
        const warnings: string[] = [];
        if (clearedCorruptBackup) {
          warnings.push('cadangan data korup lama dihapus otomatis untuk memberi ruang penyimpanan');
        }
        if (working.history.length < normalized.history.length) {
          warnings.push(
            `${normalized.history.length - working.history.length} entri Riwayat tertua dihapus otomatis`
          );
        }
        return {
          ok: true,
          warning:
            warnings.length > 0
              ? `Kuota penyimpanan browser penuh; ${warnings.join(' dan ')}.`
              : undefined,
        };
      } catch (err) {
        if (isQuotaError(err)) {
          if (!clearedCorruptBackup && window.localStorage.getItem(CORRUPT_BACKUP_KEY) !== null) {
            window.localStorage.removeItem(CORRUPT_BACKUP_KEY);
            clearedCorruptBackup = true;
            continue;
          }
          if (working.history.length > 0) {
            working.history.pop(); // Entri terbaru berada di depan, tertua di belakang
            continue;
          }
        }
        throw err;
      }
    }
  } catch (err) {
    return {
      ok: false,
      warning: `Gagal menyimpan ke localStorage (${
        err instanceof Error ? err.message : 'kuota/izin browser'
      }). Data tetap aman di memori sesi; disarankan ekspor JSON.`,
    };
  }
}

export interface ClearLocalDataResult {
  ok: boolean;
  /** Metadata localStorage (state utama, timeline, aktor) terverifikasi hilang. */
  metadataCleared: boolean;
  /** Kegagalan per bagian; kosong bila semua terkonfirmasi terhapus. */
  failures: string[];
}

/**
 * Hapus SEMUA data lokal dan KONFIRMASI hasilnya: state utama, cadangan
 * korup, timeline EDL, metadata aktor (+cadangan korup aktor), dan seluruh
 * aset IndexedDB termasuk foto aktor. Bagian localStorage dihapus sinkron
 * lebih dulu; aset IndexedDB ditunggu sampai selesai lalu dihitung ulang.
 * Kegagalan dilaporkan, tidak ditelan diam-diam.
 */
export async function clearLocalData(): Promise<ClearLocalDataResult> {
  inMemoryFallback = null;
  const failures: string[] = [];

  const storage =
    typeof window !== 'undefined' && window.localStorage ? window.localStorage : null;
  if (!storage) {
    failures.push('localStorage tidak tersedia, metadata lokal belum bisa dihapus.');
  } else {
    for (const key of [STORAGE_KEY, CORRUPT_BACKUP_KEY, TIMELINE_STORAGE_KEY, RESEARCH_CACHE_STORAGE_KEY, MUSIC_LICENSE_EVIDENCE_STORAGE_KEY]) {
      try {
        storage.removeItem(key);
      } catch {
        failures.push(`Gagal menghapus ${key} dari localStorage.`);
      }
    }
    try {
      clearActors(storage);
    } catch (err) {
      failures.push(err instanceof Error ? err.message : 'Gagal menghapus metadata aktor.');
    }
    for (const key of [
      STORAGE_KEY,
      CORRUPT_BACKUP_KEY,
      TIMELINE_STORAGE_KEY,
      ACTORS_STORAGE_KEY,
      ACTORS_CORRUPT_BACKUP_KEY,
      RESEARCH_CACHE_STORAGE_KEY,
      MUSIC_LICENSE_EVIDENCE_STORAGE_KEY,
    ]) {
      try {
        if (storage.getItem(key) !== null) {
          failures.push(`Data ${key} masih terbaca setelah dihapus.`);
        }
      } catch {
        failures.push(`Gagal memverifikasi penghapusan ${key}.`);
      }
    }
  }
  clearTimelineState();
  if (storage) purgeReplacedLocal(storage);
  // Salinan di server ikut dihapus (server = sumber utama). Penghapusan
  // dikirim sekarang juga, dan kegagalannya dilaporkan.
  const stillOnServer = await flushServerStorage();
  if (stillOnServer.length > 0) {
    failures.push(`Penghapusan di server belum terkonfirmasi untuk: ${stillOnServer.join(', ')}.`);
  }
  const metadataCleared = failures.length === 0;

  try {
    await clearAllAssets();
    const remaining = await countAllAssets();
    if (remaining > 0) {
      failures.push(`Masih ada ${remaining} aset (termasuk kemungkinan foto aktor) di IndexedDB setelah dihapus.`);
    }
  } catch (err) {
    failures.push(
      `Gagal menghapus/memverifikasi aset IndexedDB termasuk foto aktor (${err instanceof Error ? err.message : 'IndexedDB tidak tersedia'}).`
    );
  }

  return { ok: failures.length === 0, metadataCleared, failures };
}

export interface MergeModelConfigsReport {
  configs: AgentModelConfig[];
  warnings: string[];
}

export function mergeModelConfigsWithReport(
  saved: AgentModelConfig[] | undefined,
  defaults: AgentModelConfig[]
): MergeModelConfigsReport {
  if (!saved || saved.length === 0) {
    return { configs: structuredClone(defaults), warnings: [] };
  }
  const byAgent = new Map(saved.map((c) => [c.agentId, c]));
  const warnings: string[] = [];
  const configs = defaults.map((def) => {
    const existing = byAgent.get(def.agentId);
    if (!existing) {
      return structuredClone(def);
    }
    const cloned = structuredClone(existing);
    if (cloned.timeoutMs <= 60000 && def.timeoutMs > cloned.timeoutMs) {
      cloned.timeoutMs = def.timeoutMs;
      warnings.push(
        `Timeout agent ${label(cloned.agentId)} (${cloned.agentId}) dinaikkan ke ${Math.round(
          def.timeoutMs / 1000
        )} detik.`
      );
    }
    return cloned;
  });
  return { configs, warnings };
}

export function mergeModelConfigs(
  saved: AgentModelConfig[] | undefined,
  defaults: AgentModelConfig[]
): AgentModelConfig[] {
  return mergeModelConfigsWithReport(saved, defaults).configs;
}

export function mergeKnowledgeBlocks(
  saved: KnowledgeBlock[] | undefined,
  defaults: KnowledgeBlock[],
  deletedIds: readonly string[] = []
): KnowledgeBlock[] {
  if (!saved || saved.length === 0) {
    return structuredClone(defaults).filter((d) => !deletedIds.includes(d.id));
  }
  const existingIds = new Set(saved.map((b) => b.id));
  const missingDefaults = defaults.filter(
    (d) => !existingIds.has(d.id) && !deletedIds.includes(d.id)
  );
  return [...structuredClone(saved), ...structuredClone(missingDefaults)];
}

export function load(): { data: Partial<PersistedAppData> | null; warning?: string } {
  try {
    if (typeof window === 'undefined' || !window.localStorage) {
      return {
        data: inMemoryFallback,
        warning: 'localStorage tidak tersedia; menggunakan penyimpanan memori sesi.',
      };
    }
    const raw = window.localStorage.getItem(STORAGE_KEY);
    if (!raw) return { data: inMemoryFallback };

    let parsedRaw: unknown;
    try {
      parsedRaw = JSON.parse(raw);
    } catch {
      const backupInfo = backupCorruptRawPayload(raw);
      const extraNotes: string[] = [];
      if (backupInfo.overwrittenPrevious) {
        extraNotes.push('cadangan korup sebelumnya ditimpa (maksimal 1 cadangan disimpan)');
      }
      if (backupInfo.truncated) {
        extraNotes.push('ukuran >2 MB sehingga hanya ringkasan diagnostik yang dicadangkan');
      }
      return {
        data: inMemoryFallback,
        warning: `Data tersimpan di localStorage rusak (JSON tidak valid); salinan dicadangkan sementara dan konfigurasi awal dimuat${
          extraNotes.length > 0 ? ` (${extraNotes.join('; ')})` : ''
        }.`,
      };
    }

    if (!parsedRaw || typeof parsedRaw !== 'object' || Array.isArray(parsedRaw)) {
      const backupInfo = backupCorruptRawPayload(raw);
      const extraNotes: string[] = [];
      if (backupInfo.overwrittenPrevious) {
        extraNotes.push('cadangan korup sebelumnya ditimpa (maksimal 1 cadangan disimpan)');
      }
      if (backupInfo.truncated) {
        extraNotes.push('ukuran >2 MB sehingga hanya ringkasan diagnostik yang dicadangkan');
      }
      return {
        data: inMemoryFallback,
        warning: `Format data tersimpan di localStorage tidak valid; salinan dicadangkan sementara dan konfigurasi awal dimuat${
          extraNotes.length > 0 ? ` (${extraNotes.join('; ')})` : ''
        }.`,
      };
    }

    const rec = parsedRaw as Record<string, unknown>;
    const clean: Partial<PersistedAppData> = {};
    const resetSections: string[] = [];
    const droppedForBackup: Record<string, unknown> = {};

    const trySection = <T>(
      key: keyof PersistedAppData,
      labelId: string,
      schema: z.ZodType<T>
    ) => {
      if (rec[key] === undefined) return;
      const checked = schema.safeParse(rec[key]);
      if (checked.success) {
        (clean as Record<string, unknown>)[key] = checked.data;
      } else {
        resetSections.push(labelId);
        droppedForBackup[key] = rec[key];
      }
    };

    trySection('profile', 'Profil Channel', StoredChannelProfileSchema);
    trySection('channelProfiles', 'Daftar Profil Channel', z.array(ChannelWorkspaceSchema).max(MAX_CHANNEL_PROFILES));
    trySection('activeChannelProfileId', 'Profil Channel Aktif', z.string().trim().max(100));
    trySection('userProfilePresets', 'Preset Profil User', z.array(UserProfilePresetSchema).max(MAX_USER_PROFILE_PRESETS));
    trySection('profileConfigured', 'Status Setup', z.boolean());
    trySection('styleProfiles', 'Profil Gaya', z.array(StyleProfileSchema));
    trySection('styleReferences', 'Referensi Gaya', z.array(StyleReferenceSchema));
    trySection('modelConfigs', 'Pengaturan Model', z.array(AgentModelConfigSchema));
    trySection('modelMigrationVersion', 'Versi Migrasi Model', z.number().int().min(0).max(1000));
    trySection('ttsConfig', 'Konfigurasi TTS', TtsConfigSchema);
    trySection('productionModelConfigs', 'Model Produksi', z.array(ProductionModelConfigSchema).max(10));
    trySection('nicheThresholds', 'Ambang Validasi Niche', NicheValidationThresholdsSchema);
    trySection('knowledge', 'Blok Pengetahuan', z.array(KnowledgeBlockSchema));

    // Validasi Riwayat Run per entri agar satu entri cacat tidak menghapus entri lain yang sehat (F-20)
    if (rec.history !== undefined) {
      if (Array.isArray(rec.history)) {
        const validHistory: HistoryEntry[] = [];
        const droppedHistory: unknown[] = [];
        for (const item of rec.history) {
          const checkedItem = HistoryEntrySchema.safeParse(item);
          if (checkedItem.success) {
            validHistory.push(checkedItem.data);
          } else {
            droppedHistory.push(item);
          }
        }
        clean.history = validHistory.slice(0, HISTORY_MAX);
        if (droppedHistory.length > 0) {
          resetSections.push(`Riwayat Run (${droppedHistory.length} entri tidak valid dilewati)`);
          droppedForBackup.history = droppedHistory;
        }
      } else {
        resetSections.push('Riwayat Run');
        droppedForBackup.history = rec.history;
      }
    }

    trySection('activeRun', 'Run Aktif', PipelineRunSchema.nullable());
    trySection('analyticsEntries', 'Loop Analitik', z.array(VideoAnalyticsEntrySchema).max(50));
    trySection('lastIdeas', 'Hasil Riset Terakhir', AgentResultSchema);
    trySection('lastAudit', 'Hasil Audit Terakhir', AgentResultSchema);
    trySection('auditHistory', 'Riwayat Audit', z.array(AuditHistoryEntrySchema).max(10));
    trySection('lastAnalysis', 'Hasil Analitik Terakhir', AgentResultSchema);
    trySection('lastExportedAt', 'Waktu Ekspor', z.string());
    trySection('changesSinceExport', 'Penghitung Perubahan', z.number().int().min(0));

    let backupInfo: BackupCorruptResult | undefined;
    if (resetSections.length > 0) {
      backupInfo = backupCorruptRawPayload(raw, droppedForBackup);
    }

    const backupDetails: string[] = [];
    if (backupInfo?.overwrittenPrevious) {
      backupDetails.push('cadangan korup sebelumnya ditimpa');
    }
    if (backupInfo?.truncated) {
      backupDetails.push('cadangan >2 MB diringkas');
    }

    return {
      data: clean,
      warning:
        resetSections.length > 0
          ? `Sebagian data lokal bermasalah sehingga direset/dilewati (cadangan tersimpan di browser${
              backupDetails.length > 0 ? `: ${backupDetails.join(', ')}` : ''
            }): ${resetSections.join(', ')}.`
          : undefined,
    };
  } catch {
    return {
      data: inMemoryFallback,
      warning: 'Gagal membaca data tersimpan dari localStorage; memuat konfigurasi awal.',
    };
  }
}

export type RawExportPayload = FullExportFile & { recoveryExport: true };

export interface ExportExtras {
  actors?: ActorProfile[];
  actorPhotos?: ActorReferencePhotoPayload[];
  timeline?: TimelineState;
  assemblyAssets?: AssemblyAssetPayload[];
  researchCache?: Record<string, ResearchCacheEntry>;
  musicLicenseEvidence?: Record<string, MusicLicenseEvidence>;
}

export function buildRawExportPayload(
  data: PersistedAppData,
  extras: ExportExtras = {}
): RawExportPayload {
  const normalizedHistory = data.history.slice(0, HISTORY_MAX).map((entry) => ({
    ...entry,
    run: normalizeRunForPersistence(entry.run),
  }));

  return {
    recoveryExport: true,
    schemaVersion: EXPORT_SCHEMA_VERSION,
    exportedAt: new Date().toISOString(),
    profile: data.profile,
    ...(data.channelProfiles
      ? {
          channelProfiles: data.channelProfiles.slice(0, MAX_CHANNEL_PROFILES),
          activeChannelProfileId: data.activeChannelProfileId || undefined,
        }
      : {}),
    ...(data.userProfilePresets?.length
      ? { userProfilePresets: data.userProfilePresets.slice(0, MAX_USER_PROFILE_PRESETS) }
      : {}),
    styleProfiles: data.styleProfiles,
    styleReferences: data.styleReferences,
    modelConfigs: data.modelConfigs,
    ...(data.ttsConfig ? { ttsConfig: data.ttsConfig } : {}),
    ...(data.productionModelConfigs ? { productionModelConfigs: data.productionModelConfigs } : {}),
    ...(data.nicheThresholds ? { nicheThresholds: data.nicheThresholds } : {}),
    knowledge: data.knowledge,
    history: normalizedHistory,
    ...(data.analyticsEntries?.length ? { analyticsEntries: data.analyticsEntries.slice(0, 50) } : {}),
    ...(data.lastIdeas ? { lastIdeas: data.lastIdeas } : {}),
    ...(data.lastAudit ? { lastAudit: data.lastAudit } : {}),
    ...(data.auditHistory?.length ? { auditHistory: data.auditHistory.slice(0, 10) } : {}),
    ...(data.lastAnalysis ? { lastAnalysis: data.lastAnalysis } : {}),
    ...(extras.actors ? { actors: extras.actors } : {}),
    ...(extras.actorPhotos ? { actorPhotos: extras.actorPhotos } : {}),
    ...(extras.timeline ? { timeline: extras.timeline } : {}),
    ...(extras.assemblyAssets ? { assemblyAssets: extras.assemblyAssets } : {}),
    ...(extras.researchCache ? { researchCache: extras.researchCache } : {}),
    ...(extras.musicLicenseEvidence
      ? { musicLicenseEvidence: extras.musicLicenseEvidence }
      : {}),
  };
}

/**
 * Mengekspor seluruh data persisten: multi-profil, preset user, profil
 * gaya, aktor + foto terbatas, timeline, aset rakitan terbatas, cache
 * riset, dan bukti lisensi musik (tanpa kunci API server, tanpa video
 * render akhir, dan tanpa frame).
 */
export function exportAll(
  data: PersistedAppData,
  extras: ExportExtras = {}
): FullExportFile {
  return FullExportFileSchema.parse(buildRawExportPayload(data, extras));
}

export type RecoverySectionKey =
  | keyof PersistedAppData
  | 'actors'
  | 'timeline'
  | 'assemblyAssets'
  | 'researchCache'
  | 'musicLicenseEvidence';

export interface RecoveryImportMeta {
  droppedSections: string[];
  keptSections: RecoverySectionKey[];
  partialData: Partial<PersistedAppData> & {
    actors?: ActorProfile[];
    actorPhotos?: ActorReferencePhotoPayload[];
    timeline?: TimelineState;
    assemblyAssets?: AssemblyAssetPayload[];
    researchCache?: Record<string, ResearchCacheEntry>;
    musicLicenseEvidence?: Record<string, MusicLicenseEvidence>;
  };
}

const RECOVERY_PLACEHOLDER_PROFILE: ChannelProfile = {
  contentMode: 'faceless',
  niche: 'Pemulihan Darurat',
  sensitiveNiche: false,
  audience: {
    ageRange: '18-34 tahun',
    interests: ['Umum'],
    level: 'Pemula',
  },
  language: 'Indonesia',
  tone: 'Informatif',
  platform: 'youtube_shorts',
  postingFrequency: '3x seminggu',
  targetDuration: '30-60 detik',
  voiceType: 'Narasi standar',
  visualStyle: {
    mode: 'template',
    template: 'Minimalis',
  },
};

function parseRecoveryExport(rec: Record<string, unknown>):
  | { ok: true; file: FullExportFile; recovery: RecoveryImportMeta }
  | { ok: false; error: string } {
  if (rec.schemaVersion !== EXPORT_SCHEMA_VERSION) {
    return {
      ok: false,
      error: `Versi skema file ekspor darurat tidak didukung (ditemukan ${String(rec.schemaVersion)}, diharapkan v${EXPORT_SCHEMA_VERSION}).`,
    };
  }

  const partialData: RecoveryImportMeta['partialData'] = {};
  const droppedSections: string[] = [];
  const keptSections: RecoverySectionKey[] = [];

  if (rec.profile !== undefined) {
    const checked = StoredChannelProfileSchema.safeParse(rec.profile);
    if (checked.success) {
      partialData.profile = checked.data;
      keptSections.push('profile');
    } else {
      droppedSections.push('Profil Channel');
    }
  }

  if (rec.channelProfiles !== undefined) {
    if (!Array.isArray(rec.channelProfiles)) {
      droppedSections.push('Daftar Profil Channel');
    } else {
      const validWorkspaces: ChannelWorkspace[] = [];
      const seenWorkspaceIds = new Set<string>();
      let droppedWorkspaces = 0;
      for (const item of rec.channelProfiles.slice(0, MAX_CHANNEL_PROFILES)) {
        const checked = ChannelWorkspaceSchema.safeParse(item);
        if (checked.success && !seenWorkspaceIds.has(checked.data.id)) {
          seenWorkspaceIds.add(checked.data.id);
          validWorkspaces.push(checked.data);
        } else {
          droppedWorkspaces += 1;
        }
      }
      if (rec.channelProfiles.length > MAX_CHANNEL_PROFILES) {
        droppedWorkspaces += rec.channelProfiles.length - MAX_CHANNEL_PROFILES;
      }
      if (droppedWorkspaces > 0) {
        droppedSections.push(`Daftar Profil Channel (${droppedWorkspaces} entri dilewati)`);
      }
      if (validWorkspaces.length > 0) {
        partialData.channelProfiles = validWorkspaces;
        keptSections.push('channelProfiles');
        const activeId =
          typeof rec.activeChannelProfileId === 'string' &&
          validWorkspaces.some((w) => w.id === rec.activeChannelProfileId)
            ? rec.activeChannelProfileId
            : validWorkspaces[0].id;
        partialData.activeChannelProfileId = activeId;
        keptSections.push('activeChannelProfileId');
      }
    }
  }

  if (rec.userProfilePresets !== undefined) {
    if (!Array.isArray(rec.userProfilePresets)) {
      droppedSections.push('Preset Profil User');
    } else {
      const validPresets: UserProfilePreset[] = [];
      const seenPresetIds = new Set<string>();
      let droppedPresets = 0;
      for (const item of rec.userProfilePresets.slice(0, MAX_USER_PROFILE_PRESETS)) {
        const checked = UserProfilePresetSchema.safeParse(item);
        if (checked.success && !seenPresetIds.has(checked.data.id)) {
          seenPresetIds.add(checked.data.id);
          validPresets.push(checked.data);
        } else {
          droppedPresets += 1;
        }
      }
      if (rec.userProfilePresets.length > MAX_USER_PROFILE_PRESETS) {
        droppedPresets += rec.userProfilePresets.length - MAX_USER_PROFILE_PRESETS;
      }
      if (droppedPresets > 0) {
        droppedSections.push(`Preset Profil User (${droppedPresets} entri dilewati)`);
      }
      if (rec.userProfilePresets.length === 0 || validPresets.length > 0) {
        partialData.userProfilePresets = validPresets;
        keptSections.push('userProfilePresets');
      }
    }
  }

  const tryRecoveryArray = <T>(
    key: 'styleProfiles' | 'styleReferences' | 'modelConfigs' | 'knowledge' | 'history' | 'auditHistory',
    labelName: string,
    itemSchema: z.ZodType<T>,
    maxItems: number
  ) => {
    const rawVal = rec[key];
    if (rawVal === undefined) return;
    if (!Array.isArray(rawVal)) {
      droppedSections.push(labelName);
      return;
    }
    const validItems: T[] = [];
    let droppedCount = 0;
    for (const item of rawVal) {
      const checked = itemSchema.safeParse(item);
      if (checked.success) {
        validItems.push(checked.data);
      } else {
        droppedCount += 1;
      }
    }
    if (droppedCount > 0) {
      droppedSections.push(`${labelName} (${droppedCount} entri dilewati)`);
    }
    if (rawVal.length === 0 || validItems.length > 0) {
      (partialData as Record<string, unknown>)[key] = validItems.slice(0, maxItems);
      keptSections.push(key);
    }
  };

  tryRecoveryArray('styleProfiles', 'Profil Gaya', StyleProfileSchema, 30);
  tryRecoveryArray('styleReferences', 'Referensi Gaya', StyleReferenceSchema, 30);
  tryRecoveryArray('modelConfigs', 'Pengaturan Model', AgentModelConfigSchema, 20);
  tryRecoveryArray('knowledge', 'Blok Pengetahuan', KnowledgeBlockSchema, 32);
  tryRecoveryArray('history', 'Riwayat Run', HistoryEntrySchema, HISTORY_MAX);

  if (Array.isArray(rec.analyticsEntries)) {
    const validAnalytics: VideoAnalyticsEntry[] = [];
    for (const item of rec.analyticsEntries) {
      const checked = VideoAnalyticsEntrySchema.safeParse(item);
      if (checked.success) validAnalytics.push(checked.data);
    }
    if (rec.analyticsEntries.length === 0 || validAnalytics.length > 0) {
      partialData.analyticsEntries = validAnalytics.slice(0, 50);
      keptSections.push('analyticsEntries');
    }
  }

  const tryRecoveryOptional = (
    key: 'lastIdeas' | 'lastAudit' | 'lastAnalysis',
    labelName: string
  ) => {
    if (rec[key] === undefined) return;
    const checked = AgentResultSchema.safeParse(rec[key]);
    if (checked.success) {
      partialData[key] = checked.data;
      keptSections.push(key);
    } else {
      droppedSections.push(labelName);
    }
  };

  if (rec.ttsConfig !== undefined) {
    const checkedTts = TtsConfigSchema.safeParse(rec.ttsConfig);
    if (checkedTts.success) {
      partialData.ttsConfig = checkedTts.data;
      keptSections.push('ttsConfig');
    } else {
      droppedSections.push('Konfigurasi TTS');
    }
  }

  if (rec.productionModelConfigs !== undefined) {
    const checkedProd = z.array(ProductionModelConfigSchema).max(10).safeParse(rec.productionModelConfigs);
    if (checkedProd.success) {
      partialData.productionModelConfigs = checkedProd.data;
      keptSections.push('productionModelConfigs');
    } else {
      droppedSections.push('Model Produksi');
    }
  }

  if (rec.nicheThresholds !== undefined) {
    const checkedThresholds = NicheValidationThresholdsSchema.safeParse(rec.nicheThresholds);
    if (checkedThresholds.success) {
      partialData.nicheThresholds = checkedThresholds.data;
      keptSections.push('nicheThresholds');
    } else {
      droppedSections.push('Ambang Validasi Niche');
    }
  }

  if (rec.actors !== undefined) {
    if (!Array.isArray(rec.actors)) {
      droppedSections.push('Aktor');
    } else {
      const validActors: ActorProfile[] = [];
      const seenActorIds = new Set<string>();
      let droppedActors = 0;
      for (const item of rec.actors.slice(0, MAX_EXPORT_ACTORS)) {
        const checked = ActorProfileSchema.safeParse(item);
        if (checked.success && !seenActorIds.has(checked.data.id)) {
          seenActorIds.add(checked.data.id);
          validActors.push(checked.data);
        } else {
          droppedActors += 1;
        }
      }
      if (rec.actors.length > MAX_EXPORT_ACTORS) {
        droppedActors += rec.actors.length - MAX_EXPORT_ACTORS;
      }
      if (droppedActors > 0) {
        droppedSections.push(`Aktor (${droppedActors} entri dilewati)`);
      }
      if (rec.actors.length === 0 || validActors.length > 0) {
        partialData.actors = validActors;
        keptSections.push('actors');
        const validPhotos: ActorReferencePhotoPayload[] = [];
        if (Array.isArray(rec.actorPhotos)) {
          for (const item of rec.actorPhotos.slice(0, MAX_EXPORT_ACTOR_PHOTOS)) {
            const checked = ActorReferencePhotoPayloadSchema.safeParse(item);
            if (
              checked.success &&
              validActors.some(
                (a) =>
                  a.id === checked.data.actorId &&
                  a.referencePhotos.some((ref) => ref.assetId === checked.data.assetId)
              )
            ) {
              validPhotos.push(checked.data);
            }
          }
        }
        partialData.actorPhotos = validPhotos;
      }
    }
  }

  // Prioritas 5: timeline (salvage per proyek), aset rakitan, cache
  // riset, bukti lisensi musik — toleran per entri seperti bagian lain.
  if (rec.timeline !== undefined) {
    const timelineRec =
      rec.timeline && typeof rec.timeline === 'object' && !Array.isArray(rec.timeline)
        ? (rec.timeline as Record<string, unknown>)
        : null;
    const projectsRec =
      timelineRec?.projects &&
      typeof timelineRec.projects === 'object' &&
      !Array.isArray(timelineRec.projects)
        ? (timelineRec.projects as Record<string, unknown>)
        : null;
    if (!projectsRec) {
      droppedSections.push('Timeline Rakit Video');
    } else {
      const projects: TimelineState['projects'] = {};
      let droppedProjects = 0;
      for (const [projectId, project] of Object.entries(projectsRec)) {
        if (Object.keys(projects).length >= MAX_EXPORT_TIMELINE_PROJECTS) {
          droppedProjects += 1;
          continue;
        }
        const checked = EdlProjectSchema.safeParse(project);
        if (checked.success && checked.data.projectId === projectId) {
          projects[projectId] = checked.data;
        } else {
          droppedProjects += 1;
        }
      }
      if (droppedProjects > 0) {
        droppedSections.push(
          `Timeline Rakit Video (${droppedProjects} proyek dilewati)`
        );
      }
      const activeId =
        typeof timelineRec?.activeProjectId === 'string' &&
        projects[timelineRec.activeProjectId]
          ? timelineRec.activeProjectId
          : (Object.keys(projects)[0] ?? null);
      partialData.timeline = { activeProjectId: activeId, projects };
      keptSections.push('timeline');
    }
  }

  if (rec.assemblyAssets !== undefined) {
    if (!Array.isArray(rec.assemblyAssets)) {
      droppedSections.push('Aset Rakit Video');
    } else {
      const validAssets: AssemblyAssetPayload[] = [];
      const seenAssetIds = new Set<string>();
      let totalAssetBytes = 0;
      let droppedAssets = 0;
      for (const item of rec.assemblyAssets) {
        const checked = AssemblyAssetPayloadSchema.safeParse(item);
        if (
          checked.success &&
          !seenAssetIds.has(checked.data.id) &&
          validAssets.length < MAX_EXPORT_ASSEMBLY_ASSETS &&
          totalAssetBytes + checked.data.sizeBytes <=
            MAX_EXPORT_ASSEMBLY_ASSETS_TOTAL_BYTES
        ) {
          seenAssetIds.add(checked.data.id);
          totalAssetBytes += checked.data.sizeBytes;
          validAssets.push(checked.data);
        } else {
          droppedAssets += 1;
        }
      }
      if (droppedAssets > 0) {
        droppedSections.push(`Aset Rakit Video (${droppedAssets} aset dilewati)`);
      }
      partialData.assemblyAssets = validAssets;
      keptSections.push('assemblyAssets');
    }
  }

  if (rec.researchCache !== undefined) {
    if (
      !rec.researchCache ||
      typeof rec.researchCache !== 'object' ||
      Array.isArray(rec.researchCache)
    ) {
      droppedSections.push('Cache Riset');
    } else {
      const validCache: Record<string, ResearchCacheEntry> = {};
      let droppedCache = 0;
      for (const [key, value] of Object.entries(
        rec.researchCache as Record<string, unknown>
      )) {
        const checked = ResearchCacheEntrySchema.safeParse(value);
        if (
          checked.success &&
          Object.keys(validCache).length < MAX_EXPORT_RESEARCH_CACHE_ENTRIES
        ) {
          validCache[key] = checked.data;
        } else {
          droppedCache += 1;
        }
      }
      if (droppedCache > 0) {
        droppedSections.push(`Cache Riset (${droppedCache} entri dilewati)`);
      }
      partialData.researchCache = validCache;
      keptSections.push('researchCache');
    }
  }

  if (rec.musicLicenseEvidence !== undefined) {
    if (
      !rec.musicLicenseEvidence ||
      typeof rec.musicLicenseEvidence !== 'object' ||
      Array.isArray(rec.musicLicenseEvidence)
    ) {
      droppedSections.push('Bukti Lisensi Musik');
    } else {
      const validEvidence: Record<string, MusicLicenseEvidence> = {};
      let droppedEvidence = 0;
      for (const [key, value] of Object.entries(
        rec.musicLicenseEvidence as Record<string, unknown>
      )) {
        const checked = MusicLicenseEvidenceSchema.safeParse(value);
        if (
          checked.success &&
          Object.keys(validEvidence).length <
            MAX_EXPORT_MUSIC_LICENSE_EVIDENCE
        ) {
          validEvidence[key] = checked.data;
        } else {
          droppedEvidence += 1;
        }
      }
      if (droppedEvidence > 0) {
        droppedSections.push(
          `Bukti Lisensi Musik (${droppedEvidence} entri dilewati)`
        );
      }
      partialData.musicLicenseEvidence = validEvidence;
      keptSections.push('musicLicenseEvidence');
    }
  }

  tryRecoveryOptional('lastIdeas', 'Hasil Riset Terakhir');
  tryRecoveryOptional('lastAudit', 'Hasil Audit Terakhir');
  tryRecoveryArray('auditHistory', 'Riwayat Audit', AuditHistoryEntrySchema, 10);
  tryRecoveryOptional('lastAnalysis', 'Hasil Analitik Terakhir');

  if (keptSections.length === 0) {
    return {
      ok: false,
      error: 'File ekspor darurat tidak memiliki bagian valid yang dapat dipulihkan.',
    };
  }

  const exportedAt =
    typeof rec.exportedAt === 'string' && rec.exportedAt.trim()
      ? rec.exportedAt.slice(0, 64)
      : new Date().toISOString();

  const file: FullExportFile = {
    schemaVersion: EXPORT_SCHEMA_VERSION,
    exportedAt,
    profile: partialData.profile ?? RECOVERY_PLACEHOLDER_PROFILE,
    ...(partialData.channelProfiles?.length
      ? {
          channelProfiles: partialData.channelProfiles,
          activeChannelProfileId: partialData.activeChannelProfileId,
        }
      : {}),
    ...(partialData.userProfilePresets?.length
      ? { userProfilePresets: partialData.userProfilePresets }
      : {}),
    styleProfiles: partialData.styleProfiles ?? [],
    styleReferences: partialData.styleReferences ?? [],
    modelConfigs: partialData.modelConfigs ?? [],
    ...(partialData.ttsConfig ? { ttsConfig: partialData.ttsConfig } : {}),
    ...(partialData.productionModelConfigs ? { productionModelConfigs: partialData.productionModelConfigs } : {}),
    ...(partialData.nicheThresholds ? { nicheThresholds: partialData.nicheThresholds } : {}),
    knowledge: partialData.knowledge ?? [],
    history: partialData.history ?? [],
    ...(partialData.analyticsEntries?.length ? { analyticsEntries: partialData.analyticsEntries } : {}),
    ...(partialData.lastIdeas ? { lastIdeas: partialData.lastIdeas } : {}),
    ...(partialData.lastAudit ? { lastAudit: partialData.lastAudit } : {}),
    ...(partialData.auditHistory?.length ? { auditHistory: partialData.auditHistory } : {}),
    ...(partialData.lastAnalysis ? { lastAnalysis: partialData.lastAnalysis } : {}),
    ...(partialData.actors ? { actors: partialData.actors } : {}),
    ...(partialData.actorPhotos ? { actorPhotos: partialData.actorPhotos } : {}),
    ...(partialData.timeline ? { timeline: partialData.timeline } : {}),
    ...(partialData.assemblyAssets
      ? { assemblyAssets: partialData.assemblyAssets }
      : {}),
    ...(partialData.researchCache
      ? { researchCache: partialData.researchCache }
      : {}),
    ...(partialData.musicLicenseEvidence
      ? { musicLicenseEvidence: partialData.musicLicenseEvidence }
      : {}),
  };

  return {
    ok: true,
    file,
    recovery: {
      droppedSections,
      keptSections,
      partialData,
    },
  };
}

/**
 * Memvalidasi file JSON impor dengan skema ExportFile secara ketat sebelum menimpa state,
 * atau secara toleran per-bagian bila ditandai sebagai file ekspor darurat (`recoveryExport: true`).
 */
export function importAll(
  rawJsonText: string
):
  | { ok: true; file: FullExportFile; recovery?: RecoveryImportMeta }
  | { ok: false; error: string } {
  if (rawJsonText.length > MAX_IMPORT_BYTES) {
    return {
      ok: false,
      error: `Ukuran file impor melebihi batas maksimum (${Math.round(MAX_IMPORT_BYTES / (1024 * 1024))} MB).`,
    };
  }

  let parsed: unknown;
  try {
    parsed = JSON.parse(rawJsonText);
  } catch {
    return { ok: false, error: 'File bukan JSON yang valid.' };
  }

  if (
    parsed &&
    typeof parsed === 'object' &&
    !Array.isArray(parsed) &&
    (parsed as Record<string, unknown>).recoveryExport === true
  ) {
    return parseRecoveryExport(parsed as Record<string, unknown>);
  }

  const checked = FullExportFileSchema.safeParse(parsed);
  if (!checked.success) {
    const details = checked.error.issues
      .slice(0, 4)
      .map((i) => `${i.path.join('.') || 'root'}: ${i.message}`)
      .join('; ');
    return {
      ok: false,
      error: `Struktur file impor tidak cocok atau versi skema bukan v${EXPORT_SCHEMA_VERSION}: ${details}`,
    };
  }

  return { ok: true, file: checked.data };
}

export function isDirty(data: Pick<PersistedAppData, 'changesSinceExport'>): boolean {
  return data.changesSinceExport > 0;
}

const RECOVERY_EXPORT_SECTION_KEYS = [
  'profile',
  'channelProfiles',
  'activeChannelProfileId',
  'userProfilePresets',
  'styleProfiles',
  'styleReferences',
  'modelConfigs',
  'ttsConfig',
  'productionModelConfigs',
  'knowledge',
  'history',
  'analyticsEntries',
  'lastIdeas',
  'lastAudit',
  'auditHistory',
  'lastAnalysis',
] as const;

/**
 * Bangun file ekspor darurat LANGSUNG dari localStorage mentah (dipakai
 * ErrorBoundary saat aplikasi crash dan state React tidak tersedia).
 * Formatnya sama dengan ekspor darurat normal (`recoveryExport: true` +
 * schemaVersion), jadi file ini bisa diimpor kembali lewat importAll —
 * bukan dump mentah STORAGE_KEY yang ditolak impor sendiri. Bagian yang
 * rusak dilewati per-bagian oleh parseRecoveryExport saat impor; aktor
 * dari kunci penyimpanannya ikut disertakan.
 */
export function buildRecoveryExportFromLocalStorage(
  storage?: Pick<Storage, 'getItem'> | null
): string {
  const store =
    storage ??
    (typeof window !== 'undefined' && window.localStorage ? window.localStorage : null);
  const payload: Record<string, unknown> = {
    recoveryExport: true,
    schemaVersion: EXPORT_SCHEMA_VERSION,
    exportedAt: new Date().toISOString(),
  };
  if (store) {
    try {
      const raw = store.getItem(STORAGE_KEY);
      const parsed = raw ? (JSON.parse(raw) as unknown) : null;
      if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
        const rec = parsed as Record<string, unknown>;
        for (const key of RECOVERY_EXPORT_SECTION_KEYS) {
          if (rec[key] !== undefined) payload[key] = rec[key];
        }
      }
    } catch {
      // State utama korup: file tetap format recovery; impor akan menolak
      // jujur bila tidak ada bagian valid, bukan menyamar berhasil.
    }
    // Bagian Prioritas 5 yang tersimpan di localStorage ikut ekspor
    // darurat. Aset rakitan/foto aktor di IndexedDB tidak bisa dibaca
    // sinkron saat crash, jadi tidak ikut file darurat ini.
    try {
      const rawTimeline = store.getItem(TIMELINE_STORAGE_KEY);
      const parsedTimeline = rawTimeline
        ? (JSON.parse(rawTimeline) as unknown)
        : null;
      if (parsedTimeline && typeof parsedTimeline === 'object') {
        payload.timeline = parsedTimeline;
      }
    } catch {
      // Timeline korup dilewati per-bagian saat impor.
    }
    try {
      const rawCache = store.getItem(RESEARCH_CACHE_STORAGE_KEY);
      const parsedCache = rawCache ? (JSON.parse(rawCache) as unknown) : null;
      if (parsedCache && typeof parsedCache === 'object' && !Array.isArray(parsedCache)) {
        const entries = (parsedCache as { entries?: unknown }).entries;
        if (entries && typeof entries === 'object' && !Array.isArray(entries)) {
          payload.researchCache = entries;
        } else {
          // Format lama satu entri tanpa label.
          payload.researchCache = { __tanpa_label__: parsedCache };
        }
      }
    } catch {
      // Cache korup dilewati per-bagian saat impor.
    }
    try {
      const rawEvidence = store.getItem(MUSIC_LICENSE_EVIDENCE_STORAGE_KEY);
      const parsedEvidence = rawEvidence
        ? (JSON.parse(rawEvidence) as unknown)
        : null;
      if (
        parsedEvidence &&
        typeof parsedEvidence === 'object' &&
        !Array.isArray(parsedEvidence)
      ) {
        payload.musicLicenseEvidence = parsedEvidence;
      }
    } catch {
      // Bukti korup dilewati per-bagian saat impor.
    }
    try {
      const rawActors = store.getItem(ACTORS_STORAGE_KEY);
      const parsedActors = rawActors ? (JSON.parse(rawActors) as unknown) : null;
      if (Array.isArray(parsedActors)) payload.actors = parsedActors;
    } catch {
      // Aktor korup dilewati; bagian lain tetap bisa dipulihkan.
    }
  }
  return JSON.stringify(payload);
}
