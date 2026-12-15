import { z } from 'zod';
import {
  MAX_AUDIT_VIDEOS,
  MAX_IMAGES_MAX,
  MAX_IMAGES_MIN,
  MAX_PASTE_CHARS,
  MAX_RECENT_VIDEOS,
} from './constants';
import {
  ChannelProfileSchema,
  PlatformSchema,
  RevisionFeedbackSchema,
  RunInputSchema,
  StyleProfileSchema,
  StyleReferenceTypeSchema,
} from './schemas';
import {
  AI_DISCLOSURE_PLANNED_TEXT,
  complianceOut,
  packagingOut,
  scriptwriterOut,
  visualOut,
} from './agentSchemas';
import { DraftTitleThumbnailBriefSchema } from './titleThumbnail';
import {
  buildHouseThresholdsBrief,
  HouseThresholdsBriefSchema,
} from './nicheValidationConfig';
import { ResearchBriefSchema, ResearchResultSchema } from './researchContext';
import { ContentModeSchema } from './contentMode';
import {
  ActorProfileSchema,
  ActorReferencePhotoPayloadSchema,
  MAX_ACTOR_PHOTOS_TOTAL_BYTES,
  MAX_ACTOR_REFERENCE_PHOTOS_PER_ACTOR,
  MAX_ACTOR_REFERENCE_PHOTOS_PER_RUN,
  MAX_SELECTED_ACTORS,
  ScriptwriterActorBriefSchema,
} from './production';

export const RecentVideoSchema = z.object({
  title: z.string().min(1),
  hook: z.string(),
  openingPattern: z.string(),
});
export type RecentVideo = z.infer<typeof RecentVideoSchema>;

export const orchestratorIn = z.object({
  runInput: RunInputSchema,
  profile: ChannelProfileSchema,
  stepStatuses: z.record(z.string(), z.string()),
  researchOutput: ResearchResultSchema.optional(),
  scriptOutput: scriptwriterOut.optional(),
  visualOutput: visualOut.optional(),
  packagingOutput: packagingOut.optional(),
  complianceOutput: complianceOut.optional(),
  complianceSkipped: z.boolean(),
  /** Langkah yang dilewati user/otomatis (visual/packaging/compliance) apa adanya. */
  skippedSteps: z.array(z.string().trim().min(1).max(50)).max(6).optional(),
  recentVideos: z.array(RecentVideoSchema).max(MAX_RECENT_VIDEOS).optional(),
  styleProfile: StyleProfileSchema.optional(),
});
export type OrchestratorInput = z.infer<typeof orchestratorIn>;

export const ALLOWED_YOUTUBE_HOSTS = new Set([
  'youtube.com',
  'www.youtube.com',
  'm.youtube.com',
  'youtu.be',
]);

export function isValidYoutubeUrl(rawUrl: string): boolean {
  try {
    const parsed = new URL(rawUrl.trim());
    return (
      parsed.protocol === 'https:' &&
      ALLOWED_YOUTUBE_HOSTS.has(parsed.hostname.toLowerCase())
    );
  } catch {
    return false;
  }
}

export const MediaImagePayloadSchema = z.object({
  mimeType: z.enum(['image/jpeg', 'image/png', 'image/webp']),
  data: z.string().min(1).max(1_500_000),
});

export const researcherIn = z.object({
  /** Mode konten eksplisit pilihan user; menang atas aktor/kata kunci topik. */
  contentMode: ContentModeSchema.optional(),
  targetPlatform: PlatformSchema,
  topic: z.string().max(MAX_PASTE_CHARS).optional(),
  profile: ChannelProfileSchema,
  existingIdeas: z.array(z.string().max(300)).max(50).optional(),
  analyticsSummary: z.string().max(3000).optional(),
  /**
   * Ringkasan aktor terpilih (tanpa foto/voiceId) bila ada: konteks
   * nama aktor untuk kelayakan aktor tiap ide. Tanpa aktor,
   * field ini tidak dikirim dan alur faceless lama tetap jalan.
   */
  actors: z.array(ScriptwriterActorBriefSchema).min(1).max(MAX_SELECTED_ACTORS).optional(),
});
export type ResearcherInput = z.infer<typeof researcherIn>;

/**
 * Memori episode untuk drama berseri: ringkasan episode sebelumnya yang
 * benar-benar ada di riwayat (aktor terpilih yang sama). Opsional; tanpa
 * riwayat yang cocok field ini tidak dikirim dan Penulis tidak boleh
 * mengarang masa lalu episode.
 */
export const EpisodeMemorySchema = z.object({
  previousTopic: z.string().trim().min(1).max(500),
  /** Dialog cliffhanger episode sebelumnya, hanya bila beat-nya memang cliffhanger. */
  previousCliffhanger: z.string().trim().min(1).max(1000).optional(),
  /** Narasi/dialog section terakhir episode sebelumnya apa adanya. */
  previousEnding: z.string().trim().min(1).max(1000),
  sharedActorIds: z.array(z.string().trim().min(1).max(100)).min(1).max(MAX_SELECTED_ACTORS),
});
export type EpisodeMemory = z.infer<typeof EpisodeMemorySchema>;

/** Bentuk riwayat minimal untuk membangun memori episode (struktural). */
export interface EpisodeMemoryHistoryEntry {
  id: string;
  input: { topic: string; actors?: readonly { id: string }[] };
  run: {
    steps: {
      scriptwriter: { result?: { output?: unknown } };
    };
  };
}

/**
 * Ambil episode sebelumnya dari riwayat (terbaru dulu, sama seperti
 * buildRecentVideos): entri pertama dengan aktor yang tumpang tindih aktor
 * run ini dan output Penulis yang valid. Run yang sedang jalan dikecualikan.
 * Tidak ada yang cocok -> undefined (jangan karang data).
 */
export function buildEpisodeMemory(
  history: readonly EpisodeMemoryHistoryEntry[],
  actorIds: readonly string[],
  currentRunId?: string
): EpisodeMemory | undefined {
  if (actorIds.length === 0) return undefined;
  const wanted = new Set(actorIds);
  for (const entry of history) {
    if (currentRunId && entry.id === currentRunId) continue;
    const sharedActorIds = (entry.input.actors ?? [])
      .map((actor) => actor.id)
      .filter((id) => wanted.has(id));
    if (sharedActorIds.length === 0) continue;
    const parsed = scriptwriterOut.safeParse(entry.run.steps.scriptwriter.result?.output);
    if (!parsed.success || parsed.data.script.length === 0) continue;
    const last = parsed.data.script[parsed.data.script.length - 1];
    const previousEnding = last.narration.trim().slice(0, 1000);
    if (!previousEnding) continue;
    const cliffhangerText =
      last.beat === 'cliffhanger'
        ? (last.dialogue?.map((line) => line.text).join(' ') || last.narration)
            .trim()
            .slice(0, 1000)
        : undefined;
    return {
      previousTopic: entry.input.topic.trim().slice(0, 500),
      ...(cliffhangerText ? { previousCliffhanger: cliffhangerText } : {}),
      previousEnding,
      sharedActorIds: [...new Set(sharedActorIds)],
    };
  }
  return undefined;
}

export const scriptwriterIn = z.object({
  /** Mode konten eksplisit pilihan user; menang atas aktor/kata kunci topik. */
  contentMode: ContentModeSchema.optional(),
  topic: z.string().min(1).max(MAX_PASTE_CHARS),
  targetPlatform: PlatformSchema,
  /** Hasil riset Periset UTUH (peta niche, pilar, seri, semua ide + sudut/bukti). */
  researchResult: ResearchResultSchema.optional(),
  /**
   * Brief riset eksplisit: ide terpilih/relevan + pilar/seri, atau catatan
   * jujur bila riset dilewati/tidak ada (Penulis tidak boleh mengarang bukti).
   */
  researchBrief: ResearchBriefSchema.optional(),
  styleHints: z
    .object({
      rhythmPattern: z.string().max(2000).optional(),
      avgShotSec: z.number().nullable().optional(),
      cutsPerMin: z.number().nullable().optional(),
      hookVisual: z.string().max(2000).optional(),
    })
    .optional(),
  draftTitleThumbnail: DraftTitleThumbnailBriefSchema.optional(),
  analyticsSummary: z.string().max(3000).optional(),
  revisionFeedback: RevisionFeedbackSchema.optional(),
  /**
   * Ringkasan aktor terpilih (nama karakter + penampilan/kostum ringkas)
   * bila ada. Tanpa foto/base64/assetId/voiceId; field ekstra dibuang skema.
   * Tanpa aktor, field ini tidak dikirim dan alur lama tetap jalan.
   */
  actors: z.array(ScriptwriterActorBriefSchema).min(1).max(MAX_SELECTED_ACTORS).optional(),
  /** Memori episode sebelumnya (drama berseri), bila ada di riwayat. */
  episodeMemory: EpisodeMemorySchema.optional(),
});
export type ScriptwriterInput = z.infer<typeof scriptwriterIn>;

export const visualIn = z
  .object({
    /** Mode konten eksplisit pilihan user; menang atas aktor/kata kunci topik. */
    contentMode: ContentModeSchema.optional(),
    script: scriptwriterOut,
    actors: z.array(ActorProfileSchema).max(MAX_SELECTED_ACTORS).optional(),
    /**
     * Foto referensi aktor (base64) yang dibaca dari IndexedDB browser saat
     * pipeline berjalan. Wajib menyertai actors: tiap aktor terpilih minimal
     * foto utama, maks 2 foto/aktor, total maks 2 MB. Hanya untuk request ini.
     */
    actorReferencePhotos: z
      .array(ActorReferencePhotoPayloadSchema)
      .max(MAX_ACTOR_REFERENCE_PHOTOS_PER_RUN)
      .optional(),
    targetPlatform: PlatformSchema,
    styleSummary: z.record(z.string(), z.unknown()).optional(),
    revisionFeedback: RevisionFeedbackSchema.optional(),
  })
  .superRefine((input, ctx) => {
    const actors = input.actors ?? [];
    const photos = input.actorReferencePhotos ?? [];
    if (actors.length === 0) {
      if (photos.length > 0) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          message: 'actorReferencePhotos hanya boleh dikirim bersama actors.',
          path: ['actorReferencePhotos'],
        });
      }
      return;
    }
    const actorIds = new Set(actors.map((a) => a.id));
    if (actorIds.size !== actors.length) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: 'Aktor terpilih tidak boleh duplikat.',
        path: ['actors'],
      });
    }
    const seen = new Set<string>();
    const perActor = new Map<string, number>();
    let totalBytes = 0;
    photos.forEach((photo, idx) => {
      totalBytes += photo.sizeBytes;
      perActor.set(photo.actorId, (perActor.get(photo.actorId) ?? 0) + 1);
      const key = `${photo.actorId}|${photo.assetId}`;
      if (seen.has(key)) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          message: 'Foto referensi aktor yang sama dikirim lebih dari sekali.',
          path: ['actorReferencePhotos', idx],
        });
      }
      seen.add(key);
      const actor = actors.find((a) => a.id === photo.actorId);
      if (!actor) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          message: `Foto referensi untuk aktor ${photo.actorId} yang tidak terpilih.`,
          path: ['actorReferencePhotos', idx, 'actorId'],
        });
        return;
      }
      const ref = actor.referencePhotos.find((p) => p.assetId === photo.assetId);
      if (!ref || ref.role !== photo.role) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          message: `Foto ${photo.assetId} bukan foto referensi terdaftar aktor ${photo.actorId}.`,
          path: ['actorReferencePhotos', idx, 'assetId'],
        });
      }
    });
    if (totalBytes > MAX_ACTOR_PHOTOS_TOTAL_BYTES) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: `Total foto referensi aktor melebihi batas ${MAX_ACTOR_PHOTOS_TOTAL_BYTES} byte per run.`,
        path: ['actorReferencePhotos'],
      });
    }
    for (const actor of actors) {
      const count = perActor.get(actor.id) ?? 0;
      if (count === 0 || !photos.some((p) => p.actorId === actor.id && p.role === 'primary')) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          message: `Foto referensi utama aktor ${actor.characterName} wajib diteruskan dari IndexedDB.`,
          path: ['actorReferencePhotos'],
        });
      }
      if (count > MAX_ACTOR_REFERENCE_PHOTOS_PER_ACTOR) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          message: `Foto referensi aktor ${actor.characterName} maks ${MAX_ACTOR_REFERENCE_PHOTOS_PER_ACTOR} per run.`,
          path: ['actorReferencePhotos'],
        });
      }
    }
  });
export type VisualInput = z.infer<typeof visualIn>;

export const packagingIn = z.object({
  /** Mode konten eksplisit pilihan user; menang atas aktor/kata kunci topik. */
  contentMode: ContentModeSchema.optional(),
  topic: z.string().min(1).max(MAX_PASTE_CHARS),
  scriptSummary: z.string().max(MAX_PASTE_CHARS),
  hooks: z.array(z.string().max(1000)).min(1).max(20),
  targetPlatform: PlatformSchema,
  thumbnailStylePattern: z.string().max(2000).optional(),
  /**
   * Draft judul+thumbnail terpilih user (bila ada) sebagai konteks awal:
   * Packaging menyempurnakannya jadi final, bukan mengabaikannya.
   * Tanpa draft field ini tidak dikirim; tanpa panggilan tambahan.
   */
  draftTitleThumbnail: DraftTitleThumbnailBriefSchema.optional(),
  /** Ringkasan analitik profil aktif (sama dengan yang diterima Periset/Penulis). */
  analyticsSummary: z.string().max(3000).optional(),
  revisionFeedback: RevisionFeedbackSchema.optional(),
  /**
   * Ringkasan aktor terpilih (tanpa foto/voiceId) bila beraktor:
   * wajah aktor wajib masuk konsep thumbnail. Tanpa aktor tidak dikirim.
   */
  actors: z.array(ScriptwriterActorBriefSchema).min(1).max(MAX_SELECTED_ACTORS).optional(),
  /** Nama seri dari riset (bila ada) untuk label episode/seri drama. */
  seriesLabel: z.string().trim().min(1).max(200).optional(),
});
export type PackagingInput = z.infer<typeof packagingIn>;

export const complianceIn = z.object({
  topic: z.string().min(1).max(MAX_PASTE_CHARS),
  targetPlatform: PlatformSchema,
  script: scriptwriterOut,
  visual: visualOut,
  packaging: packagingOut,
  /**
   * Fakta konsen aktor terpilih (tanpa foto/voiceId) untuk cek wajib
   * Kepatuhan. consentConfirmed boolean (bukan literal true) agar konsen
   * yang belum terkonfirmasi terdeteksi gerbang, bukan hilang di skema.
   */
  actors: z
    .array(
      z.object({
        actorId: z.string().trim().min(1).max(100),
        characterName: z.string().trim().min(1).max(100),
        consentConfirmed: z.boolean(),
      })
    )
    .max(MAX_SELECTED_ACTORS)
    .optional(),
  /** Teks label AI/disclosure terencana yang wajib diperiksa Kepatuhan. */
  aiDisclosure: z
    .object({
      plannedText: z.string().trim().min(1).max(500),
    })
    .optional(),
  activeStyleReferenceIds: z.array(z.string().max(200)).max(20).optional(),
  styleSummary: z.record(z.string(), z.unknown()).optional(),
  researchSummary: z.string().max(6000).optional(),
  recentVideos: z.array(RecentVideoSchema).max(MAX_RECENT_VIDEOS).optional(),
});
export type ComplianceInput = z.infer<typeof complianceIn>;

export const AuditVideoItemSchema = z.object({
  title: z.string().min(1).max(500),
  summary: z.string().max(MAX_PASTE_CHARS),
  platform: PlatformSchema,
  date: z.string().max(32),
});
export type AuditVideoItem = z.infer<typeof AuditVideoItemSchema>;

export const auditIn = z.object({
  videos: z.array(AuditVideoItemSchema).min(1).max(MAX_AUDIT_VIDEOS),
  activeStyleReferenceIds: z.array(z.string().max(200)).max(20).optional(),
});
export type AuditInput = z.infer<typeof auditIn>;

export const analystIn = z.object({
  targetPlatform: PlatformSchema,
  metricsText: z.string().min(1).max(MAX_PASTE_CHARS),
  period: z.string().max(200).optional(),
  /**
   * Ambang rumah + hierarki metrik Shorts dari konfigurasi aplikasi.
   * Server selalu menimpa field ini dari config existing sebelum
   * prompt dibangun, jadi klien tidak bisa memalsukan ambang.
   */
  houseThresholds: HouseThresholdsBriefSchema.optional(),
});
export type AnalystInput = z.infer<typeof analystIn>;

export const LocalMetricsInputSchema = z.object({
  estimatedCutsPerMin: z.number().nullable(),
  avgShotSec: z.number().nullable(),
  dominantColors: z.array(z.string().max(64)).max(20),
  sampledDurationSec: z.number().min(0),
  denseFrameCount: z.number().int().min(0),
});

export const styleAnalystIn = z.object({
  referenceId: z.string().min(1).max(120),
  referenceType: StyleReferenceTypeSchema,
  youtubeUrl: z
    .string()
    .max(500)
    .refine(isValidYoutubeUrl, {
      message:
        'URL YouTube harus berawalan https:// dengan host youtube.com, www.youtube.com, m.youtube.com, atau youtu.be.',
    })
    .optional(),
  descriptionText: z.string().max(MAX_PASTE_CHARS).optional(),
  note: z.string().max(1000).optional(),
  localMetrics: LocalMetricsInputSchema.optional(),
  framesBase64: z.array(MediaImagePayloadSchema).max(12).optional(),
  imagesBase64: z
    .array(MediaImagePayloadSchema)
    .min(MAX_IMAGES_MIN)
    .max(MAX_IMAGES_MAX)
    .optional(),
  frameCountProvided: z.number().int().min(0).max(50).optional(),
  imageCountProvided: z.number().int().min(0).max(50).optional(),
});
export type StyleAnalystInput = z.infer<typeof styleAnalystIn>;

export const INPUT_SCHEMAS = {
  orchestrator: orchestratorIn,
  researcher: researcherIn,
  scriptwriter: scriptwriterIn,
  visual: visualIn,
  packaging: packagingIn,
  compliance: complianceIn,
  audit: auditIn,
  analyst: analystIn,
  styleAnalyst: styleAnalystIn,
} as const;

export const SAMPLE_PROFILE_FOR_TEST = {
  contentMode: 'faceless' as const,
  niche: 'Sains dan fakta unik',
  sensitiveNiche: false,
  audience: {
    ageRange: '18-24',
    interests: ['Pendidikan', 'Teknologi'],
    level: 'Pemula',
  },
  language: 'Indonesia',
  tone: 'Santai-informatif',
  platform: 'youtube_shorts' as const,
  postingFrequency: '2-3x/minggu',
  targetDuration: '30-60 detik',
  voiceType: 'Narasi AI (TTS)',
  visualStyle: {
    mode: 'template' as const,
    template: 'Footage stok + teks',
  },
};

const SAMPLE_SCRIPT_FOR_TEST = {
  hooks: [
    '[INPUT CONTOH TES] Mengapa jam atom bisa lebih presisi dari rotasi Bumi?',
    '[INPUT CONTOH TES] Jam dinding terlihat tepat, padahal ayunannya berubah perlahan.',
    '[INPUT CONTOH TES] Dalam 45 detik, kita bedah cara jam atom menjaga waktu.',
  ],
  hookTypes: ['question', 'contrast', 'promise'] as Array<'question' | 'contrast' | 'promise'>,
  script: [
    {
      section: 'Hook',
      durationSec: 4,
      narration: '[INPUT CONTOH TES] Mengapa jam atom bisa lebih presisi dari rotasi Bumi?',
      onScreenText: 'Presisi Jam Atom',
    },
    {
      section: 'Jam Mekanik',
      durationSec: 7,
      narration:
        '[INPUT CONTOH TES] Jam mekanik mengandalkan ayunan fisik yang dipengaruhi gesekan dan suhu.',
      onScreenText: 'Ayunan Fisik',
    },
    {
      section: 'Atom Sesium',
      durationSec: 7,
      narration:
        '[INPUT CONTOH TES] Jam atom menghitung getaran alami atom sesium yang sangat stabil.',
      onScreenText: 'Getaran Sesium',
    },
    {
      section: 'Standar Detik',
      durationSec: 7,
      narration:
        '[INPUT CONTOH TES] Getaran stabil itu dipakai sebagai acuan untuk mendefinisikan detik.',
      onScreenText: 'Acuan Detik',
    },
    {
      section: 'Rotasi Bumi',
      durationSec: 7,
      narration:
        '[INPUT CONTOH TES] Rotasi Bumi berubah sedikit demi sedikit, jadi kurang stabil sebagai acuan.',
      onScreenText: 'Rotasi Berubah',
    },
    {
      section: 'Manfaat',
      durationSec: 7,
      narration:
        '[INPUT CONTOH TES] Acuan waktu presisi membantu navigasi dan jaringan komunikasi modern.',
      onScreenText: 'Navigasi Presisi',
    },
    {
      section: 'Penutup',
      durationSec: 5,
      narration: '[INPUT CONTOH TES] Ikuti pembahasan sains harian berikutnya.',
      onScreenText: 'Simpan & Ikuti',
    },
  ],
  cta: 'Tulis topik fisika lain yang ingin dibahas di kolom komentar.',
  estimatedDurationSec: 44,
  factualClaims: [
    {
      claim:
        '[INPUT CONTOH TES] Jam atom menghitung getaran alami atom sesium yang sangat stabil.',
      basis: 'needs_verification' as const,
      evidenceRef: '[INPUT CONTOH TES] Perlu verifikasi: contoh tes tanpa riset nyata.',
      sectionIndex: 2,
    },
  ],
};

const SAMPLE_VISUAL_FOR_TEST = {
  shotList: [
    {
      no: 1,
      visual: '[INPUT CONTOH TES] B-roll jam mekanik close-up beralih ke ilustrasi kisi atom.',
      assetSource: 'Footage stok Pexels berlisensi jam mekanik / animasi grafik dibuat sendiri',
      durationSec: 4,
    },
    {
      no: 2,
      visual: '[INPUT CONTOH TES] Ayunan jam mekanik dengan indikator gesekan dan suhu.',
      assetSource: 'Motion graphic ayunan jam dibuat sendiri, aset orisinal',
      durationSec: 7,
    },
    {
      no: 3,
      visual: '[INPUT CONTOH TES] Diagram getaran atom sesium.',
      assetSource: 'Diagram getaran sesium dibuat sendiri, aset orisinal',
      durationSec: 7,
    },
    {
      no: 4,
      visual: '[INPUT CONTOH TES] Diagram acuan detik dari getaran sesium.',
      assetSource: 'Diagram acuan detik orisinal milik channel',
      durationSec: 7,
    },
    {
      no: 5,
      visual: '[INPUT CONTOH TES] Ilustrasi rotasi Bumi yang berubah perlahan.',
      assetSource: 'Animasi rotasi Bumi dibuat sendiri, aset orisinal',
      durationSec: 7,
    },
    {
      no: 6,
      visual: '[INPUT CONTOH TES] Peta navigasi dan jaringan komunikasi modern.',
      assetSource: 'Peta vektor navigasi orisinal milik channel',
      durationSec: 7,
    },
    {
      no: 7,
      visual: '[INPUT CONTOH TES] Kartu ringkasan satu kalimat dengan ajakan diskusi.',
      assetSource: 'Template layar penutup channel milik sendiri',
      durationSec: 5,
    },
  ],
  voiceDirection: '[INPUT CONTOH TES] Tempo sedang, artikulasi jelas, intonasi penasaran yang tenang.',
  editingGuide: ['Gunakan cut bersih setiap pergantian ide', 'Jaga ukuran teks layar mudah dibaca'],
  variationNotes: ['Ubah sudut analogi pembuka pada video berikutnya agar tidak repetitif'],
};

const SAMPLE_PACKAGING_FOR_TEST = {
  titles: [
    '[INPUT CONTOH TES] Cara Kerja Jam Atom Dibanding Jam Biasa',
    '[INPUT CONTOH TES] Kenapa 1 Detik Diukur dari Atom Sesium',
    '[INPUT CONTOH TES] Rahasia Waktu Super Presisi di GPS dan Internet',
    '[INPUT CONTOH TES] Perbedaan Rotasi Bumi vs Jam Atom Modern',
    '[INPUT CONTOH TES] Jam Terakurat Bukan Pakai Roda Gigi',
  ],
  thumbnailConcepts: [
    {
      mainText: '9 MILIAR GETARAN',
      visualElements: 'Ilustrasi atom bercahaya sederhana bersebelahan dengan jarum jam',
      colors: 'Biru tua, putih bersih, aksen kuning lembut',
    },
    {
      mainText: 'BUKAN RODA GIGI',
      visualElements: 'Perbandingan jam mekanik dan atom sesium',
      colors: 'Hitam, putih, kuning',
    },
  ],
  captions: ['[INPUT CONTOH TES] Penjelasan singkat standar waktu modern.', '[INPUT CONTOH TES] Kenapa atom sesium dipakai mengukur detik.'],
  keywords: ['jam atom', 'fakta sains', 'pengukuran waktu', 'atom sesium', 'detik'],
  hashtags: ['#FaktaSains', '#EdukasiSingkat', '#FisikaSehariHari'],
  playlistSuggestion: 'Seri Sains di Balik Benda Sehari-hari',
};

export const SAMPLE_INPUTS = {
  orchestrator: {
    runInput: {
      topic: '[INPUT CONTOH TES] Cara kerja jam atom',
      targetPlatform: 'youtube_shorts' as const,
      includeResearch: false,
    },
    profile: SAMPLE_PROFILE_FOR_TEST,
    stepStatuses: {
      researcher: 'skipped',
      scriptwriter: 'done',
      visual: 'done',
      packaging: 'done',
      compliance: 'done',
      orchestrator: 'running',
    },
    scriptOutput: SAMPLE_SCRIPT_FOR_TEST,
    visualOutput: SAMPLE_VISUAL_FOR_TEST,
    packagingOutput: SAMPLE_PACKAGING_FOR_TEST,
    complianceOutput: {
      verdict: 'pass' as const,
      issues: [],
      checks: {
        actorConsent: {
          status: 'not_applicable' as const,
          evidence:
            '[INPUT CONTOH TES] Tanpa aktor pada contoh ini, cek konsen aktor tidak berlaku.',
        },
        aiDisclosure: {
          status: 'pass' as const,
          evidence:
            '[INPUT CONTOH TES] Label AI/disclosure terencana tercantum pada teks disclosure contoh.',
        },
        musicLicense: {
          status: 'not_applicable' as const,
          evidence:
            '[INPUT CONTOH TES] Tanpa musik pada contoh ini, cek lisensi musik tidak berlaku.',
        },
      },
      notes:
        '[INPUT CONTOH TES] Naskah hook jam atom dan klaim getaran sesium diperiksa, visual shot jam mekanik sampai kartu penutup diperiksa, packaging judul jam atom dan thumbnail 9 MILIAR GETARAN diperiksa; bukti label AI tercantum dan tanpa aktor serta tanpa musik pada contoh ini.',
    },
    complianceSkipped: false,
    recentVideos: [],
  } satisfies OrchestratorInput,

  researcher: {
    targetPlatform: 'youtube_shorts' as const,
    topic: '[INPUT CONTOH TES] Sains benda sehari-hari yang jarang disadari',
    profile: SAMPLE_PROFILE_FOR_TEST,
    existingIdeas: ['[INPUT CONTOH TES] Kenapa es mengapung di air'],
  } satisfies ResearcherInput,

  scriptwriter: {
    topic: '[INPUT CONTOH TES] Cara kerja jam atom dalam 45 detik',
    targetPlatform: 'youtube_shorts' as const,
    styleHints: {
      rhythmPattern: 'Cepat dan terstruktur per poin',
      avgShotSec: 3.0,
      cutsPerMin: 20,
      hookVisual: 'Teks besar kontras tinggi + B-roll relevan',
    },
  } satisfies ScriptwriterInput,

  visual: {
    script: SAMPLE_SCRIPT_FOR_TEST,
    targetPlatform: 'youtube_shorts' as const,
  } satisfies VisualInput,

  packaging: {
    topic: '[INPUT CONTOH TES] Cara kerja jam atom',
    scriptSummary:
      '[INPUT CONTOH TES] Penjelasan singkat perbedaan jam mekanik dan jam atom sesium.',
    hooks: SAMPLE_SCRIPT_FOR_TEST.hooks,
    targetPlatform: 'youtube_shorts' as const,
    thumbnailStylePattern: 'Teks 3-4 kata berlatar gelap bersih',
  } satisfies PackagingInput,

  compliance: {
    topic: '[INPUT CONTOH TES] Cara kerja jam atom',
    targetPlatform: 'youtube_shorts' as const,
    script: SAMPLE_SCRIPT_FOR_TEST,
    visual: SAMPLE_VISUAL_FOR_TEST,
    packaging: SAMPLE_PACKAGING_FOR_TEST,
    aiDisclosure: { plannedText: AI_DISCLOSURE_PLANNED_TEXT },
    recentVideos: [],
  } satisfies ComplianceInput,

  audit: {
    videos: [
      {
        title: '[INPUT CONTOH TES] Cara Kerja Jam Atom',
        summary: 'Video edukasi singkat tentang getaran atom sesium.',
        platform: 'youtube_shorts' as const,
        date: '2026-11-20',
      },
      {
        title: '[INPUT CONTOH TES] Kenapa Langit Berwarna Biru',
        summary: 'Penjelasan hamburan cahaya Rayleigh untuk pemula.',
        platform: 'youtube_shorts' as const,
        date: '2026-11-21',
      },
    ],
  } satisfies AuditInput,

  analyst: {
    targetPlatform: 'youtube_shorts' as const,
    metricsText:
      '[INPUT CONTOH TES - BUKAN DATA AKUN NYATA]\nJudul,Tayangan,Persentase_Selesai,Swipe_Away\nContoh Video A,1200,62%,38%\nContoh Video B,950,54%,46%',
    period: '7 hari terakhir (data uji)',
    houseThresholds: buildHouseThresholdsBrief(),
  } satisfies AnalystInput,

  styleAnalyst: {
    referenceId: 'sample-ref-test',
    referenceType: 'description' as const,
    descriptionText:
      '[INPUT CONTOH TES] Video edukasi vertikal tempo sedang, potongan tiap 3 detik, teks layar putih tebal di tengah bawah dengan latar gelap lembut, tanpa wajah kreator.',
    note: 'Input uji otomatis untuk verifikasi agent style_analyst.',
  } satisfies StyleAnalystInput,
};
