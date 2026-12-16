/**
 * Pemetaan tunggal semua nilai enum internal berbahasa Inggris ke label tampilan Bahasa Indonesia (BP 12.4).
 * UI tidak boleh menampilkan nilai enum mentah seperti running, paused, reject, atau high secara langsung.
 */
export const LABELS: Record<string, string> = {
  // Platform
  youtube_long: 'YouTube Long-Form',
  youtube_shorts: 'YouTube Shorts',
  tiktok: 'TikTok',

  // AgentId & PipelineStepId
  orchestrator: 'Orkestrator',
  researcher: 'Periset',
  scriptwriter: 'Penulis Naskah',
  visual: 'Pengarah Visual',
  packaging: 'Packaging & SEO',
  compliance: 'Kepatuhan',
  analyst: 'Analis Performa',
  style_analyst: 'Analis Gaya Visual',

  // StepState
  idle: 'Menunggu',
  running: 'Sedang Berjalan',
  done: 'Selesai',
  failed: 'Gagal',
  skipped: 'Dilewati',

  // PipelineRunStatus
  paused: 'Dijeda (Ada Kendala)',
  completed: 'Selesai',
  blocked: 'Diblokir Kepatuhan',
  interrupted: 'Terputus',

  // Compliance Verdict
  pass: 'Tidak ada temuan (heuristik)',
  revise: 'Perlu Revisi',
  reject: 'Ditolak',

  // Severity & Confidence & RiskLevel
  high: 'Tinggi',
  medium: 'Sedang',
  low: 'Rendah',

  // Knowledge Group
  platformSignals: 'Sinyal Platform',
  policies: 'Kebijakan',
  qualityRules: 'Aturan Kualitas',

  // Knowledge Certainty
  official: 'Resmi',
  reported: 'Laporan Sekunder',
  creator_observation: 'Observasi Kreator',
  house_rule: 'Aturan Internal',

  // StyleReferenceType
  youtube_link: 'Link YouTube',
  upload_video: 'Unggah Video',
  upload_images: 'Unggah Gambar / Screenshot',
  description: 'Deskripsi Manual',

  // StyleReferenceStatus
  new: 'Belum Dianalisis',
  analyzed: 'Sudah Dianalisis',

  // AttributeSource
  local_metric: 'Metrik Lokal Browser',
  model: 'Analisis Model AI',
  manual: 'Edit Manual',

  // StyleEvidenceType
  direct_visual: 'Terlihat Langsung',
  guess: 'Tebakan / Belum Teramati',

  // ProviderId & TtsProviderId
  mock: 'Mock (Simulasi)',
  gemini: 'Google Gemini',
  'claude-login': 'Claude (login)',
  cloudflare: 'Cloudflare Workers AI',
  openrouter: 'OpenRouter',
  elevenlabs: 'ElevenLabs',
  nous: 'Nous Portal',
  custom: 'Provider Kustom',

  // Slot model produksi
  keyframe: 'Gambar Kunci (Keyframe)',
  image_to_video: 'Image-to-Video',
  elevenlabs_dialogue: 'Dialog ElevenLabs',
  elevenlabs_sfx: 'SFX ElevenLabs',
  elevenlabs_music: 'Musik ElevenLabs',
  // Slot tunggal lama, hanya muncul sebelum migrasi konfigurasi lama.
  elevenlabs_audio: 'Audio ElevenLabs (Dialog/SFX/Musik)',

  // JsonMode
  json_schema: 'Skema JSON Ketat',
  json_object: 'Objek JSON',
  prompt_only: 'Instruksi Prompt Saja',

  // SearchMode
  two_step: 'Dua Langkah (Riset -> JSON)',
  single: 'Satu Langkah (Uji)',

  // ApiErrorCode
  invalid_request: 'Permintaan Tidak Valid',
  capability_missing: 'Kemampuan Provider Tidak Tersedia',
  payload_too_large: 'Ukuran Data Terlalu Besar',
  rate_limited: 'Batas Kecepatan Permintaan Tercapai',
  daily_cap: 'Batas Panggilan Harian Tercapai',
  provider_error: 'Gangguan Provider AI',
  output_invalid: 'Format Output Tidak Sesuai Skema',
  output_truncated: 'Output Model Terpotong',
  timeout: 'Batas Waktu Habis',

  // EDL Track, Position, Attribution Source
  video: 'Video',
  image: 'Gambar',
  voice: 'Voice / Narasi',
  music: 'Musik',
  sfx: 'SFX',
  text: 'Teks Layar',
  top: 'Atas',
  center: 'Tengah',
  bottom: 'Bawah',
  run_history: 'Hasil Run Riwayat',
  model_settings: 'Pengaturan Model Aktif',

  // EDL Tahap 2: Motion, Color Grading, Font Weight, TTS
  none: 'Normal (Tanpa Efek)',
  zoom_in: 'Zoom Masuk (Ken Burns)',
  zoom_out: 'Zoom Keluar',
  pan_left: 'Geser Kamera ke Kiri',
  pan_right: 'Geser Kamera ke Kanan',
  warm: 'Hangat (Warm)',
  cool: 'Sejuk (Cool)',
  high_contrast: 'Kontras Tinggi',
  muted: 'Redup / Sinematik',
  bw: 'Hitam Putih (B&W)',
  normal: 'Normal',
  bold: 'Tebal (Bold)',
  tts: 'Suara Narasi (TTS)',

  // EDL Tahap 3: Format Video, QC Category & Verdict
  '9:16': '9:16 Vertikal (Shorts / TikTok)',
  '16:9': '16:9 Lanskap (YouTube)',
  '1:1': '1:1 Persegi (Feed)',
  resolution: 'Resolusi',
  duration: 'Durasi',
  subtitle: 'Subtitle',
  PASS: 'PASS — Siap Ekspor',
  'PASS WITH WARNINGS': 'PASS WITH WARNINGS — Perlu Perhatian',
  REJECT: 'REJECT — Tidak Lolos QC',
};

export function label(enumValue: string | undefined | null): string {
  if (!enumValue) return 'Tidak Diketahui';
  return LABELS[enumValue] ?? enumValue;
}
