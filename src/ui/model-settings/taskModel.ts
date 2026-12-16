import {
  CLOUDFLARE_IMAGE_MODELS,
  ELEVENLABS_AUDIO_SLOT_IDS,
  ELEVENLABS_TTS_MODELS,
  type CatalogProviderId,
} from '../../../shared/constants';
import type { ProviderModelItem } from '../../../shared/api';
import type {
  AgentId,
  ProductionModelConfig,
  ProductionProviderId,
} from '../../../shared/schemas';
import {
  CLAUDE_LOGIN_QUICK_PICK_MODELS,
  DEFAULT_ELEVENLABS_MODEL_BY_SLOT,
  GEMINI_QUICK_PICK_MODELS,
} from '../../state/defaults';
import { describeModel } from '../modelDisplay';
import { label } from '../../config/labels';

export type TaskRef =
  | { kind: 'agent'; agentId: AgentId }
  | { kind: 'production'; slotId: ProductionModelConfig['slotId'] }
  | { kind: 'narration' };

export interface TaskRow {
  ref: TaskRef;
  key: string;
  name: string;
  providerId: string;
  model: string;
  note?: string;
}

export interface PickerOption {
  id: string;
  name: string;
  isFree: boolean;
  thinksFirst: boolean;
  catalog?: ProviderModelItem;
}

export const isCatalogProvider = (_id: string): _id is CatalogProviderId => false;

export const isAudioSlot = (slotId: string): boolean =>
  (ELEVENLABS_AUDIO_SLOT_IDS as readonly string[]).includes(slotId);

export function productionProviders(
  slot: ProductionModelConfig
): { options: ProductionProviderId[]; legacy: boolean } {
  const allowed: ProductionProviderId[] = isAudioSlot(slot.slotId)
    ? ['elevenlabs', 'mock']
    : slot.slotId === 'keyframe'
      ? ['cloudflare', 'gemini', 'mock']
      : ['gemini', 'mock'];
  const legacy = !allowed.includes(slot.providerId);
  // Config lama (OpenRouter/Nous/Custom) tidak ditawarkan lagi sebagai chip;
  // panel menampilkannya bermasalah + mengarahkan ke provider yang hidup.
  return { legacy, options: allowed };
}

export function taskName(ref: TaskRef): string {
  if (ref.kind === 'agent') return label(ref.agentId);
  if (ref.kind === 'production') {
    // Nama pendek di daftar; label slot lengkap tetap dipakai di layar detail.
    const short: Record<string, string> = {
      keyframe: 'Gambar Kunci',
      image_to_video: 'Image-to-Video',
      elevenlabs_dialogue: 'Dialog',
      elevenlabs_sfx: 'SFX',
      elevenlabs_music: 'Musik',
    };
    return short[ref.slotId] ?? label(ref.slotId);
  }
  return 'Narasi';
}

/**
 * Satu-satunya penyusun daftar pilihan model untuk semua tugas.
 * Urutan selalu: gratis dulu, baru berbayar; di dalam kelompok, nama A-Z.
 * Untuk narasi OpenRouter, model audio didahulukan di kelompoknya.
 */
export function buildPickerOptions(args: {
  providerId: string;
  catalog?: ProviderModelItem[];
  slotId?: string;
  audioFirst?: boolean;
}): PickerOption[] {
  const { providerId, catalog, slotId, audioFirst } = args;
  let options: PickerOption[] = [];
  if (isCatalogProvider(providerId) && catalog) {
    options = catalog.map((m) => ({
      id: m.id,
      name: m.name?.trim() || describeModel(providerId, m.id, m).name,
      isFree: m.isFree,
      thinksFirst: Boolean(m.reasoningMandatory || m.reasoningDefaultEnabled),
      catalog: m,
    }));
  } else if (providerId === 'gemini') {
    options = GEMINI_QUICK_PICK_MODELS.map((m) => ({
      id: m.id,
      name: describeModel(providerId, m.id).name,
      isFree: false,
      thinksFirst: false,
    }));
  } else if (providerId === 'cloudflare') {
    options = CLOUDFLARE_IMAGE_MODELS.map((m) => ({
      id: m.id,
      name: m.label,
      isFree: true,
      thinksFirst: false,
    }));
  } else if (providerId === 'claude-login') {
    options = CLAUDE_LOGIN_QUICK_PICK_MODELS.map((m) => ({
      id: m.id,
      name: m.label,
      isFree: false,
      thinksFirst: true,
    }));
  } else if (providerId === 'elevenlabs') {
    const slotDefault =
      slotId && slotId in DEFAULT_ELEVENLABS_MODEL_BY_SLOT
        ? DEFAULT_ELEVENLABS_MODEL_BY_SLOT[
            slotId as keyof typeof DEFAULT_ELEVENLABS_MODEL_BY_SLOT
          ]
        : undefined;
    const ids = Array.from(
      new Set([...(slotDefault ? [slotDefault] : []), ...ELEVENLABS_TTS_MODELS])
    );
    options = ids.map((id) => ({
      id,
      name: describeModel(providerId, id).name,
      isFree: false,
      thinksFirst: false,
    }));
  }
  const isAudio = (o: PickerOption) =>
    Boolean(
      o.catalog?.outputModalities?.includes('audio') ||
        /\b(audio|tts|speech|voice|kokoro|whisper)\b/i.test(o.id)
    );
  return options.sort((a, b) => {
    if (a.isFree !== b.isFree) return a.isFree ? -1 : 1;
    if (audioFirst && isAudio(a) !== isAudio(b)) return isAudio(a) ? -1 : 1;
    return a.name.localeCompare(b.name) || a.id.localeCompare(b.id);
  });
}

export function filterPickerOptions(
  options: PickerOption[],
  query: string
): PickerOption[] {
  const q = query.trim().toLowerCase();
  if (!q) return options;
  return options.filter(
    (o) => o.id.toLowerCase().includes(q) || o.name.toLowerCase().includes(q)
  );
}
