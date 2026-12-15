/**
 * Eksekutor Gambar Kunci untuk Rakit Video: memakai logika request yang sama
 * dengan Studio Video (slot Gambar Kunci Pengaturan Model + foto referensi
 * aktor), tapi dipanggil dari halaman Rakit agar adegan yang belum punya
 * gambar kunci bisa dibuat tanpa pindah halaman. Hasil disimpan ke proyek
 * IndexedDB 'keyframe-library' yang sama, lalu dipasang ke klip adegan EDL
 * lewat attachKeyframeAssetsToEdl (shared/edl.ts).
 */
import { generateKeyframe } from '../api/client';
import {
  buildKeyframeRequest,
  KEYFRAME_ASSET_PROJECT_ID,
  keyframeAssetClipId,
  keyframeAssetName,
  resolveKeyframeConfig,
} from '../../shared/keyframeRequest';
import type { DirectorShot, ProductionPlan } from '../../shared/production';
import type { ProductionModelConfig } from '../../shared/schemas';
import { loadActorReferencePhotoPayloads } from './actorReferencePhotos';
import {
  listAssetsForProject,
  saveAsset,
  type StoredMediaAsset,
} from './assetManager';

export interface GeneratedKeyframe {
  assetId: string;
  shotNo: number;
  isMock: boolean;
  providerId: string;
  model: string;
  usedFallbackModel: boolean;
}

/**
 * Buat satu gambar kunci untuk satu adegan rencana produksi dan simpan ke
 * IndexedDB. Pre-check slot/foto dilakukan SEBELUM jaringan (sama seperti
 * Studio Video); gagal = error jujur, tidak ada aset palsu yang disimpan.
 */
export async function generateAndSaveKeyframe(params: {
  plan: ProductionPlan;
  shot: DirectorShot;
  productionModelConfigs: readonly ProductionModelConfig[] | undefined;
}): Promise<GeneratedKeyframe> {
  const { plan, shot } = params;
  const config = resolveKeyframeConfig(
    params.productionModelConfigs ? [...params.productionModelConfigs] : undefined
  );
  if (!config) {
    throw new Error(
      'Slot Gambar Kunci belum ada di Pengaturan Model. Atur dulu slot Gambar Kunci sebelum membuat gambar kunci.'
    );
  }
  const actors = plan.actors.filter((actor) => shot.actorIds.includes(actor.id));
  const referencePhotos =
    actors.length > 0 ? await loadActorReferencePhotoPayloads(actors) : [];
  const built = buildKeyframeRequest({ plan, shot, config, referencePhotos });
  if (!built.ok) {
    throw new Error(built.error);
  }
  const result = await generateKeyframe(built.request);
  const binary = atob(result.imageBase64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i += 1) bytes[i] = binary.charCodeAt(i);
  const blob = new Blob([bytes], { type: result.mimeType });
  const saved = await saveAsset({
    projectId: KEYFRAME_ASSET_PROJECT_ID,
    clipId: keyframeAssetClipId(plan.title, shot.shotNo),
    file: blob,
    name: keyframeAssetName({
      planTitle: plan.title,
      shotNo: shot.shotNo,
      isMock: result.isMock,
      mimeType: result.mimeType,
    }),
    expectedKind: 'image',
  });
  return {
    assetId: saved.id,
    shotNo: shot.shotNo,
    isMock: result.isMock,
    providerId: result.providerId,
    model: result.model,
    usedFallbackModel: result.usedFallbackModel ?? false,
  };
}

/**
 * Muat gambar kunci tersimpan untuk satu rencana produksi: satu aset terbaru
 * per nomor adegan (daftar IndexedDB sudah terurut terbaru dulu).
 * Tanpa IndexedDB (mis. tes headless) = peta kosong, bukan error.
 */
export async function loadKeyframesForPlan(
  planTitle: string
): Promise<Map<number, StoredMediaAsset>> {
  const out = new Map<number, StoredMediaAsset>();
  if (!planTitle.trim() || typeof indexedDB === 'undefined') return out;
  const assets = await listAssetsForProject(KEYFRAME_ASSET_PROJECT_ID);
  for (const asset of assets) {
    if (asset.kind !== 'image' || !asset.clipId) continue;
    const match = asset.clipId.match(/:shot-(\d+)$/);
    if (!match) continue;
    const shotNo = Number(match[1]);
    if (asset.clipId !== keyframeAssetClipId(planTitle, shotNo)) continue;
    if (!out.has(shotNo)) out.set(shotNo, asset);
  }
  return out;
}
