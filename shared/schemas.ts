import { z } from 'zod';
import {
  AGENT_IDS,
  CERTAINTY_LEVELS,
  EXPORT_SCHEMA_VERSION,
  HISTORY_MAX,
  JSON_MODES,
  KNOWLEDGE_GROUPS,
  LEGACY_ELEVENLABS_AUDIO_SLOT_ID,
  MAX_AUDIT_VIDEOS,
  MAX_FALLBACKS,
  MAX_PASTE_CHARS,
  MAX_TOKENS_LIMIT,
  MODEL_ID_REGEX,
  PIPELINE_STEP_IDS,
  PLATFORMS,
  PRODUCTION_MODEL_SLOT_IDS,
  PRODUCTION_PROVIDER_IDS,
  PROVIDER_IDS,
  REVISABLE_AGENT_IDS,
  SEARCH_MODES,
  TIMEOUT_LIMIT_MS,
  TTS_PROVIDER_IDS,
  VOICE_SOURCE_IDS,
} from './constants';
import {
  DraftTitleThumbnailBriefSchema,
  FinalTitleThumbnailSchema,
} from './titleThumbnail';
import {
  ContentModeSchema,
  migrateContentMode,
  type ContentMode,
} from './contentMode';

export { ContentModeSchema, type ContentMode };
import { ResearchContextSchema } from './researchContext';
import {
  CUSTOM_BASE_URL_MAX_LENGTH,
  normalizeCustomBaseUrl,
} from './customProvider';
import { NicheValidationThresholdsSchema } from './nicheValidationConfig';

export { NicheValidationThresholdsSchema };
export type { NicheValidationThresholds } from './nicheValidationConfig';
import { ProfileLabelSchema, type ProfileLabel } from './profileLabel';

export { ProfileLabelSchema, type ProfileLabel };
import { VideoAnalyticsEntrySchema } from './analyticsLoop';
import {
  ActorProfileSchema,
  ActorReferencePhotoPayloadSchema,
  MAX_EXPORT_ACTORS,
  MAX_EXPORT_ACTOR_PHOTOS,
  MAX_EXPORT_ACTOR_PHOTOS_TOTAL_BYTES,
  MAX_SELECTED_ACTORS,
} from './production';

export const PlatformSchema = z.enum(PLATFORMS);
export type Platform = z.infer<typeof PlatformSchema>;

export const AgentIdSchema = z.enum(AGENT_IDS);
export type AgentId = z.infer<typeof AgentIdSchema>;

export const PipelineStepIdSchema = z.enum(PIPELINE_STEP_IDS);
export type PipelineStepId = z.infer<typeof PipelineStepIdSchema>;

export const RevisableAgentIdSchema = z.enum(REVISABLE_AGENT_IDS);
export type RevisableAgentId = z.infer<typeof RevisableAgentIdSchema>;

export const JsonModeSchema = z.enum(JSON_MODES);
export type JsonMode = z.infer<typeof JsonModeSchema>;

export const SearchModeSchema = z.enum(SEARCH_MODES);
export type SearchMode = z.infer<typeof SearchModeSchema>;

export const ProviderIdSchema = z.enum(PROVIDER_IDS);
export type ProviderId = z.infer<typeof ProviderIdSchema>;

export const TtsProviderIdSchema = z.enum(TTS_PROVIDER_IDS);
export type TtsProviderId = z.infer<typeof TtsProviderIdSchema>;

/**
 * Sumber suara narasi per episode (lihat shared/voiceSource.ts): 'video' =
 * suara ikut video hasil generate, 'elevenlabs' = narasi via ElevenLabs.
 */
export const VoiceSourceSchema = z.enum(VOICE_SOURCE_IDS);
export type VoiceSource = z.infer<typeof VoiceSourceSchema>;

export const CertaintyLevelSchema = z.enum(CERTAINTY_LEVELS);
export type CertaintyLevel = z.infer<typeof CertaintyLevelSchema>;

export const KnowledgeGroupSchema = z.enum(KNOWLEDGE_GROUPS);
export type KnowledgeGroup = z.infer<typeof KnowledgeGroupSchema>;

export const ChannelProfileSchema = z.preprocess(
  (val) => {
    if (val && typeof val === 'object') {
      const obj = { ...(val as Record<string, unknown>) };
      if (!obj.platform && Array.isArray(obj.platforms) && obj.platforms.length > 0) {
        obj.platform = obj.platforms[0];
      }
      if (!obj.platform) {
        obj.platform = 'youtube_shorts';
      }
      // Migrasi profil lama: mode eksplisit dipertahankan; tanpa mode,
      // niche drama percintaan -> drama_percintaan, selain itu faceless.
      // Aktor/topik tidak ikut menebak (beraktor_umum hanya pilihan user).
      obj.contentMode = migrateContentMode(obj);
      return obj;
    }
    return val;
  },
  z.object({
    /** Mode konten eksplisit pilihan user; profil lama dimigrasi di preprocess. */
    contentMode: ContentModeSchema,
    niche: z.string().min(1).max(500),
    customNiche: z.string().max(500).optional(),
    sensitiveNiche: z.boolean(),
    audience: z.object({
      ageRange: z.string().min(1).max(500),
      customAgeRange: z.string().max(500).optional(),
      interests: z.array(z.string().min(1).max(500)).min(1).max(20),
      customInterests: z.string().max(500).optional(),
      level: z.string().min(1).max(500),
      customLevel: z.string().max(500).optional(),
    }),
    language: z.string().min(1).max(500),
    customLanguage: z.string().max(500).optional(),
    tone: z.string().min(1).max(500),
    customTone: z.string().max(500).optional(),
    platform: PlatformSchema,
    customPlatformNote: z.string().max(500).optional(),
    postingFrequency: z.string().min(1).max(500),
    customPostingFrequency: z.string().max(500).optional(),
    targetDuration: z.string().min(1).max(500),
    customTargetDuration: z.string().max(500).optional(),
    voiceType: z.string().min(1).max(500),
    customVoiceType: z.string().max(500).optional(),
    visualStyle: z.object({
      mode: z.enum(['template', 'reference']),
      template: z.string().max(500).optional(),
      customTemplate: z.string().max(500).optional(),
      defaultStyleProfileId: z.string().max(200).optional(),
    }),
  })
);
export type ChannelProfile = z.infer<typeof ChannelProfileSchema>;

/** Draft kosong sebelum profil pertama dibuat (bukan profil tersimpan). */
export const EmptyChannelProfileSchema = z.object({
  contentMode: ContentModeSchema,
  niche: z.literal(''),
  sensitiveNiche: z.boolean(),
  audience: z.object({
    ageRange: z.literal(''),
    interests: z.array(z.string()).max(0),
    level: z.literal(''),
  }),
  language: z.literal(''),
  tone: z.literal(''),
  platform: PlatformSchema,
  postingFrequency: z.literal(''),
  targetDuration: z.literal(''),
  voiceType: z.literal(''),
  visualStyle: z.object({
    mode: z.enum(['template', 'reference']),
    template: z.literal('').optional(),
  }),
});
export const StoredChannelProfileSchema = z.union([
  ChannelProfileSchema,
  EmptyChannelProfileSchema,
]);

/** Batas jumlah profil channel/workspace tersimpan. */
export const MAX_CHANNEL_PROFILES = 20;
/** Batas preset profil buatan user. */
export const MAX_USER_PROFILE_PRESETS = 30;

/**
 * Satu profil channel/workspace per niche (Prioritas 2). `profile` aktif
 * di state tetap cerminan workspace aktif agar jalur lama tidak berubah;
 * workspace lain tersimpan utuh dan tidak tertimpa saat ganti profil.
 */
export const ChannelWorkspaceSchema = z.object({
  id: z.string().trim().min(1).max(100),
  name: z.string().trim().min(1).max(200),
  profile: ChannelProfileSchema,
  configured: z.boolean().default(false),
});
export type ChannelWorkspace = z.infer<typeof ChannelWorkspaceSchema>;

/** Preset profil buatan user (nama sendiri); preset bawaan tetap di kode. */
export const UserProfilePresetSchema = z.object({
  id: z.string().trim().min(1).max(100),
  name: z.string().trim().min(1).max(200),
  description: z.string().max(500).optional(),
  profile: ChannelProfileSchema,
});
export type UserProfilePreset = z.infer<typeof UserProfilePresetSchema>;

/**
 * Payload profil channel yang disimpan di server (GET/PUT /api/profiles)
 * agar profil tidak hilang tiap alamat tunnel/origin berganti.
 * Validasi sama ketatnya dengan profil tersimpan lokal: daftar workspace
 * + profil aktif + preset user. ID duplikat dan profil aktif yang tidak
 * ada di daftar ditolak; daftar kosong wajib profil aktif kosong.
 */
export const ServerProfilesPayloadSchema = z
  .object({
    channelProfiles: z.array(ChannelWorkspaceSchema).max(MAX_CHANNEL_PROFILES),
    activeChannelProfileId: z.string().trim().max(100),
    userProfilePresets: z
      .array(UserProfilePresetSchema)
      .max(MAX_USER_PROFILE_PRESETS)
      .default([]),
  })
  .superRefine((data, ctx) => {
    const ids = new Set<string>();
    for (const workspace of data.channelProfiles) {
      if (ids.has(workspace.id)) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          message: `ID profil channel ${workspace.id} duplikat.`,
          path: ['channelProfiles'],
        });
      }
      ids.add(workspace.id);
    }
    const presetIds = new Set<string>();
    for (const preset of data.userProfilePresets) {
      if (presetIds.has(preset.id)) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          message: `ID preset profil ${preset.id} duplikat.`,
          path: ['userProfilePresets'],
        });
      }
      presetIds.add(preset.id);
    }
    if (data.channelProfiles.length === 0) {
      if (data.activeChannelProfileId !== '') {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          message: 'Profil aktif harus kosong bila belum ada profil channel.',
          path: ['activeChannelProfileId'],
        });
      }
    } else if (!ids.has(data.activeChannelProfileId)) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: 'Profil aktif tidak ada di daftar profil channel.',
        path: ['activeChannelProfileId'],
      });
    }
  });
export type ServerProfilesPayload = z.infer<typeof ServerProfilesPayloadSchema>;

export const RunInputSchema = z.object({
  topic: z.string().min(1).max(MAX_PASTE_CHARS),
  targetPlatform: PlatformSchema,
  includeResearch: z.boolean(),
  styleProfileId: z.string().max(200).optional(),
  draftTitleThumbnail: DraftTitleThumbnailBriefSchema.optional(),
  /**
   * Hasil riset utuh yang dibawa masuk run (mis. dari halaman Ide) agar
   * Penulis menerima sudut orisinal/bukti/pilar/seri, bukan cuma judul ide.
   */
  researchContext: ResearchContextSchema.optional(),
  /**
   * Snapshot mode konten eksplisit untuk run ini (dari pilihan user di
   * Studio Video / profil). Opsional agar run/riwayat lama tetap terbaca;
   * tanpa field ini mode diambil dari profil, bukan ditebak aktor/topik.
   */
  contentMode: ContentModeSchema.optional(),
  /**
   * Id paket konten aktif (langkah 1 Persiapan) untuk run ini. Pipeline
   * memakai targetDuration paket sebagai durasi target run (menang atas
   * durasi profil). Opsional agar run/riwayat lama tetap terbaca.
   */
  contentPackageId: z.string().min(1).max(100).optional(),
  /**
   * Sumber suara narasi episode ini (per episode, bukan global). Opsional
   * agar run/riwayat lama tetap terbaca; tanpa field ini sumber diputuskan
   * dari status kunci ElevenLabs (lihat shared/voiceSource.ts).
   */
  voiceSource: VoiceSourceSchema.optional(),
  /** Snapshot profil/niche pemilik run; run lama tanpa label. */
  profileLabel: ProfileLabelSchema.optional(),
  actors: z.array(ActorProfileSchema).max(MAX_SELECTED_ACTORS).optional(),
});
export type RunInput = z.infer<typeof RunInputSchema>;

export const KnowledgeBlockSchema = z.object({
  id: z
    .string()
    .min(1)
    .max(64)
    .regex(
      /^[A-Za-z0-9_-]{1,64}$/,
      'ID blok pengetahuan hanya boleh berisi huruf, angka, garis bawah, dan tanda hubung.'
    ),
  group: KnowledgeGroupSchema,
  title: z.string().min(1).max(200),
  content: z.string().min(1).max(4000),
  verifiedAt: z
    .string()
    .regex(/^\d{4}-\d{2}-\d{2}$/, 'Tanggal verifikasi wajib berformat YYYY-MM-DD.'),
  note: z.string().max(1000).optional(),
  certainty: CertaintyLevelSchema,
});
export type KnowledgeBlock = z.infer<typeof KnowledgeBlockSchema>;

export const AgentModelConfigSchema = z.object({
  agentId: AgentIdSchema,
  providerId: ProviderIdSchema,
  model: z
    .string()
    .min(1)
    .max(120)
    .regex(MODEL_ID_REGEX, 'ID model hanya boleh berisi huruf, angka, titik, garis bawah, titik dua, garis miring, dan tanda hubung.'),
  fallbackModels: z
    .array(
      z
        .string()
        .min(1)
        .max(120)
        .regex(MODEL_ID_REGEX, 'ID model cadangan mengandung karakter tidak valid.')
    )
    .max(MAX_FALLBACKS),
  /**
   * Model gratis tujuan fallback otomatis saat upstream HTTP 402, diatur user di tab
   * Pengaturan Model. Kosong/tidak ada = fallback otomatis 402 nonaktif (server tidak
   * diam-diam mengganti model). Preset mengisinya sebagai saran yang terlihat & bisa dihapus.
   */
  autoFreeFallbackModel: z
    .string()
    .max(120)
    .refine((v) => v === '' || MODEL_ID_REGEX.test(v), {
      message: 'ID model fallback gratis mengandung karakter tidak valid.',
    })
    .optional(),
  /**
   * Base URL Provider Kustom per agent (Pengaturan Model). Kosong/tidak ada
   * = belum diatur (data lama tetap valid). Nilai ternormalisasi saat parse;
   * server tetap fail-closed: hanya URL yang persis ada di allowlist
   * operator (CUSTOM_BASE_URL_ALLOWLIST) yang dipakai, kunci tidak pernah
   * dikirim ke URL di luar allowlist.
   */
  customBaseUrl: z
    .string()
    .max(CUSTOM_BASE_URL_MAX_LENGTH)
    .refine((v) => v.trim() === '' || normalizeCustomBaseUrl(v) !== null, {
      message:
        'Base URL Provider Kustom tidak valid/aman: wajib https (http hanya loopback), tanpa kredensial/query/fragment, dan bukan alamat privat/intranet.',
    })
    .transform((v) => normalizeCustomBaseUrl(v) ?? '')
    .optional(),
  temperature: z.number().min(0).max(2).nullable(),
  maxTokens: z.number().int().min(128).max(MAX_TOKENS_LIMIT),
  timeoutMs: z.number().int().min(1000).max(TIMEOUT_LIMIT_MS),
  jsonMode: JsonModeSchema,
  useSearch: z.boolean(),
  searchMode: SearchModeSchema,
});
export type AgentModelConfig = z.infer<typeof AgentModelConfigSchema>;

export const StyleReferenceTypeSchema = z.enum([
  'youtube_link',
  'upload_video',
  'upload_images',
  'description',
]);
export type StyleReferenceType = z.infer<typeof StyleReferenceTypeSchema>;

export const StyleReferenceStatusSchema = z.enum(['new', 'analyzed', 'failed']);
export type StyleReferenceStatus = z.infer<typeof StyleReferenceStatusSchema>;

export const StyleReferenceSchema = z.object({
  id: z.string().min(1).max(120),
  /** Profil pemilik referensi gaya; referensi lama tanpa label. */
  profileLabel: ProfileLabelSchema.optional(),
  type: StyleReferenceTypeSchema,
  source: z.string().min(1).max(2000),
  note: z.string().max(1000).optional(),
  status: StyleReferenceStatusSchema,
});
export type StyleReference = z.infer<typeof StyleReferenceSchema>;

export const ConfidenceLevelSchema = z.enum(['low', 'medium', 'high']);
export type ConfidenceLevel = z.infer<typeof ConfidenceLevelSchema>;

export const AttributeSourceSchema = z.enum(['local_metric', 'model', 'manual']);
export type AttributeSource = z.infer<typeof AttributeSourceSchema>;

/**
 * Penanda bukti tiap atribut gaya: didukung langsung referensi yang
 * benar-benar diberikan (gambar/frame/deskripsi manual), metrik lokal
 * browser, atau tebakan. Opsional di skema profil tersimpan agar profil
 * lama tetap terbaca; output Analis Gaya Visual mewajibkannya.
 */
export const StyleEvidenceTypeSchema = z.enum([
  'direct_visual',
  'local_metric',
  'guess',
]);
export type StyleEvidenceType = z.infer<typeof StyleEvidenceTypeSchema>;

export function createStyleAttributeSchema<T extends z.ZodTypeAny>(valueSchema: T) {
  return z.object({
    value: valueSchema,
    confidence: ConfidenceLevelSchema,
    source: AttributeSourceSchema,
    evidenceType: StyleEvidenceTypeSchema.optional(),
  });
}

export type StyleAttribute<T> = {
  value: T;
  confidence: ConfidenceLevel;
  source: AttributeSource;
  evidenceType?: StyleEvidenceType;
};

export const RhythmValueSchema = z.object({
  pattern: z.string().max(2000),
  avgShotSec: z.number().nullable().optional(),
  cutsPerMin: z.number().nullable().optional(),
});

export const ColorValueSchema = z.object({
  mood: z.string().max(2000),
  dominantColors: z.array(z.string().max(64)).max(20),
});

export const StyleAttributesSchema = z.object({
  rhythm: createStyleAttributeSchema(RhythmValueSchema),
  hookVisual: createStyleAttributeSchema(z.string().max(2000)),
  color: createStyleAttributeSchema(ColorValueSchema),
  onScreenText: createStyleAttributeSchema(z.string().max(2000)),
  subtitle: createStyleAttributeSchema(z.string().max(2000)),
  assets: createStyleAttributeSchema(z.string().max(2000)),
  composition: createStyleAttributeSchema(z.string().max(2000)),
  transitions: createStyleAttributeSchema(z.string().max(2000)),
  audio: createStyleAttributeSchema(z.string().max(2000)),
  thumbnail: createStyleAttributeSchema(z.string().max(2000)),
  /**
   * Atribut produksi terstruktur untuk Sutradara (kamera, cahaya,
   * kostum, template prompt gambar kunci/image-to-video). Opsional di
   * skema profil agar profil gaya lama yang tersimpan tetap terbaca;
   * output Analis Gaya Visual mewajibkannya (lihat agentSchemas).
   */
  camera: createStyleAttributeSchema(z.string().max(2000)).optional(),
  lighting: createStyleAttributeSchema(z.string().max(2000)).optional(),
  costume: createStyleAttributeSchema(z.string().max(2000)).optional(),
  keyframePromptTemplate: createStyleAttributeSchema(z.string().max(2000)).optional(),
  imageToVideoPromptTemplate: createStyleAttributeSchema(z.string().max(2000)).optional(),
});
export type StyleAttributes = z.infer<typeof StyleAttributesSchema>;

export const StyleProfileSchema = z.object({
  id: z.string().min(1).max(200),
  /** Profil pemilik profil gaya; profil gaya lama tanpa label. */
  profileLabel: ProfileLabelSchema.optional(),
  name: z.string().min(1).max(200),
  referenceIds: z.array(z.string().max(200)).max(20),
  /**
   * Peta bobot kontribusi profil/referensi sumber:
   * - Untuk profil tunggal hasil analisis: key = `referenceId` sumber, value = `1`.
   * - Untuk profil hasil `mergeProfiles`: key = `profile.id` setiap sumber, value = bobot ternormalisasi `0..1` (dibulatkan 3 desimal).
   */
  weights: z.record(z.string().max(200), z.number().min(0)),
  /** Ringkasan gaya satu baris dari Analis Gaya; profil lama tanpa ini. */
  oneLineSummary: z.string().trim().min(1).max(500).optional(),
  attributes: StyleAttributesSchema,
  edited: z.boolean(),
  selectedSources: z.record(z.string().max(100), z.string().max(500)).optional(),
  ignoredAttributes: z.array(z.string().max(64)).max(20).optional(),
});
export type StyleProfile = z.infer<typeof StyleProfileSchema>;

export const SourceRefSchema = z.object({
  title: z.string().max(500),
  url: z.string().max(2000),
});
export type SourceRef = z.infer<typeof SourceRefSchema>;

export const AgentResultSchema = z.object({
  agentId: AgentIdSchema,
  /** Profil pemilik hasil (riset/audit/analitik); hasil lama tanpa label. */
  profileLabel: ProfileLabelSchema.optional(),
  output: z.unknown(),
  sources: z.array(SourceRefSchema).max(100).optional(),
  searchUsed: z.boolean().optional(),
  groundedSourceCount: z.number().int().min(0).optional(),
  repairedWithoutGrounding: z.boolean().optional(),
  fallbackUsed: z.boolean().optional(),
  requestedModel: z.string().max(120).optional(),
  model: z.string().max(120),
  providerId: ProviderIdSchema.optional(),
  isMock: z.boolean().optional(),
  latencyMs: z.number(),
  tokens: z.number().optional(),
  staleKnowledgeCountAtRun: z.number().int().min(0).optional(),
  compatDegraded: z.array(z.string()).max(10).optional(),
  /**
   * Status jujur foto referensi aktor pada run visual: apakah foto benar-benar
   * diteruskan sebagai media ke model, atau provider teks tidak mendukung
   * gambar sehingga model tidak melihat wajah (foto tetap siap dipakai
   * eksekutor gambar kunci lewat assetId di IndexedDB).
   */
  actorReferencePhotos: z
    .object({
      count: z.number().int().min(0).max(8),
      forwardedToModel: z.boolean(),
      note: z.string().max(500),
    })
    .optional(),
});
export type AgentResult = z.infer<typeof AgentResultSchema>;

/**
 * Satu entri riwayat Audit Konten: hasil audit + daftar video yang diaudit
 * (judul + tanggal) + tanggal audit. Disimpan agar hasil audit pertama
 * tidak tertimpa tanpa jejak saat audit dijalankan ulang (audit D item 6).
 * Bentuk `videos` sengaja mengikuti AuditVideoItemSchema di agentInputs
 * (tidak diimpor ke sini untuk menghindari import sirkular schemas <->
 * agentInputs).
 */
export const AuditHistoryEntrySchema = z.object({
  id: z.string().max(100),
  createdAt: z.string().min(1).max(64),
  profileLabel: ProfileLabelSchema.optional(),
  videos: z
    .array(
      z.object({
        title: z.string().min(1).max(500),
        summary: z.string().max(MAX_PASTE_CHARS),
        platform: PlatformSchema,
        date: z.string().max(32),
      })
    )
    .min(1)
    .max(MAX_AUDIT_VIDEOS),
  result: AgentResultSchema,
});
export type AuditHistoryEntry = z.infer<typeof AuditHistoryEntrySchema>;

export const IssueSeveritySchema = z.enum(['high', 'medium', 'low']);
export type IssueSeverity = z.infer<typeof IssueSeveritySchema>;

export const ComplianceIssueSchema = z.object({
  severity: IssueSeveritySchema,
  relatedAgent: RevisableAgentIdSchema,
  problem: z.string().max(4000),
  /** Kutipan/penunjuk bagian bermasalah; opsional hanya untuk riwayat lama. */
  evidence: z.string().max(4000).optional(),
  fix: z.string().max(4000),
});
export type ComplianceIssue = z.infer<typeof ComplianceIssueSchema>;

export const SimilarityRiskSchema = z.object({
  referenceId: z.string().max(200),
  level: z.enum(['low', 'medium', 'high']),
  reason: z.string().max(2000),
});
export type SimilarityRisk = z.infer<typeof SimilarityRiskSchema>;

export const VerdictTypeSchema = z.enum(['pass', 'revise', 'reject']);
export type VerdictType = z.infer<typeof VerdictTypeSchema>;

/**
 * Satu cek wajib Kepatuhan (konsen aktor / label AI / lisensi musik).
 * `evidence` wajib menyebut bukti spesifik yang diperiksa, bukan "aman".
 * Di skema simpan field ini opsional (riwayat lama), tetapi gerbang
 * kontekstual Kepatuhan mewajibkannya untuk verdict pass.
 */
export const ComplianceCheckSchema = z.object({
  status: z.enum(['pass', 'fail', 'not_applicable']),
  evidence: z.string().trim().min(1).max(1000),
});
export type ComplianceCheck = z.infer<typeof ComplianceCheckSchema>;

export const ComplianceChecksSchema = z.object({
  actorConsent: ComplianceCheckSchema,
  aiDisclosure: ComplianceCheckSchema,
  musicLicense: ComplianceCheckSchema,
});
export type ComplianceChecks = z.infer<typeof ComplianceChecksSchema>;

/** Bukti Kepatuhan benar-benar memeriksa tiga bagian paket. */
export const ComplianceReviewedPartsSchema = z.object({
  script: z.string().trim().min(1).max(2000),
  visual: z.string().trim().min(1).max(2000),
  packaging: z.string().trim().min(1).max(2000),
});
export type ComplianceReviewedParts = z.infer<typeof ComplianceReviewedPartsSchema>;

/** Cek terstruktur niche sensitif: edukasi/analisis bersumber, bukan saran personal. */
export const ComplianceSensitiveNicheCheckSchema = z.object({
  status: z.enum(['pass', 'fail', 'not_applicable']),
  framing: z.enum(['education', 'analysis', 'personal_advice', 'not_applicable']),
  evidence: z.string().trim().min(1).max(2000),
});
export type ComplianceSensitiveNicheCheck = z.infer<
  typeof ComplianceSensitiveNicheCheckSchema
>;

/** Penilaian Kepatuhan atas satu klaim dari buku klaim Penulis. */
export const ComplianceClaimReviewSchema = z.object({
  claim: z.string().trim().min(1).max(1000),
  basis: z.enum(['research', 'needs_verification', 'fiction']),
  status: z.enum(['supported', 'needs_verification', 'fiction']),
  evidence: z.string().trim().min(1).max(2000),
});
export type ComplianceClaimReview = z.infer<typeof ComplianceClaimReviewSchema>;

/** Perbandingan pola pembuka dengan video terakhir yang benar-benar ada. */
export const ComplianceOpeningSimilaritySchema = z.object({
  status: z.enum(['similar', 'not_similar', 'not_applicable']),
  comparedTitles: z.array(z.string().trim().min(1).max(500)).max(3),
  evidence: z.string().trim().min(1).max(2000),
});
export type ComplianceOpeningSimilarity = z.infer<
  typeof ComplianceOpeningSimilaritySchema
>;

export const ComplianceVerdictSchema = z.object({
  verdict: VerdictTypeSchema,
  issues: z.array(ComplianceIssueSchema).max(30),
  checks: ComplianceChecksSchema.optional(),
  reviewedParts: ComplianceReviewedPartsSchema.optional(),
  sensitiveNicheCheck: ComplianceSensitiveNicheCheckSchema.optional(),
  claimReviews: z.array(ComplianceClaimReviewSchema).max(20).optional(),
  openingSimilarity: ComplianceOpeningSimilaritySchema.optional(),
  similarityRisks: z.array(SimilarityRiskSchema).max(20).optional(),
  notes: z.string().max(4000),
});
export type ComplianceVerdict = z.infer<typeof ComplianceVerdictSchema>;

export function normalizeComplianceVerdict(verdict: ComplianceVerdict): ComplianceVerdict {
  return {
    verdict: verdict.verdict,
    issues: verdict.issues.slice(0, 30).map((issue) => ({
      severity: issue.severity,
      relatedAgent: issue.relatedAgent,
      problem: issue.problem.slice(0, 4000),
      ...(issue.evidence ? { evidence: issue.evidence.slice(0, 4000) } : {}),
      fix: issue.fix.slice(0, 4000),
    })),
    ...(verdict.checks
      ? {
          checks: {
            actorConsent: {
              status: verdict.checks.actorConsent.status,
              evidence: verdict.checks.actorConsent.evidence.slice(0, 1000),
            },
            aiDisclosure: {
              status: verdict.checks.aiDisclosure.status,
              evidence: verdict.checks.aiDisclosure.evidence.slice(0, 1000),
            },
            musicLicense: {
              status: verdict.checks.musicLicense.status,
              evidence: verdict.checks.musicLicense.evidence.slice(0, 1000),
            },
          },
        }
      : {}),
    ...(verdict.reviewedParts
      ? {
          reviewedParts: {
            script: verdict.reviewedParts.script.slice(0, 2000),
            visual: verdict.reviewedParts.visual.slice(0, 2000),
            packaging: verdict.reviewedParts.packaging.slice(0, 2000),
          },
        }
      : {}),
    ...(verdict.sensitiveNicheCheck
      ? {
          sensitiveNicheCheck: {
            ...verdict.sensitiveNicheCheck,
            evidence: verdict.sensitiveNicheCheck.evidence.slice(0, 2000),
          },
        }
      : {}),
    ...(verdict.claimReviews
      ? {
          claimReviews: verdict.claimReviews.slice(0, 20).map((review) => ({
            claim: review.claim.slice(0, 1000),
            basis: review.basis,
            status: review.status,
            evidence: review.evidence.slice(0, 2000),
          })),
        }
      : {}),
    ...(verdict.openingSimilarity
      ? {
          openingSimilarity: {
            status: verdict.openingSimilarity.status,
            comparedTitles: verdict.openingSimilarity.comparedTitles
              .slice(0, 3)
              .map((title) => title.slice(0, 500)),
            evidence: verdict.openingSimilarity.evidence.slice(0, 2000),
          },
        }
      : {}),
    similarityRisks: verdict.similarityRisks?.slice(0, 20).map((risk) => ({
      referenceId: risk.referenceId.slice(0, 200),
      level: risk.level,
      reason: risk.reason.slice(0, 2000),
    })),
    notes: verdict.notes.slice(0, 4000),
  };
}

export const StepStatusSchema = z.enum(['idle', 'running', 'done', 'failed', 'skipped']);
export type StepStatus = z.infer<typeof StepStatusSchema>;

export const StepStateSchema = z.object({
  status: StepStatusSchema,
  result: AgentResultSchema.optional(),
  error: z.string().max(2000).optional(),
});
export type StepState = z.infer<typeof StepStateSchema>;

export const PipelineRunStatusSchema = z.enum([
  'running',
  'paused',
  'completed',
  'blocked',
  'interrupted',
]);
export type PipelineRunStatus = z.infer<typeof PipelineRunStatusSchema>;

export const PipelineStepsRecordSchema = z.object({
  researcher: StepStateSchema,
  scriptwriter: StepStateSchema,
  visual: StepStateSchema,
  packaging: StepStateSchema,
  compliance: StepStateSchema,
  orchestrator: StepStateSchema,
});
export type PipelineStepsRecord = z.infer<typeof PipelineStepsRecordSchema>;

export const PendingRevisionSchema = z.object({
  round: z.union([z.literal(1), z.literal(2)]),
  remainingAgents: z.array(RevisableAgentIdSchema).max(5),
  issues: z.array(ComplianceIssueSchema).max(30),
  previousOutputs: z.record(z.string().max(32), z.unknown()),
});
export type PendingRevision = z.infer<typeof PendingRevisionSchema>;

export const PipelineRunSchema = z.object({
  id: z.string().min(1).max(200),
  input: RunInputSchema,
  steps: PipelineStepsRecordSchema,
  round: z.union([z.literal(0), z.literal(1), z.literal(2)]),
  complianceRounds: z.array(ComplianceVerdictSchema).max(10),
  pendingRevision: PendingRevisionSchema.optional(),
  status: PipelineRunStatusSchema,
});
export type PipelineRun = z.infer<typeof PipelineRunSchema>;

export const HistoryEntrySchema = z.object({
  id: z.string().min(1).max(200),
  createdAt: z.string().min(1).max(64),
  input: RunInputSchema,
  run: PipelineRunSchema,
  selection: z.object({
    titleIndex: z.number().int().min(0),
    hookIndex: z.number().int().min(0),
  }),
  profileSnapshot: ChannelProfileSchema,
  /** Profil/niche pemilik run; riwayat lama tanpa label. */
  profileLabel: ProfileLabelSchema.optional(),
  styleProfileSnapshot: StyleProfileSchema.optional(),
  /**
   * Bukti judul+thumbnail final ditetapkan user. Riwayat lama tanpa
   * field ini tetap terbaca, tetapi langkah final tidak diklaim Pass.
   */
  finalTitleThumbnail: FinalTitleThumbnailSchema.optional(),
});
export type HistoryEntry = z.infer<typeof HistoryEntrySchema>;

export const RevisionFeedbackSchema = z.object({
  round: z.union([z.literal(1), z.literal(2)]),
  issues: z.array(ComplianceIssueSchema).max(20),
  previousOutput: z.unknown().refine(
    (val) => {
      if (val === undefined) return true;
      try {
        const serialized = JSON.stringify(val);
        return typeof serialized === 'string' && serialized.length <= 60_000;
      } catch {
        return false;
      }
    },
    { message: 'previousOutput melebihi batas maksimal 60.000 karakter JSON.' }
  ),
});
export type RevisionFeedback = z.infer<typeof RevisionFeedbackSchema>;

export const TtsConfigSchema = z.object({
  providerId: TtsProviderIdSchema.default('openrouter'),
  model: z
    .string()
    .max(120)
    .refine((v) => v === '' || MODEL_ID_REGEX.test(v), {
      message:
        'ID model TTS hanya boleh berisi huruf, angka, titik, garis bawah, titik dua, garis miring, dan tanda hubung.',
    }),
  voice: z.string().trim().max(64).default('alloy'),
  format: z.enum(['mp3', 'wav']).default('mp3'),
});
export type TtsConfig = z.infer<typeof TtsConfigSchema>;

/**
 * Slot lama `elevenlabs_audio` tetap diterima skema HANYA agar konfigurasi/
 * file ekspor lama bisa dimigrasi (mergeProductionModelConfigs menyalinnya
 * ke tiga slot dialog/SFX/musik); slot lama tidak pernah ditampilkan/dipakai
 * langsung setelah migrasi.
 */
export const ProductionModelSlotIdSchema = z.enum([
  ...PRODUCTION_MODEL_SLOT_IDS,
  LEGACY_ELEVENLABS_AUDIO_SLOT_ID,
]);
export type ProductionModelSlotId = z.infer<typeof ProductionModelSlotIdSchema>;
export const ProductionProviderIdSchema = z.enum(PRODUCTION_PROVIDER_IDS);
export type ProductionProviderId = z.infer<typeof ProductionProviderIdSchema>;

const optionalModelId = (label: string) =>
  z
    .string()
    .max(120)
    .refine((v) => v === '' || MODEL_ID_REGEX.test(v), {
      message: `ID model ${label} hanya boleh berisi huruf, angka, titik, garis bawah, titik dua, garis miring, dan tanda hubung.`,
    })
    .default('');

/**
 * Satu slot model produksi (gambar kunci / image-to-video / dialog, SFX, atau
 * musik ElevenLabs). model & fallbackModel boleh kosong = belum diatur (UI
 * jujur; fallback hanya dipakai bila user mengisinya, tidak diganti diam-diam).
 */
export const ProductionModelConfigSchema = z.object({
  slotId: ProductionModelSlotIdSchema,
  providerId: ProductionProviderIdSchema,
  model: optionalModelId('produksi'),
  fallbackModel: optionalModelId('cadangan produksi'),
});
export type ProductionModelConfig = z.infer<typeof ProductionModelConfigSchema>;

export const ExportFileSchema = z
  .object({
    schemaVersion: z.literal(EXPORT_SCHEMA_VERSION),
    exportedAt: z.string().min(1).max(64),
    /** Profil aktif (tetap ada agar file lama/baru saling terbaca). */
    profile: StoredChannelProfileSchema,
    /** Semua profil channel; file lama tanpa field ini = satu profil. */
    channelProfiles: z.array(ChannelWorkspaceSchema).max(MAX_CHANNEL_PROFILES).optional(),
    activeChannelProfileId: z.string().trim().min(1).max(100).optional(),
    /** Preset buatan user; file lama tanpa field ini = belum ada. */
    userProfilePresets: z.array(UserProfilePresetSchema).max(MAX_USER_PROFILE_PRESETS).optional(),
    styleProfiles: z.array(StyleProfileSchema).max(30),
    styleReferences: z.array(StyleReferenceSchema).max(30),
    modelConfigs: z.array(AgentModelConfigSchema).max(20),
    ttsConfig: TtsConfigSchema.optional(),
    productionModelConfigs: z.array(ProductionModelConfigSchema).max(10).optional(),
    /** Ambang validasi niche pilihan user; file lama tanpa field ini = ambang bawaan. */
    nicheThresholds: NicheValidationThresholdsSchema.optional(),
    knowledge: z.array(KnowledgeBlockSchema).max(32),
    /** ID blok bawaan yang dihapus user; file lama tanpa field ini = belum ada yang dihapus. */
    deletedKnowledgeBlockIds: z.array(z.string().min(1).max(64)).max(32).optional(),
    history: z.array(HistoryEntrySchema).max(HISTORY_MAX),
    analyticsEntries: z.array(VideoAnalyticsEntrySchema).max(50).optional(),
    lastIdeas: AgentResultSchema.optional(),
    lastAudit: AgentResultSchema.optional(),
    /** Riwayat audit (terbaru dulu, maks 10) — hasil lama tidak hilang saat audit ulang. */
    auditHistory: z.array(AuditHistoryEntrySchema).max(10).optional(),
    lastAnalysis: AgentResultSchema.optional(),
    /**
     * Metadata aktor (opsional agar file lama tetap valid). File lama tanpa
     * field ini TIDAK berarti aktor lama dipertahankan diam-diam: UI impor
     * menyatakan aktor saat ini akan dihapus agar tidak tercampur.
     */
    actors: z.array(ActorProfileSchema).max(MAX_EXPORT_ACTORS).optional(),
    /** Foto referensi aktor base64 terbatas; assetId di-remap saat impor. */
    actorPhotos: z.array(ActorReferencePhotoPayloadSchema).max(MAX_EXPORT_ACTOR_PHOTOS).optional(),
  })
  .superRefine((file, ctx) => {
    const workspaceIds = new Set<string>();
    for (const workspace of file.channelProfiles ?? []) {
      if (workspaceIds.has(workspace.id)) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          message: `ID profil channel ${workspace.id} duplikat dalam file ekspor.`,
          path: ['channelProfiles'],
        });
      }
      workspaceIds.add(workspace.id);
    }
    if (
      file.activeChannelProfileId &&
      file.channelProfiles &&
      !workspaceIds.has(file.activeChannelProfileId)
    ) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: 'activeChannelProfileId tidak cocok dengan profil channel dalam file ekspor.',
        path: ['activeChannelProfileId'],
      });
    }
    const presetIds = new Set<string>();
    for (const preset of file.userProfilePresets ?? []) {
      if (presetIds.has(preset.id)) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          message: `ID preset user ${preset.id} duplikat dalam file ekspor.`,
          path: ['userProfilePresets'],
        });
      }
      presetIds.add(preset.id);
    }
    const actorIds = new Set<string>();
    for (const actor of file.actors ?? []) {
      if (actorIds.has(actor.id)) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          message: `ID aktor ${actor.id} duplikat dalam file ekspor.`,
          path: ['actors'],
        });
      }
      actorIds.add(actor.id);
    }
    const totalPhotoBytes = (file.actorPhotos ?? []).reduce((sum, p) => sum + p.sizeBytes, 0);
    if (totalPhotoBytes > MAX_EXPORT_ACTOR_PHOTOS_TOTAL_BYTES) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: 'Total foto aktor dalam file melebihi batas 4 MB.',
        path: ['actorPhotos'],
      });
    }
    const seenPhotos = new Set<string>();
    for (const photo of file.actorPhotos ?? []) {
      const key = `${photo.actorId}|${photo.assetId}`;
      if (seenPhotos.has(key)) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          message: `Foto aktor ${photo.actorId}/${photo.assetId} duplikat dalam file ekspor.`,
          path: ['actorPhotos'],
        });
      }
      seenPhotos.add(key);
      const actor = (file.actors ?? []).find((a) => a.id === photo.actorId);
      if (!actor || !actor.referencePhotos.some((ref) => ref.assetId === photo.assetId)) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          message: `Foto aktor ${photo.actorId}/${photo.assetId} tidak cocok dengan metadata aktor dalam file.`,
          path: ['actorPhotos'],
        });
      }
    }
  });
export type ExportFile = z.infer<typeof ExportFileSchema>;
