import { VOICE_SOURCE_IDS, type VoiceSource } from './constants';

export type { VoiceSource };
export { VOICE_SOURCE_IDS };

/** Label yang dipakai di timeline, metadata export, dan ringkasan. */
export const VOICE_SOURCE_LABELS: Record<VoiceSource, string> = {
  video: 'Suara: Video',
  elevenlabs: 'Suara: ElevenLabs',
};

export function voiceSourceLabel(source: VoiceSource): string {
  return VOICE_SOURCE_LABELS[source];
}

export interface VoiceSourceStatus {
  /**
   * Status kunci ElevenLabs dari /api/providers/status (boolean saja, nilai
   * kunci tidak pernah sampai ke browser). null = status belum diperiksa /
   * tidak bisa diambil — bukan berarti kunci tidak ada.
   */
  elevenLabsKeyConfigured: boolean | null;
  /** Voice ID ElevenLabs dari Pengaturan Model (ttsConfig.voice). */
  elevenLabsVoiceId?: string;
}

/**
 * Aturan default (item 2): pilihan eksplisit per episode selalu menang.
 * Tanpa pilihan eksplisit, ElevenLabs dipakai hanya bila kunci terdeteksi di
 * server DAN Voice ID terisi; bila tidak, otomatis jatuh ke suara video
 * generate. Status kunci yang belum diketahui (null) juga jatuh ke video
 * untuk tampilan — UI wajib menyebut statusnya belum diperiksa.
 */
export function resolveVoiceSource(
  explicit: VoiceSource | null | undefined,
  status: VoiceSourceStatus
): VoiceSource {
  if (explicit === 'video' || explicit === 'elevenlabs') return explicit;
  if (
    status.elevenLabsKeyConfigured === true &&
    (status.elevenLabsVoiceId ?? '').trim().length > 0
  ) {
    return 'elevenlabs';
  }
  return 'video';
}

/**
 * Apakah pilihan sumber suara episode ini sudah terkunci (tidak lagi
 * "otomatis sementara")? Terkunci bila user memilih eksplisit, atau status
 * kunci server sudah diketahui. Bila belum terkunci, Rakit Video tetap
 * memakai jalur TTS lama mengikuti provider di Pengaturan Model (perilaku
 * lama dipertahankan sampai status diperiksa / pilihan dikunci) — dan UI
 * wajib jujur soal itu, bukan diam-diam mengklaim sumber video.
 */
export function isVoiceSourceLocked(
  explicit: VoiceSource | null | undefined,
  status: VoiceSourceStatus
): boolean {
  if (explicit === 'video' || explicit === 'elevenlabs') return true;
  return status.elevenLabsKeyConfigured !== null;
}

/** Penjelasan jujur saat default otomatis jatuh ke suara video generate. */
export function voiceSourceFallbackNote(status: VoiceSourceStatus): string | null {
  if (status.elevenLabsKeyConfigured === true) return null;
  if (status.elevenLabsKeyConfigured === false) {
    return 'Otomatis ke suara video generate: kunci ElevenLabs belum terdeteksi di server.';
  }
  return 'Otomatis ke suara video generate: status kunci ElevenLabs belum diperiksa di halaman ini.';
}

export interface ElevenLabsVoiceValidation {
  elevenLabsKeyConfigured: boolean | null;
  voiceId: string;
  model: string;
}

/**
 * Validasi sebelum generate (item 4): bila episode memakai suara ElevenLabs,
 * kunci + Voice ID + model harus sudah ada SEBELUM jalan — tolak jujur,
 * jangan gagal di tengah. Urutan pesan: kunci dulu, lalu Voice ID, lalu
 * model. Status kunci null (tidak bisa diperiksa) juga ditolak: tanpa bukti
 * kunci ada, generate tidak boleh jalan dengan asumsi.
 */
export function validateElevenLabsVoiceChoice(
  input: ElevenLabsVoiceValidation
): { ok: true } | { ok: false; message: string } {
  if (input.elevenLabsKeyConfigured === false) {
    return {
      ok: false,
      message:
        'Kunci ElevenLabs belum terdeteksi di server (ELEVENLABS_API_KEY belum diatur). Atur kunci di Secrets server, atau pilih suara dari video generate.',
    };
  }
  if (input.elevenLabsKeyConfigured === null) {
    return {
      ok: false,
      message:
        'Status kunci ElevenLabs belum bisa diperiksa dari server. Periksa koneksi/status provider lalu coba lagi — generate tidak dijalankan tanpa bukti kunci ada.',
    };
  }
  if (!input.voiceId.trim()) {
    return {
      ok: false,
      message:
        'Voice ID ElevenLabs belum diisi di Pengaturan Model. Isi Voice ID terlebih dahulu sebelum memakai suara ElevenLabs.',
    };
  }
  if (!input.model.trim()) {
    return {
      ok: false,
      message:
        'Model TTS ElevenLabs belum diatur di Pengaturan Model. Isi model TTS ElevenLabs terlebih dahulu sebelum memakai suara ElevenLabs.',
    };
  }
  return { ok: true };
}
