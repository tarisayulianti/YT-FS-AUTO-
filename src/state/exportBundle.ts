import type { ResearchCacheEntry } from '../../shared/researchCache';
import {
  loadMusicLicenseEvidence,
  replaceMusicLicenseEvidence,
  type MusicLicenseEvidence,
} from '../config/musicLibrary';
import { ACTOR_LIBRARY_PROJECT_ID, base64ToBlob } from './actorExport';
import { blobToBase64 } from './actorReferencePhotos';
import {
  deleteAsset,
  listAllAssets,
  saveAsset,
  type StoredMediaAsset,
} from './assetManager';
import {
  MAX_EXPORT_ASSEMBLY_ASSETS,
  MAX_EXPORT_ASSEMBLY_ASSETS_TOTAL_BYTES,
  MAX_EXPORT_ASSEMBLY_ASSET_BYTES,
  MAX_EXPORT_TIMELINE_PROJECTS,
  type AssemblyAssetPayload,
} from './persistence';
import {
  loadAllResearchCacheEntries,
  replaceResearchCacheEntries,
} from './researchCache';
import {
  loadTimelineState,
  saveTimelineState,
  TimelineStateSchema,
  TIMELINE_STORAGE_KEY,
  type TimelineState,
} from './timelineEngine';

export interface StudioExportBundle {
  timeline: TimelineState;
  assemblyAssets: AssemblyAssetPayload[];
  researchCache: Record<string, ResearchCacheEntry>;
  musicLicenseEvidence: Record<string, MusicLicenseEvidence>;
  /** Hal yang tidak ikut ekspor — wajib ditampilkan ke user. */
  warnings: string[];
}

export interface CollectStudioExportDeps {
  timeline?: TimelineState;
  assets?: readonly StoredMediaAsset[];
  researchCache?: Record<string, ResearchCacheEntry>;
  musicLicenseEvidence?: Record<string, MusicLicenseEvidence>;
  listAssets?: () => Promise<StoredMediaAsset[]>;
}

/**
 * Kumpulkan bagian ekspor di luar state utama: timeline, aset rakitan
 * IndexedDB (bukan foto aktor, yang diekspor terpisah), cache riset
 * semua profil, dan bukti lisensi musik. Aset dibatasi maks 2 MB/aset,
 * total 4 MB, maks 50 aset; aset yang dirujuk timeline diprioritaskan.
 * Yang tidak ikut dicatat di warnings, tidak dibuang diam-diam.
 */
export async function collectStudioExport(
  deps: CollectStudioExportDeps = {}
): Promise<StudioExportBundle> {
  const warnings: string[] = [];
  if (!deps.timeline && typeof window !== 'undefined' && window.localStorage) {
    try {
      const rawTimeline = window.localStorage.getItem(TIMELINE_STORAGE_KEY);
      if (
        rawTimeline &&
        !TimelineStateSchema.safeParse(JSON.parse(rawTimeline)).success
      ) {
        warnings.push(
          'Timeline tersimpan rusak/tidak valid, jadi timeline tidak ikut ekspor apa adanya.'
        );
      }
    } catch {
      warnings.push(
        'Timeline tersimpan rusak/tidak valid, jadi timeline tidak ikut ekspor apa adanya.'
      );
    }
  }
  const fullTimeline = deps.timeline ?? loadTimelineState();

  let timeline = fullTimeline;
  const projectEntries = Object.entries(fullTimeline.projects);
  if (projectEntries.length > MAX_EXPORT_TIMELINE_PROJECTS) {
    const sorted = [...projectEntries].sort((a, b) => {
      if (a[0] === fullTimeline.activeProjectId) return -1;
      if (b[0] === fullTimeline.activeProjectId) return 1;
      return (b[1].updatedAt ?? '').localeCompare(a[1].updatedAt ?? '');
    });
    const kept = sorted.slice(0, MAX_EXPORT_TIMELINE_PROJECTS);
    timeline = {
      activeProjectId:
        fullTimeline.activeProjectId &&
        kept.some(([id]) => id === fullTimeline.activeProjectId)
          ? fullTimeline.activeProjectId
          : (kept[0]?.[0] ?? null),
      projects: Object.fromEntries(kept),
    };
    warnings.push(
      `Hanya ${MAX_EXPORT_TIMELINE_PROJECTS} dari ${projectEntries.length} proyek timeline yang ikut ekspor (batas file); proyek selebihnya tidak ikut.`
    );
  }

  const referencedAssetIds = new Set<string>();
  for (const project of Object.values(timeline.projects)) {
    for (const clip of project.clips) {
      if (clip.assetId) referencedAssetIds.add(clip.assetId);
    }
  }

  let allAssets: readonly StoredMediaAsset[];
  if (deps.assets) {
    allAssets = deps.assets;
  } else {
    try {
      allAssets = await (deps.listAssets ?? listAllAssets)();
    } catch (err) {
      allAssets = [];
      warnings.push(
        `Aset rakitan tidak bisa dibaca dari IndexedDB (${err instanceof Error ? err.message : 'IndexedDB tidak tersedia'}), jadi tidak ikut ekspor.`
      );
    }
  }
  const assembly = allAssets.filter(
    (asset) => asset.projectId !== ACTOR_LIBRARY_PROJECT_ID
  );
  const sortedAssets = [...assembly].sort((a, b) => {
    const aRef = referencedAssetIds.has(a.id) ? 0 : 1;
    const bRef = referencedAssetIds.has(b.id) ? 0 : 1;
    if (aRef !== bRef) return aRef - bRef;
    return b.createdAt.localeCompare(a.createdAt);
  });

  const assemblyAssets: AssemblyAssetPayload[] = [];
  let totalBytes = 0;
  for (const asset of sortedAssets) {
    if (assemblyAssets.length >= MAX_EXPORT_ASSEMBLY_ASSETS) {
      warnings.push(
        `Aset rakitan ${asset.name} tidak ikut ekspor: batas ${MAX_EXPORT_ASSEMBLY_ASSETS} aset per file tercapai.`
      );
      continue;
    }
    if (asset.blob.size > MAX_EXPORT_ASSEMBLY_ASSET_BYTES) {
      warnings.push(
        `Aset rakitan ${asset.name} (${Math.round(asset.blob.size / (1024 * 1024))} MB) tidak ikut ekspor: melebihi batas 2 MB per aset.`
      );
      continue;
    }
    if (totalBytes + asset.blob.size > MAX_EXPORT_ASSEMBLY_ASSETS_TOTAL_BYTES) {
      warnings.push(
        `Aset rakitan ${asset.name} tidak ikut ekspor: total aset ekspor sudah mencapai batas 4 MB.`
      );
      continue;
    }
    totalBytes += asset.blob.size;
    assemblyAssets.push({
      id: asset.id,
      projectId: asset.projectId,
      ...(asset.clipId ? { clipId: asset.clipId } : {}),
      kind: asset.kind,
      name: asset.name,
      mimeType: asset.mimeType || asset.blob.type,
      sizeBytes: asset.blob.size,
      createdAt: asset.createdAt,
      data: await blobToBase64(asset.blob),
    });
  }

  const exportedAssetIds = new Set(assemblyAssets.map((a) => a.id));
  const knownAssetIds = new Set(allAssets.map((a) => a.id));
  const missingReferenced = [...referencedAssetIds].filter(
    (id) => !exportedAssetIds.has(id) && !knownAssetIds.has(id)
  );
  if (missingReferenced.length > 0) {
    warnings.push(
      `${missingReferenced.length} aset yang dirujuk timeline tidak ditemukan di IndexedDB, jadi klipnya perlu diunggah ulang setelah impor.`
    );
  }

  return {
    timeline,
    assemblyAssets,
    researchCache: deps.researchCache ?? loadAllResearchCacheEntries(),
    musicLicenseEvidence:
      deps.musicLicenseEvidence ?? loadMusicLicenseEvidence(),
    warnings,
  };
}

export interface StudioImportSections {
  timeline?: TimelineState;
  assemblyAssets?: AssemblyAssetPayload[];
  researchCache?: Record<string, ResearchCacheEntry>;
  musicLicenseEvidence?: Record<string, MusicLicenseEvidence>;
}

export interface ApplyStudioImportDeps {
  existingAssets?: readonly StoredMediaAsset[];
  saveAssetBlob?: (
    payload: AssemblyAssetPayload,
    blob: Blob
  ) => Promise<string>;
  deleteAssetById?: (assetId: string) => Promise<void>;
  persistTimeline?: (timeline: TimelineState) => void;
  persistResearchCache?: (
    cache: Record<string, ResearchCacheEntry>
  ) => void;
  persistMusicLicenseEvidence?: (
    evidence: Record<string, MusicLicenseEvidence>
  ) => void;
}

/**
 * Terapkan bagian impor Prioritas 5. Hanya bagian yang diberikan yang
 * diganti (impor penuh memberikan semua bagian, termasuk kosong untuk
 * file lama; impor recovery hanya bagian yang lolos). Aset disimpan
 * dengan ID baru (ID file tidak dipercaya) dan rujukan klip timeline
 * di-remap. Aset rakitan lama dihapus hanya bila assemblyAssets ikut
 * diganti, sesudah aset baru tersimpan.
 */
export async function applyStudioImport(
  sections: StudioImportSections,
  deps: ApplyStudioImportDeps = {}
): Promise<{ warnings: string[] }> {
  const warnings: string[] = [];
  const saveAssetBlob =
    deps.saveAssetBlob ??
    (async (payload: AssemblyAssetPayload, blob: Blob) => {
      const saved = await saveAsset({
        projectId: payload.projectId,
        clipId: payload.clipId,
        file: blob,
        name: payload.name,
        expectedKind: payload.kind,
      });
      return saved.id;
    });
  const deleteAssetById =
    deps.deleteAssetById ?? ((assetId: string) => deleteAsset(assetId));

  const savedNewAssetIds: string[] = [];
  const remappedAssetIds = new Map<string, string>();
  try {
    if (sections.assemblyAssets) {
      for (const payload of sections.assemblyAssets) {
        const blob = base64ToBlob(payload.data, payload.mimeType);
        if (blob.size !== payload.sizeBytes) {
          throw new Error(
            `Aset rakitan ${payload.name} di file impor rusak (ukuran tidak cocok); impor bagian studio dibatalkan.`
          );
        }
        const newId = await saveAssetBlob(payload, blob);
        savedNewAssetIds.push(newId);
        remappedAssetIds.set(payload.id, newId);
      }
    }

    if (sections.timeline) {
      const projects: TimelineState['projects'] = {};
      for (const [projectId, project] of Object.entries(
        sections.timeline.projects
      )) {
        projects[projectId] = {
          ...project,
          clips: project.clips.map((clip) =>
            clip.assetId && remappedAssetIds.has(clip.assetId)
              ? { ...clip, assetId: remappedAssetIds.get(clip.assetId) }
              : clip
          ),
        };
      }
      (deps.persistTimeline ?? saveTimelineState)({
        activeProjectId: sections.timeline.activeProjectId,
        projects,
      });
    }
    if (sections.researchCache) {
      (deps.persistResearchCache ?? replaceResearchCacheEntries)(
        sections.researchCache
      );
    }
    if (sections.musicLicenseEvidence) {
      (deps.persistMusicLicenseEvidence ?? replaceMusicLicenseEvidence)(
        sections.musicLicenseEvidence
      );
    }
  } catch (err) {
    const rollbackFailures: string[] = [];
    for (const assetId of savedNewAssetIds) {
      try {
        await deleteAssetById(assetId);
      } catch {
        rollbackFailures.push(assetId);
      }
    }
    const base =
      err instanceof Error ? err.message : 'Gagal mengimpor bagian studio.';
    throw new Error(
      rollbackFailures.length > 0
        ? `${base} Aset impor yang sempat tersimpan juga gagal dihapus kembali (${rollbackFailures.join(', ')} mungkin tersisa di IndexedDB).`
        : base
    );
  }

  if (sections.assemblyAssets) {
    let existing: readonly StoredMediaAsset[] = deps.existingAssets ?? [];
    if (!deps.existingAssets) {
      try {
        existing = await listAllAssets();
      } catch {
        warnings.push(
          'Aset rakitan lama tidak bisa diperiksa untuk dihapus; mungkin tersisa di IndexedDB.'
        );
        existing = [];
      }
    }
    const newIds = new Set(savedNewAssetIds);
    const oldAssemblyIds = existing
      .filter(
        (asset) =>
          asset.projectId !== ACTOR_LIBRARY_PROJECT_ID &&
          !newIds.has(asset.id)
      )
      .map((asset) => asset.id);
    const deleteFailures: string[] = [];
    for (const assetId of oldAssemblyIds) {
      try {
        await deleteAssetById(assetId);
      } catch {
        deleteFailures.push(assetId);
      }
    }
    if (deleteFailures.length > 0) {
      warnings.push(
        `Impor studio sudah tersimpan, tetapi ${deleteFailures.length} aset rakitan lama gagal dihapus (${deleteFailures.join(', ')}) dan mungkin tersisa di IndexedDB.`
      );
    }
  }

  return { warnings };
}
