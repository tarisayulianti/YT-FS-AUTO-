import type {
  AgentId,
  AgentModelConfig,
  ProductionModelConfig,
  ProductionModelSlotId,
  ProviderId,
  TtsConfig,
} from './schemas';

// Daftar slot audio lokal (bukan impor nilai dari constants: constants
// me-re-export dari berkas ini, impor nilai balik = circular/TDZ).
const ELEVENLABS_AUDIO_SLOT_IDS_LOCAL = [
  'elevenlabs_dialogue',
  'elevenlabs_sfx',
  'elevenlabs_music',
] as const;
const LEGACY_ELEVENLABS_AUDIO_SLOT_ID_LOCAL = 'elevenlabs_audio';
function isElevenLabsAudioSlotIdLocal(slotId: string): boolean {
  return (ELEVENLABS_AUDIO_SLOT_IDS_LOCAL as readonly string[]).includes(slotId);
}

/**
 * ID model Gemini bawaan mengikuti scaffold AI Studio (gemini-4-hydrogen).
 * Tidak ada ID model yang ditulis di luar berkas konfigurasi ini (P-6).
 */
export const DEFAULT_GEMINI_MODEL = 'gemini-4-hydrogen';
/** Saran pilihan cepat Gemini di UI (satu-satunya daftar; jangan tulis ulang di JSX). */
export const GEMINI_QUICK_PICK_MODELS: Array<{ id: string; label: string }> = [
  { id: 'gemini-4-hydrogen', label: 'gemini-4-hydrogen (Default)' },
  { id: 'gemini-3.5-flash-lite', label: 'gemini-3.5-flash-lite' },
  { id: 'gemini-2.5-pro', label: 'gemini-2.5-pro' },
  { id: 'gemini-2.5-flash', label: 'gemini-2.5-flash' },
];
export const DEFAULT_MOCK_MODEL = 'mock-sim-v1';
/** Model Claude (login) bawaan saat user ganti provider ke Claude. */
export const DEFAULT_CLAUDE_LOGIN_MODEL = 'claude-sonnet-5-5';
export const CLAUDE_LOGIN_QUICK_PICK_MODELS: Array<{ id: string; label: string }> = [
  { id: 'claude-sonnet-5-5', label: 'Claude Sonnet 5.5 (login)' },
  { id: 'claude-opus-5-5', label: 'Claude Opus 5.5 (login)' },
  { id: 'claude-haiku-5-5', label: 'Claude Haiku 5.5 (login)' },
];
export const DEFAULT_OPENROUTER_MODEL = 'nvidia/nemotron-3-ultra-550b-a55b:free';
/**
 * Model bawaan Nous DIKOSONGKAN (audit 11 Des 2026): `qwen/qwen4-max:free`
 * belum terverifikasi ada di katalog Nous dan kunci Nous tidak ada di server.
 * Kosong = "belum diatur" di tab sampai ada bukti; jangan isi tebakan.
 */
export const DEFAULT_NOUS_MODEL = '';
export const DEFAULT_CUSTOM_MODEL = 'default-model';

/**
 * Model OpenRouter per agent (audit 11 Des 2026): tidak semua agent boleh
 * pakai model yang sama. Kepatuhan harus independen dari Penulis Naskah
 * (model berbeda), dan tugas yang menilai gambar (Pengarah Visual, Analis
 * Gaya Visual) butuh model yang menerima input gambar — Gemma 4 31B gratis
 * terverifikasi di katalog live OpenRouter (input image+text+video, output
 * text, structured output, web search). Agent lain tetap Nemotron gratis.
 */
export const OPENROUTER_MODEL_BY_AGENT: Partial<Record<AgentId, string>> = {
  visual: 'google/gemma-4-31b-it:free',
  compliance: 'google/gemma-4-31b-it:free',
  style_analyst: 'google/gemma-4-31b-it:free',
} as const;

/**
 * Saran awal model gratis per provider untuk fallback otomatis HTTP 402.
 * Ini HANYA nilai awal yang ditulis ke config agent (terlihat & bisa diubah/dikosongkan
 * user di tab Pengaturan Model); server membaca config user, bukan konstanta ini.
 * Fallback HARUS berbeda dari model utama (audit 11 Des 2026): cadangan yang
 * sama persis dengan model utama tidak berguna saat model utama gagal/limit.
 * Nemotron 3.5 Lightning gratis terverifikasi di katalog live OpenRouter dan
 * berbeda dari Nemotron Ultra maupun Gemma 4 31B yang dipakai agent.
 */
export const AUTO_FREE_FALLBACK_MODELS: Record<string, string> = {
  openrouter: 'nvidia/nemotron-3.5-lightning:free',
};

/**
 * Nilai temperature usulan dari BP 7.5 sebagai panduan referensi di Pengaturan Model.
 * Untuk Gemini nilai awal tetap null (menggunakan bawaan model).
 */
export const RECOMMENDED_AGENT_SETTINGS: Record<
  AgentId,
  { suggestedTemp: number; maxTokens: number; timeoutMs: number; useSearch: boolean }
> = {
  orchestrator: { suggestedTemp: 0.4, maxTokens: 4096, timeoutMs: 120000, useSearch: false },
  researcher: { suggestedTemp: 0.7, maxTokens: 6144, timeoutMs: 120000, useSearch: true },
  scriptwriter: { suggestedTemp: 0.8, maxTokens: 8192, timeoutMs: 120000, useSearch: false },
  visual: { suggestedTemp: 0.7, maxTokens: 8192, timeoutMs: 120000, useSearch: false },
  packaging: { suggestedTemp: 0.8, maxTokens: 3072, timeoutMs: 90000, useSearch: false },
  compliance: { suggestedTemp: 0.2, maxTokens: 6144, timeoutMs: 120000, useSearch: true },
  analyst: { suggestedTemp: 0.3, maxTokens: 4096, timeoutMs: 90000, useSearch: false },
  style_analyst: { suggestedTemp: 0.2, maxTokens: 4096, timeoutMs: 240000, useSearch: false },
};

/** Saran awal fallback gratis 402 untuk provider (ditulis ke config, bisa diubah/dikosongkan user). */
export function suggestedAutoFreeFallbackModel(providerId: ProviderId): string {
  return (AUTO_FREE_FALLBACK_MODELS as Record<string, string>)[providerId] ?? '';
}

export function createDefaultModelConfigs(
  providerId: ProviderId = 'gemini'
): AgentModelConfig[] {
  const baseModel =
    providerId === 'mock'
      ? DEFAULT_MOCK_MODEL
      : providerId === 'openrouter'
      ? DEFAULT_OPENROUTER_MODEL
      : providerId === 'claude-login'
      ? DEFAULT_CLAUDE_LOGIN_MODEL
      : providerId === 'nous'
      ? DEFAULT_NOUS_MODEL
      : providerId === 'custom'
      ? DEFAULT_CUSTOM_MODEL
      : DEFAULT_GEMINI_MODEL;

  return (Object.keys(RECOMMENDED_AGENT_SETTINGS) as AgentId[]).map((agentId) => {
    const rec = RECOMMENDED_AGENT_SETTINGS[agentId];
    // OpenRouter: agent tertentu pakai model berbeda (lihat OPENROUTER_MODEL_BY_AGENT).
    const model =
      providerId === 'openrouter'
        ? OPENROUTER_MODEL_BY_AGENT[agentId] ?? baseModel
        : providerId === 'gemini' &&
            (agentId === 'compliance' ||
              agentId === 'visual' ||
              agentId === 'style_analyst' ||
              agentId === 'researcher' ||
              agentId === 'analyst')
          ? 'gemini-3.5-flash-lite'
          : baseModel;
    return {
      agentId,
      providerId,
      model,
      fallbackModels: [],
      customBaseUrl: '',
      autoFreeFallbackModel: suggestedAutoFreeFallbackModel(providerId),
      temperature: rec.suggestedTemp,
      maxTokens: rec.maxTokens,
      timeoutMs: rec.timeoutMs,
      jsonMode: providerId === 'custom' ? 'json_object' : 'json_schema',
      useSearch: rec.useSearch,
      searchMode: 'two_step',
    };
  });
}

export const DEFAULT_MODEL_CONFIGS: AgentModelConfig[] = createDefaultModelConfigs('gemini');

/**
 * Migrasi satu kali pilihan user (14 Des 2026): Orkestrator + Penulis
 * Naskah ke Claude Sonnet, Pemeriksa Kepatuhan ke Claude Haiku (login),
 * 5 agent lain tidak disentuh. Config tersimpan browser menimpa default
 * kode, jadi pilihan diterapkan lewat migrasi berversi saat app dimuat;
 * versi tersimpan membuat migrasi jalan SEKALI — pilihan user sesudahnya
 * (termasuk mengembalikan agent ini ke Gemini) tidak ditimpa lagi.
 */
export const CLAUDE_AGENT_MIGRATION_VERSION = 1;
export const CLAUDE_AGENT_MIGRATION_MODELS: Partial<Record<AgentId, string>> = {
  orchestrator: 'claude-sonnet-5-5',
  scriptwriter: 'claude-sonnet-5-5',
  compliance: 'claude-haiku-5-5',
};

export function applyClaudeAgentMigration(
  configs: AgentModelConfig[],
  appliedVersion: number | undefined
): { configs: AgentModelConfig[]; version: number; applied: boolean } {
  if ((appliedVersion ?? 0) >= CLAUDE_AGENT_MIGRATION_VERSION) {
    return { configs, version: appliedVersion ?? CLAUDE_AGENT_MIGRATION_VERSION, applied: false };
  }
  return {
    configs: configs.map((cfg) => {
      const model = CLAUDE_AGENT_MIGRATION_MODELS[cfg.agentId];
      if (!model) return cfg;
      return {
        ...cfg,
        providerId: 'claude-login' as const,
        model,
        fallbackModels: [],
        autoFreeFallbackModel: '',
        jsonMode: 'json_object' as const,
      };
    }),
    version: CLAUDE_AGENT_MIGRATION_VERSION,
    applied: true,
  };
}

/**
 * Migrasi satu kali berikutnya (15 Des 2026, persetujuan user): Periset +
 * Analis Performa ke Gemini gemini-3.5-flash-lite karena kuota
 * gemini-4-hydrogen habis (429). Agent lain tidak disentuh. Versi 2
 * membuat migrasi jalan SEKALI — pilihan user sesudahnya tidak ditimpa.
 */
export const GEMINI_FLASH_LITE_MIGRATION_VERSION = 2;
export const GEMINI_FLASH_LITE_MIGRATION_AGENTS: AgentId[] = ['researcher', 'analyst'];
export const GEMINI_FLASH_LITE_MODEL = 'gemini-3.5-flash-lite';

export function applyGeminiFlashLiteMigration(
  configs: AgentModelConfig[],
  appliedVersion: number | undefined
): { configs: AgentModelConfig[]; version: number; applied: boolean } {
  if ((appliedVersion ?? 0) >= GEMINI_FLASH_LITE_MIGRATION_VERSION) {
    return {
      configs,
      version: appliedVersion ?? GEMINI_FLASH_LITE_MIGRATION_VERSION,
      applied: false,
    };
  }
  return {
    configs: configs.map((cfg) => {
      if (!GEMINI_FLASH_LITE_MIGRATION_AGENTS.includes(cfg.agentId)) return cfg;
      return {
        ...cfg,
        providerId: 'gemini' as const,
        model: GEMINI_FLASH_LITE_MODEL,
        fallbackModels: [],
        autoFreeFallbackModel: '',
        jsonMode: 'json_schema' as const,
      };
    }),
    version: GEMINI_FLASH_LITE_MIGRATION_VERSION,
    applied: true,
  };
}

/**
 * Rantai semua migrasi model berversi, urut versi: v1 Claude, lalu
 * v2 Gemini Flash-Lite. Config lama tanpa versi menjalankan keduanya;
 * config versi 1 hanya menjalankan v2; versi terbaru tidak mengubah apa pun.
 */
export const LATEST_MODEL_MIGRATION_VERSION = GEMINI_FLASH_LITE_MIGRATION_VERSION;

export function applyModelMigrations(
  configs: AgentModelConfig[],
  appliedVersion: number | undefined
): { configs: AgentModelConfig[]; version: number; applied: boolean } {
  const v1 = applyClaudeAgentMigration(configs, appliedVersion);
  const v2 = applyGeminiFlashLiteMigration(v1.configs, v1.version);
  return {
    configs: v2.configs,
    version: v2.version,
    applied: v1.applied || v2.applied,
  };
}

export type ModelPresetKind = 'all_gemini' | 'all_mock' | 'all_openrouter' | 'mixed';

export const MODEL_PRESETS: Record<'all_gemini' | 'all_mock' | 'all_openrouter', () => AgentModelConfig[]> = {
  all_gemini: () => createDefaultModelConfigs('gemini'),
  all_mock: () => createDefaultModelConfigs('mock'),
  all_openrouter: () => createDefaultModelConfigs('openrouter'),
};

export function detectModelPreset(configs: AgentModelConfig[]): ModelPresetKind {
  if (configs.every((c) => c.providerId === 'gemini')) return 'all_gemini';
  if (configs.every((c) => c.providerId === 'mock')) return 'all_mock';
  if (configs.every((c) => c.providerId === 'openrouter')) return 'all_openrouter';
  return 'mixed';
}

export function defaultModelForProvider(providerId: ProviderId): string {
  switch (providerId) {
    case 'gemini':
      return DEFAULT_GEMINI_MODEL;
    case 'mock':
      return DEFAULT_MOCK_MODEL;
    case 'claude-login':
      return DEFAULT_CLAUDE_LOGIN_MODEL;
    case 'cloudflare':
      // Sama dengan DEFAULT_CLOUDFLARE_IMAGE_MODEL di constants (berkas ini
      // tidak boleh impor nilai dari constants: circular).
      return '@cf/black-forest-labs/flux-2-klein-4b';
    case 'openrouter':
      return DEFAULT_OPENROUTER_MODEL;
    case 'nous':
      return DEFAULT_NOUS_MODEL;
    case 'custom':
      return DEFAULT_CUSTOM_MODEL;
  }
}

export const DEFAULT_TTS_CONFIG: TtsConfig = {
  providerId: 'elevenlabs',
  model: 'eleven_v4',
  voice: '',
  format: 'mp3',
};

/**
 * Model TTS yang diisi preset "Semua OpenRouter" bila model TTS masih kosong/model ElevenLabs. Terlihat & bisa diganti di tab.
 * Audit 11 Des 2026: `openai/gpt-4o-mini-tts` TIDAK ADA di katalog live OpenRouter
 * (404 di endpoint resmi /v1/audio/speech/models/openai/gpt-4o-mini-tts) — diganti
 * `google/gemini-2.5-flash-tts`, terverifikasi di daftar model speech live
 * (49 model, ?output_modalities=speech), multibahasa, murah. Suara bawaannya
 * "Zephyr" (suara "alloy" hanya berlaku untuk model OpenAI yang sudah tidak ada).
 */
export const DEFAULT_OPENROUTER_TTS_MODEL = 'google/gemini-2.5-flash-tts';
export const DEFAULT_OPENROUTER_TTS_VOICE = 'Zephyr';
/**
 * Model audio ElevenLabs per slot — JANGAN disamakan (audit 11 Des 2026):
 * dialog memakai model dialog, SFX memakai model sound-generation, musik memakai
 * model musik. Ketiganya terverifikasi di dokumentasi resmi ElevenLabs.
 * Perbaikan 12 Des 2026: dialog `eleven_v3` → `eleven_v4` (v4 rilis
 * 28 Sep 2026, pengganti v3, Text to Dialogue + TTS, 90+ bahasa,
 * 10.000 karakter/request; tag emosi `[emosi]` tetap didukung v4);
 * SFX `eleven_text_to_sound_v2` → `eleven_text_to_sound_v3` (v2 dihapus
 * 1 Mar 2027); musik `music_v1` → `music_v2_5` (v1 dihapus 31 Jan 2027).
 * DEFAULT_ELEVENLABS_AUDIO_MODEL dipertahankan sebagai alias dialog agar
 * impor lama tidak rusak.
 */
export const DEFAULT_ELEVENLABS_DIALOGUE_MODEL = 'eleven_v4';
export const DEFAULT_ELEVENLABS_SFX_MODEL = 'eleven_text_to_sound_v3';
export const DEFAULT_ELEVENLABS_MUSIC_MODEL = 'music_v2_5';
export const DEFAULT_ELEVENLABS_AUDIO_MODEL = 'eleven_v4';

/** Model Gambar Kunci bawaan (audit 11 Des 2026): tidak ada model pembuat
 * gambar GRATIS di katalog live OpenRouter, jadi slot ini memakai model
 * berbayar termurah yang terverifikasi mendukung output gambar:
 * `google/gemini-3.1-flash-lite-image` (~$0,00003/gambar di katalog live).
 * User boleh mengosongkan/mengganti di tab; jangan klik "Buat Gambar Kunci"
 * sebelum cek saldo/limit kunci OpenRouter. */
export const DEFAULT_KEYFRAME_MODEL = 'google/gemini-3.1-flash-lite-image';

export const PRODUCTION_MODEL_SLOT_ORDER: ProductionModelSlotId[] = [
  'keyframe',
  'image_to_video',
  'elevenlabs_dialogue',
  'elevenlabs_sfx',
  'elevenlabs_music',
];

/** Model bawaan tiap slot audio ElevenLabs (lihat konstanta di atas). */
export const DEFAULT_ELEVENLABS_MODEL_BY_SLOT = {
  elevenlabs_dialogue: DEFAULT_ELEVENLABS_DIALOGUE_MODEL,
  elevenlabs_sfx: DEFAULT_ELEVENLABS_SFX_MODEL,
  elevenlabs_music: DEFAULT_ELEVENLABS_MUSIC_MODEL,
} as const;

export function createDefaultProductionModelConfigs(): ProductionModelConfig[] {
  return [
    // Gambar kunci: model terverifikasi (lihat DEFAULT_KEYFRAME_MODEL).
    // Image-to-video tetap kosong: eksekutornya belum ada, jangan isi tebakan.
    { slotId: 'keyframe', providerId: 'gemini', model: 'gemini-3.1-flash-lite-image', fallbackModel: '' },
    { slotId: 'image_to_video', providerId: 'gemini', model: '', fallbackModel: '' },
    // Dialog/SFX/musik slot terpisah: provider+model+cadangan masing-masing,
    // modelnya BERBEDA per slot (model TTS tidak dipakai untuk SFX/musik).
    ...ELEVENLABS_AUDIO_SLOT_IDS_LOCAL.map((slotId) => ({
      slotId,
      providerId: 'elevenlabs' as const,
      model: DEFAULT_ELEVENLABS_MODEL_BY_SLOT[slotId],
      fallbackModel: '',
    })),
  ];
}

export const DEFAULT_PRODUCTION_MODEL_CONFIGS: ProductionModelConfig[] =
  createDefaultProductionModelConfigs();

/**
 * Lengkapi slot yang hilang dari data lama/impor dengan default; pilihan user
 * dipertahankan. Migrasi slot tunggal lama `elevenlabs_audio`: slot lama dulu
 * dipakai untuk dialog+SFX+musik sekaligus, jadi provider/model/cadangannya
 * DISALIN ke tiga slot baru yang belum diatur eksplisit — perilaku persis
 * sama seperti sebelum pemisahan, tidak ada yang hilang, dan user tinggal
 * mengubah slot yang ingin dibedakan. Slot baru eksplisit selalu menang.
 */
export function mergeProductionModelConfigs(
  saved: ProductionModelConfig[] | undefined
): ProductionModelConfig[] {
  const bySlot = new Map((saved ?? []).map((c) => [c.slotId, c]));
  const legacy = bySlot.get(LEGACY_ELEVENLABS_AUDIO_SLOT_ID_LOCAL);
  return createDefaultProductionModelConfigs().map((def) => {
    const existing = bySlot.get(def.slotId);
    if (existing) return { ...def, ...structuredClone(existing) };
    if (legacy && isElevenLabsAudioSlotIdLocal(def.slotId)) {
      return {
        slotId: def.slotId,
        providerId: legacy.providerId,
        model: legacy.model,
        fallbackModel: legacy.fallbackModel,
      };
    }
    return def;
  });
}

export type ModelPresetId = 'all_gemini' | 'all_mock' | 'all_openrouter';

/**
 * Preset ikut mengatur slot produksi secara masuk akal tanpa menghapus model pilihan user:
 * - all_mock: semua slot ke mock (model teks dipertahankan).
 * - all_openrouter/all_gemini: slot gambar kunci & image-to-video pindah provider
 *   (model dipertahankan hanya bila providernya memang sudah itu); slot dialog/
 *   SFX/musik ElevenLabs tidak disentuh (provider audio terpisah dari preset agent).
 */
export function productionConfigsForPreset(
  current: ProductionModelConfig[] | undefined,
  preset: ModelPresetId
): ProductionModelConfig[] {
  const merged = mergeProductionModelConfigs(current);
  if (preset === 'all_mock') {
    // Model kosong diisi model mock yang terlihat & bisa diganti di tab,
    // agar eksekutor simulasi (mis. gambar kunci) langsung bisa dites.
    return merged.map((c) => ({
      ...c,
      providerId: 'mock' as const,
      model: c.model.trim() ? c.model : DEFAULT_MOCK_MODEL,
    }));
  }
  const providerId = preset === 'all_openrouter' ? 'openrouter' : 'gemini';
  return merged.map((c) => {
    if (isElevenLabsAudioSlotIdLocal(c.slotId)) return c;
    if (c.providerId === providerId) return c;
    return { ...c, providerId, model: '', fallbackModel: '' };
  });
}

/**
 * Preset ikut mengatur TTS:
 * - all_mock: provider mock, model tersimpan dipertahankan.
 * - all_openrouter: provider openrouter; model kosong / model ElevenLabs diganti
 *   DEFAULT_OPENROUTER_TTS_MODEL (terlihat di tab, bisa diganti), model pilihan user dipertahankan.
 * - all_gemini: TTS tidak diubah (tidak ada provider TTS Gemini).
 */
export function ttsConfigForPreset(current: TtsConfig, preset: ModelPresetId): TtsConfig {
  if (preset === 'all_mock') return { ...current, providerId: 'mock' };
  if (preset === 'all_gemini') return { ...current };
  const model = current.model.trim();
  const looksElevenLabs = model.startsWith('eleven_');
  const modelReplaced = !model || looksElevenLabs;
  return {
    ...current,
    providerId: 'openrouter',
    model: modelReplaced ? DEFAULT_OPENROUTER_TTS_MODEL : current.model,
    // Suara "alloy" hanya berlaku untuk model TTS OpenAI yang sudah tidak
    // ada di katalog; bila model diganti ke Gemini TTS, pakai suara Zephyr
    // yang terverifikasi untuk model itu. Suara pilihan user dipertahankan.
    voice:
      modelReplaced && (!current.voice?.trim() || current.voice.trim() === 'alloy')
        ? DEFAULT_OPENROUTER_TTS_VOICE
        : current.voice,
  };
}
