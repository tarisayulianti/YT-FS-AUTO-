import type { KeyframeGenerateRequest } from './api';
import { mergeProductionModelConfigs } from './defaults';
import type {
  ActorReferencePhotoPayload,
  DirectorShot,
  ProductionPlan,
} from './production';
import type { ProductionModelConfig } from './schemas';

/**
 * Eksekutor Gambar Kunci: request disusun dari slot `keyframe` Pengaturan
 * Model (provider+model+cadangan pilihan user) + shot rencana produksi.
 * Tidak ada model/provider yang diganti diam-diam: slot kosong atau provider
 * yang tidak mendukung gambar diblokir jujur sebelum jaringan.
 */

/** Proyek IndexedDB tempat aset gambar kunci hasil eksekutor disimpan klien. */
export const KEYFRAME_ASSET_PROJECT_ID = 'keyframe-library';

export function resolveKeyframeConfig(
  configs: ProductionModelConfig[] | undefined
): ProductionModelConfig {
  return mergeProductionModelConfigs(configs).find((c) => c.slotId === 'keyframe')!;
}

function slugify(text: string): string {
  const slug = text
    .toLowerCase()
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 60);
  return slug || 'rencana-produksi';
}

/** Penunjuk aset gambar kunci satu shot (clipId IndexedDB), tanpa base64. */
export function keyframeAssetClipId(planTitle: string, shotNo: number): string {
  return `${slugify(planTitle)}:shot-${shotNo}`;
}

export function keyframeAssetName(params: {
  planTitle: string;
  shotNo: number;
  isMock: boolean;
  mimeType: string;
  now?: number;
}): string {
  const ext =
    params.mimeType === 'image/jpeg'
      ? 'jpg'
      : params.mimeType === 'image/webp'
        ? 'webp'
        : 'png';
  const label = params.isMock ? 'simulasi-mock-' : '';
  return `gambar-kunci-${label}${slugify(params.planTitle)}-adegan-${params.shotNo}-${params.now ?? Date.now()}.${ext}`;
}

export type BuildKeyframeRequestResult =
  | {
      ok: true;
      request: KeyframeGenerateRequest;
      model: string;
      fallbackModel?: string;
      usedFallbackForEmptyModel?: boolean;
      isMock: boolean;
    }
  | { ok: false; error: string };

/**
 * Susun request gambar kunci satu shot + pre-check slot/foto SEBELUM jaringan.
 * Foto yang diteruskan hanya foto referensi utama aktor shot itu (payload
 * base64 terbatas dari IndexedDB); payload hanya hidup selama request dan
 * tidak disimpan ke riwayat/localStorage.
 */
export function buildKeyframeRequest(params: {
  plan: ProductionPlan;
  shot: DirectorShot;
  config: ProductionModelConfig;
  referencePhotos: ActorReferencePhotoPayload[];
}): BuildKeyframeRequestResult {
  const { plan, shot, config, referencePhotos } = params;

  if (config.providerId === 'elevenlabs') {
    return {
      ok: false,
      error:
        'Slot Gambar Kunci di Pengaturan Model memakai provider ElevenLabs yang tidak membuat gambar. Ubah provider slot ke Cloudflare, Gemini, atau Mock.',
    };
  }
  if (config.providerId === 'cloudflare' && shot.actorIds.length > 0) {
    return {
      ok: false,
      error:
        'Model gambar Cloudflare (FLUX/Leonardo) tidak menerima foto referensi wajah aktor. Untuk shot beraktor pakai provider Gemini di slot Gambar Kunci, atau buat shot tanpa aktor.',
    };
  }
  if (config.providerId === 'custom') {
    return {
      ok: false,
      error:
        'Provider Kustom belum mendukung pembuatan gambar (adapter-nya teks saja dan slot Gambar Kunci tidak punya Base URL). Ubah provider slot Gambar Kunci di Pengaturan Model.',
    };
  }

  const model = config.model.trim();
  const fallbackModel = config.fallbackModel.trim();
  if (!model && !fallbackModel) {
    return {
      ok: false,
      error:
        'Model slot Gambar Kunci belum diatur di Pengaturan Model. Isi model atau model cadangannya terlebih dahulu (tidak diganti default diam-diam).',
    };
  }

  const prompt = shot.keyframePrompt.trim();
  if (!prompt) {
    return { ok: false, error: `Adegan ${shot.shotNo} tidak memiliki prompt gambar kunci.` };
  }

  const shotActorIds = new Set(shot.actorIds);
  const declaredRefs = shot.referencePhotos ?? [];
  const photos = referencePhotos.filter((photo) => {
    if (!shotActorIds.has(photo.actorId) || photo.role !== 'primary') return false;
    if (declaredRefs.length === 0) return true;
    return declaredRefs.some(
      (ref) => ref.actorId === photo.actorId && ref.assetId === photo.assetId
    );
  });
  if (shot.actorIds.length > 0) {
    const covered = new Set(photos.map((p) => p.actorId));
    const missing = shot.actorIds.filter((actorId) => !covered.has(actorId));
    if (missing.length > 0) {
      const names = missing.map(
        (actorId) =>
          plan.actors.find((a) => a.id === actorId)?.characterName ?? actorId
      );
      return {
        ok: false,
        error: `Foto referensi utama belum terbaca untuk aktor: ${names.join(', ')}. Unggah ulang fotonya di menu Aktor sebelum membuat gambar kunci.`,
      };
    }
  }

  const usedFallbackForEmptyModel = !model;
  const primaryModel = model || fallbackModel;
  const extraFallback =
    model && fallbackModel && fallbackModel !== model ? fallbackModel : undefined;
  return {
    ok: true,
    model: primaryModel,
    ...(extraFallback ? { fallbackModel: extraFallback } : {}),
    ...(usedFallbackForEmptyModel ? { usedFallbackForEmptyModel: true } : {}),
    isMock: config.providerId === 'mock',
    request: {
      providerId: config.providerId,
      model: primaryModel,
      ...(extraFallback ? { fallbackModel: extraFallback } : {}),
      shotNo: shot.shotNo,
      keyframePrompt: prompt,
      aspectRatio: plan.aspectRatio,
      referencePhotos: photos,
    },
  };
}
