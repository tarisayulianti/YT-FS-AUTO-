/**
 * Data CONTOH untuk tab yang masih kosong (Ide & Kalender, Rencana Video,
 * Rakit Video, Analitik).
 *
 * Aturan: semua contoh berlabel "[CONTOH]" di judulnya dan TIDAK PERNAH
 * ditulis ke store sebagai data nyata — kecuali tombol "Coba contoh ini"
 * yang memang ditekan user:
 * - Ide: contoh hanya pratinjau lokal (tidak masuk lastIdeas).
 * - Rencana Video: tombol hanya mengisi kolom topik dengan topik contoh.
 * - Rakit Video: tombol membuat proyek EDL berjudul "[CONTOH] ..." (bisa
 *   diganti/ditimpa proyek nyata).
 * - Analitik: tombol menyimpan 3 entri berjudul "[CONTOH] ..." yang bisa
 *   dihapus satu per satu lewat tombol hapus di daftar catatan.
 * Jangan ubah label "[CONTOH]" — itu yang membedakan contoh dari data nyata.
 */
import type { ResearchResult } from '../../shared/researchContext';
import type { VideoAnalyticsEntry } from '../../shared/analyticsLoop';
import type { ProfileLabel } from '../../shared/schemas';

export const SAMPLE_TOPIC = 'Dia Bilang Cuma Teman';

export const SAMPLE_IDEAS_CALENDAR_7_DAYS: Array<{
  day: string;
  topic: string;
}> = [
  { day: 'Senin', topic: '[CONTOH] Dia Bilang Cuma Teman — Episode 1' },
  { day: 'Selasa', topic: '[CONTOH] Chat Lama Dibalas Setelah 3 Bulan' },
  { day: 'Rabu', topic: '[CONTOH] Cemburu Tapi Bilang Nggak Apa-apa' },
  { day: 'Kamis', topic: '[CONTOH] Uang Pas-pasan, Tetap Traktir Dia' },
  { day: 'Jumat', topic: '[CONTOH] Mantan Nongol di Acara Keluarga' },
  { day: 'Sabtu', topic: '[CONTOH] Menunggu Kepastian, Dia Malah Menghilang' },
  { day: 'Minggu', topic: '[CONTOH] Dia Bilang Cuma Teman — Episode 2' },
];

/** Hasil riset contoh (5 ide, lolos ResearchResultSchema). */
export const SAMPLE_RESEARCH_RESULT: ResearchResult = {
  contentMode: 'drama_percintaan',
  nicheMap: {
    summary:
      '[CONTOH] Drama percintaan relate untuk penonton Shorts: konflik sehari-hari (chat, cemburu, uang pas-pasan) dengan satu aktor utama.',
    saturatedAngles: ['Drama selingkuh yang dilebih-lebihkan', 'Chat palsu tanpa konteks'],
    contentGaps: [
      {
        gap: 'Konflik kecil sehari-hari yang relate, bukan drama besar.',
        evidenceBasis: 'Contoh buatan — bukan dari riset nyata, jangan dijadikan bukti tren.',
      },
      {
        gap: 'Cliffhanger di akhir tiap episode agar penonton menunggu lanjutan.',
        evidenceBasis: 'Contoh buatan — bukan dari riset nyata, jangan dijadikan bukti tren.',
      },
    ],
    platformNote: '[CONTOH] Shorts vertikal 9:16, hook 3-5 detik pertama.',
  },
  contentPillars: [
    { name: 'Chat Terakhir', description: '[CONTOH] Seri drama chat yang dibalas terlambat.' },
    { name: 'Cemburu Sehari-hari', description: '[CONTOH] Cemburu kecil yang relate, bukan lebay.' },
    { name: 'Uang Pas-pasan', description: '[CONTOH] Konflik uang di hubungan anak muda.' },
  ],
  series: [
    {
      name: 'Chat Terakhir',
      format: 'Shorts drama 45 detik, 1 adegan',
      platform: 'youtube_shorts',
      pillarName: 'Chat Terakhir',
    },
    {
      name: 'Cemburu Sehari-hari',
      format: 'Shorts drama 45 detik, 1 adegan',
      platform: 'youtube_shorts',
      pillarName: 'Cemburu Sehari-hari',
    },
  ],
  ideas: [
    {
      title: '[CONTOH] Dia Bilang Cuma Teman',
      reason: '[CONTOH] Kalimat yang sering didengar, langsung relate.',
      score: 82,
      scoreBreakdown: {
        topicAppeal: 85,
        contentGap: 80,
        nicheFit: 85,
        productionEase: 80,
        policySafety: 90,
      },
      originalAngle: '[CONTOH] Bukan selingkuh — cuma salah paham satu chat.',
      evidence: 'Contoh buatan — bukan data tren nyata.',
      pillarName: 'Chat Terakhir',
      seriesName: 'Chat Terakhir',
      conflict: 'Raka melihat chat Dita dengan cowok lain, Dita bilang "cuma teman".',
      hook: '"Dia bilang cuma teman. Tapi kenapa chat-nya dihapus?"',
      cliffhanger: 'Dita mengetik balasan... lalu menghapusnya. Raka bertanya-tanya semalaman.',
      actorFeasibility: 'Bisa dimainkan 2 aktor di kamar, properti cuma HP.',
    },
    {
      title: '[CONTOH] Chat Lama Dibalas Setelah 3 Bulan',
      reason: '[CONTOH] Semua orang pernah menunggu balasan chat.',
      score: 78,
      originalAngle: '[CONTOH] Balasan datang saat sudah tidak diharapkan.',
      evidence: 'Contoh buatan — bukan data tren nyata.',
      pillarName: 'Chat Terakhir',
      seriesName: 'Chat Terakhir',
      conflict: 'Balasan chat lama muncul saat Raka sudah move on.',
      hook: '"3 bulan tidak dibalas. Tiba-tiba dia chat lagi."',
      cliffhanger: 'Raka menatap layar: dibalas atau dibiarkan saja?',
      actorFeasibility: 'Bisa dimainkan 1 aktor di kamar, properti cuma HP.',
    },
    {
      title: '[CONTOH] Cemburu Tapi Bilang Nggak Apa-apa',
      reason: '[CONTOH] Gengsi bilang cemburu itu relate.',
      score: 76,
      originalAngle: '[CONTOH] Cemburu yang ditutupi kalimat "nggak apa-apa".',
      evidence: 'Contoh buatan — bukan data tren nyata.',
      pillarName: 'Cemburu Sehari-hari',
      seriesName: 'Cemburu Sehari-hari',
      conflict: 'Dita cemburu Raka jalan dengan teman lama, tapi bilang tidak apa-apa.',
      hook: '"Aku nggak apa-apa kok." Padahal jelas cemburu.',
      cliffhanger: 'Raka pulang, Dita diam. Besok siapa yang minta maaf duluan?',
      actorFeasibility: 'Bisa dimainkan 2 aktor di ruang tamu.',
    },
    {
      title: '[CONTOH] Uang Pas-pasan, Tetap Traktir Dia',
      reason: '[CONTOH] Gengsi traktir walau dompet tipis itu relate.',
      score: 74,
      originalAngle: '[CONTOH] Traktir pakai uang terakhir sebelum gajian.',
      evidence: 'Contoh buatan — bukan data tren nyata.',
      pillarName: 'Uang Pas-pasan',
      conflict: 'Raka mentraktir Dita padahal gajian masih seminggu lagi.',
      hook: '"Dompetku tinggal 20 ribu. Tapi dia lapar."',
      cliffhanger: 'Struk di tangan Raka: sisa uangnya cuma cukup ongkos pulang.',
      actorFeasibility: 'Bisa dimainkan 2 aktor di warung kopi.',
    },
    {
      title: '[CONTOH] Menunggu Kepastian, Dia Malah Menghilang',
      reason: '[CONTOH] Menunggu kepastian tanpa jawaban itu relate.',
      score: 72,
      originalAngle: '[CONTOH] Kepastian yang ditunggu justru dijawab dengan menghilang.',
      evidence: 'Contoh buatan — bukan data tren nyata.',
      pillarName: 'Chat Terakhir',
      seriesName: 'Chat Terakhir',
      conflict: 'Raka menunggu jawaban Dita soal hubungan mereka.',
      hook: '"Aku cuma minta kepastian. Dia malah menghilang."',
      cliffhanger: 'Centang satu. Sudah tiga hari.',
      actorFeasibility: 'Bisa dimainkan 1 aktor di kamar, properti cuma HP.',
    },
  ],
  calendar: SAMPLE_IDEAS_CALENDAR_7_DAYS.map((slot) => ({
    day: slot.day,
    topic: slot.topic,
    platform: 'youtube_shorts' as const,
  })),
};

/** Naskah contoh: 1 adegan drama "Chat Terakhir". */
export const SAMPLE_SCRIPT_SCENE = {
  title: '[CONTOH] Adegan 1 — Chat yang Dihapus',
  location: 'Kamar Raka, malam hari',
  emotion: 'Curiga, menahan marah',
  durationSec: 12,
  narration: '[CONTOH] Raka menatap layar HP. Satu chat baru saja dihapus Dita.',
  dialogues: [
    {
      speaker: 'Raka',
      emotion: 'curiga',
      text: 'Dia bilang cuma teman. Tapi kenapa chat-nya dihapus?',
    },
    {
      speaker: 'Dita',
      emotion: 'gugup',
      text: 'Bukan apa-apa... cuma salah kirim.',
    },
  ],
};

/** 3 entri analitik contoh (dibangun saat tombol ditekan, pakai label profil aktif). */
export function buildSampleAnalyticsEntries(
  profileLabel: ProfileLabel | undefined
): VideoAnalyticsEntry[] {
  const now = new Date().toISOString();
  const base = {
    recordedAt: now,
    platform: 'youtube_shorts' as const,
    niche: 'Drama percintaan',
    profileLabel,
    durationSec: 45,
  };
  return [
    {
      ...base,
      id: 'contoh_analytics_1',
      title: '[CONTOH] Dia Bilang Cuma Teman — Episode 1',
      views: 15400,
      impressions: 248000,
      ctrPercent: 6.2,
      avgViewPercent: 68,
      retentionEarlyPercent: 74,
      notes: '[CONTOH] Hook pertanyaan angka menahan penonton di 10 detik awal.',
    },
    {
      ...base,
      id: 'contoh_analytics_2',
      title: '[CONTOH] Chat Lama Dibalas Setelah 3 Bulan',
      views: 3200,
      impressions: 103000,
      ctrPercent: 3.1,
      avgViewPercent: 41,
      retentionEarlyPercent: 52,
      notes: '[CONTOH] Hook lambat, penonton swipe di 3 detik pertama.',
    },
    {
      ...base,
      id: 'contoh_analytics_3',
      title: '[CONTOH] Cemburu Tapi Bilang Nggak Apa-apa',
      views: 9800,
      impressions: 176000,
      ctrPercent: 5.6,
      avgViewPercent: 59,
      retentionEarlyPercent: 66,
      notes: '[CONTOH] Judul relate, CTR bagus, APV menengah.',
    },
  ];
}

/** 1 klip contoh untuk proyek EDL Rakit Video. WAJIB lolos EdlClipSchema:
 * klip track video harus sourceType "asset" + assetSource/assetId
 * (lihat shared/edl.ts) — sourceType "text" di track video melempar
 * ZodError saat tombol "Coba contoh ini" ditekan. */
export const SAMPLE_EDL_CLIP = {
  track: 'video' as const,
  startSec: 0,
  durationSec: 12,
  sourceType: 'asset' as const,
  assetSource: '[CONTOH] Gambar kunci adegan 1 — belum dibuat, ganti dengan gambar kunci dari Rencana Video.',
  label: '[CONTOH] Adegan 1 — Chat yang Dihapus',
  text: 'Raka: "Dia bilang cuma teman. Tapi kenapa chat-nya dihapus?"',
};
