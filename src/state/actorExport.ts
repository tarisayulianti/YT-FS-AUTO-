import {
  MAX_ACTOR_PHOTO_BYTES,
  MAX_EXPORT_ACTORS,
  MAX_EXPORT_ACTOR_PHOTOS,
  MAX_EXPORT_ACTOR_PHOTOS_TOTAL_BYTES,
  type ActorProfile,
  type ActorReferencePhotoPayload,
} from '../../shared/production';
import { deleteAsset, getAsset, saveAsset, type StoredMediaAsset } from './assetManager';
import {
  blobToBase64,
  downscaleActorPhotoToJpeg,
  normalizeActorPhotoMimeType,
} from './actorReferencePhotos';
import { loadActorsWithStatus, saveActors } from './actors';

export const ACTOR_LIBRARY_PROJECT_ID = 'actor-library';

export interface ActorExportBundle {
  actors: ActorProfile[];
  actorPhotos: ActorReferencePhotoPayload[];
  /** Hal yang tidak ikut tereksport (foto hilang/terlalu besar/melewati batas) — wajib ditampilkan ke user. */
  warnings: string[];
}

export type ActorPhotoAssetReader = (assetId: string) => Promise<StoredMediaAsset | null>;

/**
 * Kumpulkan metadata + foto aktor untuk ekspor JSON secara aman:
 * hanya JPEG/PNG/WebP maks 512 KB per foto (diperkecil ulang bila bisa),
 * total maks 4 MB dan maks 100 foto. Yang tidak bisa ikut TIDAK dibuang
 * diam-diam: dicatat di warnings untuk ditampilkan ke user.
 */
export async function collectActorExport(
  actorsInput?: readonly ActorProfile[],
  readAsset: ActorPhotoAssetReader = (assetId) => getAsset(assetId),
  loadWarning?: string
): Promise<ActorExportBundle> {
  const warnings: string[] = [];
  let actors: ActorProfile[];
  if (actorsInput) {
    actors = [...actorsInput];
    if (loadWarning) warnings.push(loadWarning);
  } else {
    const loaded = loadActorsWithStatus();
    actors = loaded.actors;
    if (loaded.warning) warnings.push(loaded.warning);
  }
  if (actors.length > MAX_EXPORT_ACTORS) {
    warnings.push(
      `Hanya ${MAX_EXPORT_ACTORS} dari ${actors.length} aktor yang ikut ekspor (batas file); aktor selebihnya tidak ikut.`
    );
    actors = actors.slice(0, MAX_EXPORT_ACTORS);
  }

  const actorPhotos: ActorReferencePhotoPayload[] = [];
  let totalBytes = 0;
  for (const actor of actors) {
    for (const ref of actor.referencePhotos) {
      if (actorPhotos.length >= MAX_EXPORT_ACTOR_PHOTOS) {
        warnings.push(
          `Foto aktor ${actor.characterName} (${ref.assetId}) tidak ikut ekspor: batas ${MAX_EXPORT_ACTOR_PHOTOS} foto per file tercapai.`
        );
        continue;
      }
      const asset = await readAsset(ref.assetId).catch(() => null);
      if (!asset) {
        warnings.push(
          `Foto aktor ${actor.characterName} (${ref.assetId}) tidak ditemukan di IndexedDB, jadi hanya metadata aktor yang diekspor untuk foto itu.`
        );
        continue;
      }
      let blob: Blob = asset.blob;
      let mimeType = normalizeActorPhotoMimeType(asset.mimeType || blob.type);
      if (!mimeType || blob.size > MAX_ACTOR_PHOTO_BYTES) {
        const shrunk = await downscaleActorPhotoToJpeg(blob);
        if (!shrunk) {
          warnings.push(
            `Foto aktor ${actor.characterName} (${ref.assetId}) berformat ${asset.mimeType || blob.type || 'tidak dikenal'} / ${Math.round(blob.size / 1024)} KB dan tidak bisa diperkecil aman, jadi tidak ikut ekspor.`
          );
          continue;
        }
        blob = shrunk;
        mimeType = 'image/jpeg';
      }
      if (totalBytes + blob.size > MAX_EXPORT_ACTOR_PHOTOS_TOTAL_BYTES) {
        warnings.push(
          `Foto aktor ${actor.characterName} (${ref.assetId}) tidak ikut ekspor: total foto ekspor sudah mencapai batas 4 MB.`
        );
        continue;
      }
      totalBytes += blob.size;
      actorPhotos.push({
        actorId: actor.id,
        assetId: ref.assetId,
        role: ref.role,
        ...(ref.angle ? { angle: ref.angle } : {}),
        mimeType,
        sizeBytes: blob.size,
        data: await blobToBase64(blob),
      });
    }
  }
  return { actors, actorPhotos, warnings };
}

export function base64ToBlob(data: string, mimeType: string): Blob {
  const binary = atob(data);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i += 1) bytes[i] = binary.charCodeAt(i);
  return new Blob([bytes], { type: mimeType });
}

/** Jumlah referensi foto aktor yang tidak punya payload foto di file impor. */
export function countMissingActorPhotos(
  actors: readonly ActorProfile[] | undefined,
  actorPhotos: readonly ActorReferencePhotoPayload[] | undefined
): number {
  if (!actors) return 0;
  const present = new Set((actorPhotos ?? []).map((p) => `${p.actorId}|${p.assetId}`));
  let missing = 0;
  for (const actor of actors) {
    for (const ref of actor.referencePhotos) {
      if (!present.has(`${actor.id}|${ref.assetId}`)) missing += 1;
    }
  }
  return missing;
}

export interface ApplyActorImportDeps {
  existingActors?: readonly ActorProfile[];
  /** Simpan blob foto, kembalikan assetId BARU (jangan percaya assetId dari file). */
  savePhotoBlob?: (blob: Blob, name: string) => Promise<string>;
  deletePhoto?: (assetId: string) => Promise<void>;
  persistActors?: (actors: ActorProfile[]) => void;
}

export interface ApplyActorImportResult {
  actors: ActorProfile[];
  warnings: string[];
}

/**
 * Terapkan aktor dari file impor dengan MENGGANTI (bukan menggabung) aktor
 * lama, atomik sebisa mungkin:
 * 1. Foto file disimpan sebagai aset baru dengan assetId baru (assetId file
 *    tidak dipercaya, tidak bisa menimpa aset lain), metadata di-remap.
 * 2. Metadata aktor ditulis sekali; bila gagal, foto baru dihapus kembali
 *    dan aktor lama utuh.
 * 3. Baru setelah metadata commit, foto aktor lama dihapus; kegagalan di
 *    tahap ini dilaporkan sebagai peringatan yatim, bukan dibiarkan diam.
 * actors === undefined (file lama) berarti aktor lama dihapus agar tidak
 * tercampur diam-diam dengan data hasil impor.
 */
export async function applyActorImport(
  importedActors: readonly ActorProfile[] | undefined,
  importedPhotos: readonly ActorReferencePhotoPayload[] | undefined,
  deps: ApplyActorImportDeps = {}
): Promise<ApplyActorImportResult> {
  const existing = deps.existingActors ?? loadActorsWithStatus().actors;
  const savePhotoBlob =
    deps.savePhotoBlob ??
    (async (blob: Blob, name: string) => {
      const asset = await saveAsset({
        projectId: ACTOR_LIBRARY_PROJECT_ID,
        file: blob,
        name,
        expectedKind: 'image',
      });
      return asset.id;
    });
  const deletePhoto = deps.deletePhoto ?? ((assetId: string) => deleteAsset(assetId));
  const persistActors = deps.persistActors ?? ((list: ActorProfile[]) => saveActors(list));

  const warnings: string[] = [];
  const targetActors = importedActors ?? [];
  const photoByRef = new Map(
    (importedPhotos ?? []).map((p) => [`${p.actorId}|${p.assetId}`, p] as const)
  );

  const savedNewAssetIds: string[] = [];
  const remapped: ActorProfile[] = [];
  try {
    for (const actor of targetActors) {
      const referencePhotos: ActorProfile['referencePhotos'] = [];
      for (const ref of actor.referencePhotos) {
        const payload = photoByRef.get(`${actor.id}|${ref.assetId}`);
        if (!payload) {
          warnings.push(
            `Foto aktor ${actor.characterName} (${ref.assetId}) tidak ada di file impor; metadata aktor tetap dipulihkan, unggah ulang fotonya di menu Aktor.`
          );
          referencePhotos.push(ref);
          continue;
        }
        const blob = base64ToBlob(payload.data, payload.mimeType);
        if (blob.size !== payload.sizeBytes) {
          throw new Error(
            `Foto aktor ${actor.characterName} di file impor rusak (ukuran tidak cocok); impor aktor dibatalkan, aktor lama tidak berubah.`
          );
        }
        const ext = payload.mimeType === 'image/png' ? 'png' : payload.mimeType === 'image/webp' ? 'webp' : 'jpg';
        const newAssetId = await savePhotoBlob(blob, `aktor-${actor.id}-${ref.role}.${ext}`.slice(0, 200));
        savedNewAssetIds.push(newAssetId);
        referencePhotos.push({ ...ref, assetId: newAssetId });
      }
      remapped.push({ ...actor, referencePhotos });
    }
    persistActors(remapped);
  } catch (err) {
    const rollbackFailures: string[] = [];
    for (const assetId of savedNewAssetIds) {
      try {
        await deletePhoto(assetId);
      } catch {
        rollbackFailures.push(assetId);
      }
    }
    const base = err instanceof Error ? err.message : 'Gagal mengimpor aktor.';
    throw new Error(
      rollbackFailures.length > 0
        ? `${base} Foto impor yang sempat tersimpan juga gagal dihapus kembali (${rollbackFailures.join(', ')} mungkin tersisa di IndexedDB).`
        : base
    );
  }

  // Metadata baru sudah commit: hapus foto aktor lama agar tidak tercampur/yatim.
  const newAssetIds = new Set(savedNewAssetIds);
  const oldAssetIds = [
    ...new Set(existing.flatMap((actor) => actor.referencePhotos.map((ref) => ref.assetId))),
  ].filter((assetId) => !newAssetIds.has(assetId));
  const deleteFailures: string[] = [];
  for (const assetId of oldAssetIds) {
    try {
      await deletePhoto(assetId);
    } catch {
      deleteFailures.push(assetId);
    }
  }
  if (deleteFailures.length > 0) {
    warnings.push(
      `Aktor hasil impor sudah tersimpan, tetapi ${deleteFailures.length} foto aktor lama gagal dihapus (${deleteFailures.join(', ')}) dan mungkin tersisa di IndexedDB.`
    );
  }
  return { actors: remapped, warnings };
}
