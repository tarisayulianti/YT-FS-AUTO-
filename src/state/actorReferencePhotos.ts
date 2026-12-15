import {
  ACTOR_PHOTO_MIME_TYPES,
  MAX_ACTOR_PHOTO_BYTES,
  MAX_ACTOR_REFERENCE_PHOTOS_PER_ACTOR,
  type ActorPhotoMimeType,
  type ActorProfile,
  type ActorReferencePhotoPayload,
} from '../../shared/production';
import { getAsset, type StoredMediaAsset } from './assetManager';

/**
 * Membaca foto referensi aktor dari IndexedDB saat pipeline berjalan dan
 * menyiapkannya sebagai payload base64 terbatas untuk server.
 *
 * - Maks 2 foto per aktor (utama + 1 pendukung pertama).
 * - Format hanya JPEG/PNG/WebP; foto lain / terlalu besar diperkecil ulang
 *   menjadi JPEG maks 1024px di browser. Bila tidak bisa diperkecil,
 *   gagal jujur dengan pesan yang menyebut aktornya.
 * - Payload hanya hidup selama request visual; tidak disimpan ke
 *   localStorage/riwayat.
 */

export type ActorPhotoAssetReader = (assetId: string) => Promise<StoredMediaAsset | null>;

export function blobToBase64(blob: Blob): Promise<string> {
  return blob.arrayBuffer().then((buffer) => {
    const bytes = new Uint8Array(buffer);
    let binary = '';
    const chunk = 0x8000;
    for (let i = 0; i < bytes.length; i += chunk) {
      binary += String.fromCharCode(...bytes.subarray(i, i + chunk));
    }
    return btoa(binary);
  });
}

export function normalizeActorPhotoMimeType(raw: string): ActorPhotoMimeType | null {
  const mime = raw.toLowerCase().trim();
  if (mime === 'image/jpg') return 'image/jpeg';
  return (ACTOR_PHOTO_MIME_TYPES as readonly string[]).includes(mime)
    ? (mime as ActorPhotoMimeType)
    : null;
}

/** Perkecil gambar menjadi JPEG maks 1024px sisi terpanjang. Null bila browser tidak mendukung. */
/** Perkecil foto aktor untuk payload/ekspor; diekspor agar ekspor memakai batas yang sama. */
export async function downscaleActorPhotoToJpeg(blob: Blob): Promise<Blob | null> {
  try {
    if (typeof createImageBitmap !== 'function' || typeof document === 'undefined') {
      return null;
    }
    const bitmap = await createImageBitmap(blob);
    const scale = Math.min(1, 1024 / Math.max(bitmap.width, bitmap.height));
    const width = Math.max(1, Math.round(bitmap.width * scale));
    const height = Math.max(1, Math.round(bitmap.height * scale));
    const canvas = document.createElement('canvas');
    canvas.width = width;
    canvas.height = height;
    const ctx = canvas.getContext('2d');
    if (!ctx) return null;
    ctx.drawImage(bitmap, 0, 0, width, height);
    bitmap.close();
    for (const quality of [0.85, 0.7, 0.55]) {
      const out = await new Promise<Blob | null>((resolve) =>
        canvas.toBlob(resolve, 'image/jpeg', quality)
      );
      if (out && out.size <= MAX_ACTOR_PHOTO_BYTES) return out;
    }
    return null;
  } catch {
    return null;
  }
}

export async function loadActorReferencePhotoPayloads(
  actors: readonly ActorProfile[],
  readAsset: ActorPhotoAssetReader = (assetId) => getAsset(assetId)
): Promise<ActorReferencePhotoPayload[]> {
  const payloads: ActorReferencePhotoPayload[] = [];
  for (const actor of actors) {
    const refs = [
      ...actor.referencePhotos.filter((p) => p.role === 'primary'),
      ...actor.referencePhotos.filter((p) => p.role !== 'primary'),
    ].slice(0, MAX_ACTOR_REFERENCE_PHOTOS_PER_ACTOR);
    for (const ref of refs) {
      const asset = await readAsset(ref.assetId);
      if (!asset) {
        throw new Error(
          `Foto referensi aktor ${actor.characterName} tidak ditemukan di IndexedDB browser ini. Unggah ulang fotonya di menu Aktor.`
        );
      }
      let blob: Blob = asset.blob;
      let mimeType = normalizeActorPhotoMimeType(asset.mimeType || blob.type);
      if (!mimeType || blob.size > MAX_ACTOR_PHOTO_BYTES) {
        const shrunk = await downscaleActorPhotoToJpeg(blob);
        if (!shrunk) {
          throw new Error(
            `Foto referensi aktor ${actor.characterName} berformat ${asset.mimeType || blob.type || 'tidak dikenal'} / ${Math.round(blob.size / 1024)} KB dan tidak bisa diperkecil otomatis. Gunakan foto JPG/PNG/WebP maks ${Math.round(MAX_ACTOR_PHOTO_BYTES / 1024)} KB.`
          );
        }
        blob = shrunk;
        mimeType = 'image/jpeg';
      }
      payloads.push({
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
  return payloads;
}
