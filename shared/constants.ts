export const PLATFORMS = ['youtube_long', 'youtube_shorts', 'tiktok'] as const;

export const AGENT_IDS = [
  'orchestrator',
  'researcher',
  'scriptwriter',
  'visual',
  'packaging',
  'compliance',
  'analyst',
  'style_analyst',
] as const;

export const PIPELINE_STEP_IDS = [
  'researcher',
  'scriptwriter',
  'visual',
  'packaging',
  'compliance',
  'orchestrator',
] as const;

export const REVISABLE_AGENT_IDS = [
  'scriptwriter',
  'visual',
  'packaging',
] as const;

export const JSON_MODES = ['json_schema', 'json_object', 'prompt_only'] as const;

export const SEARCH_MODES = ['two_step', 'single'] as const;

export const PROVIDER_IDS = ['mock', 'gemini', 'claude-login', 'cloudflare', 'openrouter', 'nous', 'custom'] as const;

/** Provider yang ditampilkan/dipilih user untuk tugas agent teks (keputusan
 * 14 Des 2026: OpenRouter & Nous dihapus; Custom disembunyikan karena
 * membingungkan tanpa katalog). Cloudflare Workers AI khusus slot Gambar
 * Kunci (produksi), bukan agent teks. PROVIDER_IDS tetap lengkap hanya
 * untuk membaca config lama. */
export const UI_PROVIDER_IDS = ['gemini', 'claude-login', 'mock'] as const;

/**
 * Model gambar Cloudflare Workers AI yang didukung slot Gambar Kunci
 * (terverifikasi katalog live 16 Des 2026). Ini allowlist server: model
 * Cloudflare lain ditolak jujur. Leonardo menerima width/height (rasio
 * 9:16/16:9/1:1); FLUX.2 klein 4B juga mengikuti rasio (width/height, 4
 * langkah tetap, input multipart); FLUX.1 Schnell keluarannya kotak
 * 1024x1024 tetap. Bawaan: FLUX.2 klein 4B; Phoenix tetap bisa dipilih.
 */
export const CLOUDFLARE_IMAGE_MODELS = [
  { id: '@cf/black-forest-labs/flux-2-klein-4b', label: 'FLUX.2 klein 4B (rasio bebas, model mitra: cek biaya)' },
  { id: '@cf/leonardo/phoenix-1.0', label: 'Leonardo Phoenix 1.0 (gratis, rasio bebas)' },
  { id: '@cf/leonardo/lucid-origin', label: 'Leonardo Lucid Origin (gratis, rasio bebas)' },
  { id: '@cf/black-forest-labs/flux-1-schnell', label: 'FLUX.1 Schnell (gratis, kotak 1:1)' },
] as const;
export const DEFAULT_CLOUDFLARE_IMAGE_MODEL = '@cf/black-forest-labs/flux-2-klein-4b';

/** Model Claude (login) yang benar-benar jalan lewat bridge lokal
 * (terverifikasi dari artifact trace bridge, 14 Des 2026). */
export const CLAUDE_LOGIN_MODELS = [
  { id: 'claude-sonnet-5-5', label: 'Claude Sonnet 5.5 (login)' },
  { id: 'claude-opus-5-5', label: 'Claude Opus 5.5 (login)' },
  { id: 'claude-haiku-5-5', label: 'Claude Haiku 5.5 (login)' },
] as const;
export const DEFAULT_CLAUDE_LOGIN_MODEL = 'claude-sonnet-5-5';

export const TTS_PROVIDER_IDS = ['openrouter', 'mock', 'elevenlabs'] as const; // skema config lama; UI hanya menawarkan ElevenLabs/Mock
export type TtsProviderId = (typeof TTS_PROVIDER_IDS)[number];

/**
 * Sumber suara narasi per episode (bukan setelan global):
 * - 'video': suara ikut video hasil generate (image-to-video).
 * - 'elevenlabs': narasi dibuat terpisah via ElevenLabs (butuh kunci + Voice ID).
 * Satu pilihan aktif per episode; disimpan di RunInput.voiceSource (Rencana
 * Video) dan EdlProject.voiceSource (Rakit Video).
 */
export const VOICE_SOURCE_IDS = ['video', 'elevenlabs'] as const;
export type VoiceSource = (typeof VOICE_SOURCE_IDS)[number];

/**
 * Slot model produksi di tab Pengaturan Model. Audio ElevenLabs dipisah per
 * jenis (dialog/SFX/musik) sejak Prioritas 3; gambar kunci & image-to-video
 * tetap konfigurasi saja (eksekutor ditunda user).
 */
export const PRODUCTION_MODEL_SLOT_IDS = [
  'keyframe',
  'image_to_video',
  'elevenlabs_dialogue',
  'elevenlabs_sfx',
  'elevenlabs_music',
] as const;
export type ProductionModelSlotId = (typeof PRODUCTION_MODEL_SLOT_IDS)[number];
export const ELEVENLABS_AUDIO_SLOT_IDS = [
  'elevenlabs_dialogue',
  'elevenlabs_sfx',
  'elevenlabs_music',
] as const;
export type ElevenLabsAudioSlotId = (typeof ELEVENLABS_AUDIO_SLOT_IDS)[number];
/** Slot tunggal lama (sebelum Prioritas 3). Hanya diterima sebagai input migrasi. */
export const LEGACY_ELEVENLABS_AUDIO_SLOT_ID = 'elevenlabs_audio' as const;
export const ELEVENLABS_AUDIO_SLOT_BY_KIND = {
  dialogue: 'elevenlabs_dialogue',
  sound_effect: 'elevenlabs_sfx',
  music: 'elevenlabs_music',
} as const satisfies Record<string, ElevenLabsAudioSlotId>;
export function isElevenLabsAudioSlotId(slotId: string): slotId is ElevenLabsAudioSlotId {
  return (ELEVENLABS_AUDIO_SLOT_IDS as readonly string[]).includes(slotId);
}
export const PRODUCTION_PROVIDER_IDS = ['mock', 'gemini', 'cloudflare', 'openrouter', 'nous', 'custom', 'elevenlabs'] as const; // claude-login teks saja, bukan slot produksi
export type ProductionProviderId = (typeof PRODUCTION_PROVIDER_IDS)[number];

/** Saran pilihan cepat ElevenLabs di UI saja — BUKAN allowlist server; model apa pun berformat valid dari tab diterima. */
export const ELEVENLABS_TTS_MODELS = [
  'eleven_v4',
  'eleven_v3',
  'eleven_multilingual_v2',
  'eleven_turbo_v2_5',
] as const;
export type ElevenLabsTtsModelId = (typeof ELEVENLABS_TTS_MODELS)[number];
/** Model TTS ElevenLabs bawaan (narasi): eleven_v4 — sama dengan default
 * model dialog ElevenLabs, supaya tidak ada dua klaim "default" yang
 * bertentangan. v4 (rilis 28 Sep 2026, pengganti v3) mendukung tag emosi dan
 * 90+ bahasa; v3/v2 tetap bisa dipilih/diketik. v4 hanya memakai slider
 * Stability + Similarity — kode tidak mengirim Style/Speed. */
export const DEFAULT_ELEVENLABS_MODEL: ElevenLabsTtsModelId = 'eleven_v4';
export const DEFAULT_ELEVENLABS_VOICE_ID = 'zvwdXkM826FoslKWg6qW';

export const CATALOG_PROVIDER_IDS = ['openrouter', 'nous'] as const;
export type CatalogProviderId = (typeof CATALOG_PROVIDER_IDS)[number];

export const CERTAINTY_LEVELS = [
  'official',
  'reported',
  'creator_observation',
  'house_rule',
] as const;

export const KNOWLEDGE_GROUPS = [
  'platformSignals',
  'policies',
  'qualityRules',
] as const;

export const MAX_REFERENCES = 5;
export const FRAME_COUNT_MIN = 8;
export const FRAME_COUNT_MAX = 12;
export const FRAME_MAX_SIDE = 768;
export const DENSE_THUMB_SIZE = { width: 64, height: 36 } as const;
export const DENSE_INTERVAL_SEC = 0.25;
export const DENSE_MAX_SEC = 120;
export const MAX_VIDEO_MB = 200;
export const MAX_IMAGES_MIN = 3;
export const MAX_IMAGES_MAX = 8;
export const MAX_PASTE_CHARS = 20000;
export const HISTORY_MAX = 30;
export const MAX_TOKENS_LIMIT = 16384;
export const TIMEOUT_LIMIT_MS = 300000;
/** Tes koneksi ringan: anggaran total, terpisah dari analisis video. */
export const GEMINI_CONNECTION_TEST_TIMEOUT_MS = 60000;
export const GEMINI_CONNECTION_TEST_ATTEMPT_TIMEOUT_MS = 30000;
/** Analisis video YouTube jauh lebih lama dari tes teks ringan. */
export const STYLE_YOUTUBE_ANALYSIS_TIMEOUT_MS = 240000;
export const STYLE_YOUTUBE_TIMEOUT_RETRY_MS = 120000;
export const MAX_FALLBACKS = 3;
export const EXPORT_SCHEMA_VERSION = 1;
export const MAX_REVISION_ROUNDS = 2;
export const MAX_RECENT_VIDEOS = 3;
export const MAX_AUDIT_VIDEOS = 10;
export const KNOWLEDGE_STALE_DAYS = 30;
export const MODEL_ID_REGEX = /^[A-Za-z0-9@._:/-]+$/;

export { AUTO_FREE_FALLBACK_MODELS, DEFAULT_GEMINI_MODEL } from './defaults';

export const PROVIDER_CAPABILITIES = {
  mock: { jsonSchema: true, jsonObject: true, search: false, video: false, image: false },
  gemini: { jsonSchema: true, jsonObject: true, search: true, video: true, image: true },
  'claude-login': { jsonSchema: false, jsonObject: true, search: false, video: false, image: false },
  cloudflare: { jsonSchema: false, jsonObject: false, search: false, video: false, image: true },
  openrouter: { jsonSchema: true, jsonObject: true, search: true, video: false, image: true },
  nous: { jsonSchema: true, jsonObject: true, search: false, video: false, image: true },
  custom: { jsonSchema: false, jsonObject: true, search: false, video: false, image: false },
} as const;

