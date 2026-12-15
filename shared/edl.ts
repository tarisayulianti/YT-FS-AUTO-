import { z } from 'zod';
import { AGENTS } from './agentRegistry';
import {
  packagingOut,
  scriptwriterOut,
  visualOut,
  type PackagingOutput,
  type ScriptwriterOutput,
  type VisualOutput,
} from './agentSchemas';
import { MODEL_ID_REGEX } from './constants';
import {
  AgentIdSchema,
  CertaintyLevelSchema,
  KnowledgeGroupSchema,
  PlatformSchema,
  ProviderIdSchema,
  TtsProviderIdSchema,
  type AgentModelConfig,
  type HistoryEntry,
  type KnowledgeBlock,
  type Platform,
  VoiceSourceSchema,
} from './schemas';
import { ProductionPlanSchema, episodeMusicPrompt } from './production';
import {
  SentenceRangeSchema,
  SentenceTimestampSchema,
  computeSentenceTimestamps,
  mapShotsToSentences,
  type SentenceTimestamp,
} from './ttsTimestamps';

export const EDL_TRACKS = ['video', 'image', 'voice', 'music', 'sfx', 'text'] as const;
export const EdlTrackSchema = z.enum(EDL_TRACKS);
export type EdlTrack = z.infer<typeof EdlTrackSchema>;

export const EDL_TEXT_POSITIONS = ['top', 'center', 'bottom'] as const;
export const EdlTextPositionSchema = z.enum(EDL_TEXT_POSITIONS);
export type EdlTextPosition = z.infer<typeof EdlTextPositionSchema>;

export const EdlSourceTypeSchema = z.enum(['asset', 'text']);
export type EdlSourceType = z.infer<typeof EdlSourceTypeSchema>;

export const EDL_ASPECT_RATIOS = ['9:16', '16:9', '1:1'] as const;
export const EdlAspectRatioSchema = z.enum(EDL_ASPECT_RATIOS);
export type EdlAspectRatio = z.infer<typeof EdlAspectRatioSchema>;

export const EDL_RENDER_TIERS = ['720p', '1080p'] as const;
export const EdlRenderResolutionTierSchema = z.enum(EDL_RENDER_TIERS);
export type EdlRenderResolutionTier = z.infer<typeof EdlRenderResolutionTierSchema>;

export interface RenderTargetSpec {
  aspectRatio: EdlAspectRatio;
  tier: EdlRenderResolutionTier;
  width: number;
  height: number;
  fps: number;
}

export function defaultAspectRatioForPlatform(platform: Platform): EdlAspectRatio {
  if (platform === 'youtube_long') return '16:9';
  return '9:16';
}

export function resolveTargetRenderDimensions(
  platform: Platform,
  aspectRatio?: EdlAspectRatio,
  tier: EdlRenderResolutionTier = '720p'
): RenderTargetSpec {
  const ratio = aspectRatio ?? defaultAspectRatioForPlatform(platform);
  if (tier === '1080p') {
    if (ratio === '9:16') return { aspectRatio: ratio, tier, width: 1080, height: 1920, fps: 24 };
    if (ratio === '1:1') return { aspectRatio: ratio, tier, width: 1080, height: 1080, fps: 24 };
    return { aspectRatio: ratio, tier, width: 1920, height: 1080, fps: 24 };
  }
  if (ratio === '9:16') return { aspectRatio: ratio, tier, width: 720, height: 1280, fps: 24 };
  if (ratio === '1:1') return { aspectRatio: ratio, tier, width: 720, height: 720, fps: 24 };
  return { aspectRatio: ratio, tier, width: 1280, height: 720, fps: 24 };
}

// --- Parameter Tahap 2 (opsional agar backward-compatible dengan EDL Tahap 1) ---

export const EDL_MOTION_PRESETS = [
  'none',
  'zoom_in',
  'zoom_out',
  'pan_left',
  'pan_right',
] as const;
export const EdlMotionPresetSchema = z.enum(EDL_MOTION_PRESETS);
export type EdlMotionPreset = z.infer<typeof EdlMotionPresetSchema>;

export const EdlClipMotionSchema = z.object({
  preset: EdlMotionPresetSchema.default('none'),
  intensity: z.number().finite().min(0).max(1).default(0.25),
});
export type EdlClipMotion = z.infer<typeof EdlClipMotionSchema>;

export const EDL_FONT_WEIGHTS = ['normal', 'bold'] as const;
export const EdlFontWeightSchema = z.enum(EDL_FONT_WEIGHTS);
export type EdlFontWeight = z.infer<typeof EdlFontWeightSchema>;

const HEX_COLOR_REGEX = /^#[0-9A-Fa-f]{6}$/;

export const EdlClipTextStyleSchema = z.object({
  fontSize: z.number().int().min(10).max(72).default(16),
  textColor: z.string().regex(HEX_COLOR_REGEX, 'Warna teks harus format hex #RRGGBB.').default('#f8fafc'),
  bgColor: z.string().regex(HEX_COLOR_REGEX, 'Warna latar harus format hex #RRGGBB.').default('#020617'),
  bgOpacity: z.number().finite().min(0).max(1).default(0.72),
  fontWeight: EdlFontWeightSchema.default('bold'),
  outline: z.boolean().default(false),
});
export type EdlClipTextStyle = z.infer<typeof EdlClipTextStyleSchema>;

export const EDL_COLOR_PRESETS = [
  'none',
  'warm',
  'cool',
  'high_contrast',
  'muted',
  'bw',
] as const;
export const EdlColorPresetSchema = z.enum(EDL_COLOR_PRESETS);
export type EdlColorPreset = z.infer<typeof EdlColorPresetSchema>;

export const EdlClipColorGradingSchema = z.object({
  preset: EdlColorPresetSchema.default('none'),
  brightness: z.number().finite().min(50).max(150).default(100),
  contrast: z.number().finite().min(50).max(150).default(100),
  saturation: z.number().finite().min(0).max(200).default(100),
});
export type EdlClipColorGrading = z.infer<typeof EdlClipColorGradingSchema>;

export const EdlClipAudioSchema = z.object({
  volume: z.number().finite().min(0).max(1.5).default(1),
  muted: z.boolean().default(false),
  fadeInSec: z.number().finite().min(0).max(10).default(0),
  fadeOutSec: z.number().finite().min(0).max(10).default(0),
});
export type EdlClipAudio = z.infer<typeof EdlClipAudioSchema>;

export const EdlTrackAudioLevelSchema = z.object({
  volume: z.number().finite().min(0).max(1.5).default(1),
  muted: z.boolean().default(false),
});
export type EdlTrackAudioLevel = z.infer<typeof EdlTrackAudioLevelSchema>;

export const EdlProjectTrackAudioSchema = z.object({
  video: EdlTrackAudioLevelSchema.optional(),
  image: EdlTrackAudioLevelSchema.optional(),
  voice: EdlTrackAudioLevelSchema.optional(),
  music: EdlTrackAudioLevelSchema.optional(),
  sfx: EdlTrackAudioLevelSchema.optional(),
  text: EdlTrackAudioLevelSchema.optional(),
});
export type EdlProjectTrackAudio = z.infer<typeof EdlProjectTrackAudioSchema>;

export const EdlTtsAttributionSchema = z.object({
  providerId: TtsProviderIdSchema,
  model: z.string().min(1).max(120).regex(MODEL_ID_REGEX),
  voice: z.string().min(1).max(64),
});
export type EdlTtsAttribution = z.infer<typeof EdlTtsAttributionSchema>;

export const DEFAULT_CLIP_MOTION: EdlClipMotion = {
  preset: 'none',
  intensity: 0.25,
};

export const DEFAULT_CLIP_TEXT_STYLE: EdlClipTextStyle = {
  fontSize: 16,
  textColor: '#f8fafc',
  bgColor: '#020617',
  bgOpacity: 0.72,
  fontWeight: 'bold',
  outline: false,
};

export const DEFAULT_CLIP_COLOR_GRADING: EdlClipColorGrading = {
  preset: 'none',
  brightness: 100,
  contrast: 100,
  saturation: 100,
};

export const DEFAULT_CLIP_AUDIO: EdlClipAudio = {
  volume: 1,
  muted: false,
  fadeInSec: 0,
  fadeOutSec: 0,
};

export const DEFAULT_TRACK_AUDIO: Required<Pick<EdlProjectTrackAudio, 'video' | 'voice' | 'music' | 'sfx'>> = {
  video: { volume: 1, muted: false },
  voice: { volume: 1, muted: false },
  music: { volume: 0.35, muted: false },
  sfx: { volume: 0.85, muted: false },
};

export const COLOR_PRESET_VALUES: Record<
  EdlColorPreset,
  { brightness: number; contrast: number; saturation: number; sepiaPct: number; hueRotateDeg: number }
> = {
  none: { brightness: 100, contrast: 100, saturation: 100, sepiaPct: 0, hueRotateDeg: 0 },
  warm: { brightness: 104, contrast: 105, saturation: 112, sepiaPct: 18, hueRotateDeg: -4 },
  cool: { brightness: 100, contrast: 105, saturation: 95, sepiaPct: 0, hueRotateDeg: 10 },
  high_contrast: { brightness: 102, contrast: 128, saturation: 110, sepiaPct: 0, hueRotateDeg: 0 },
  muted: { brightness: 98, contrast: 92, saturation: 65, sepiaPct: 8, hueRotateDeg: 0 },
  bw: { brightness: 102, contrast: 115, saturation: 0, sepiaPct: 0, hueRotateDeg: 0 },
};

export function resolveColorGradingFilter(grading?: Partial<EdlClipColorGrading>): string {
  const preset = grading?.preset ?? 'none';
  const presetInfo = COLOR_PRESET_VALUES[preset];
  const brightness = grading?.brightness ?? presetInfo.brightness;
  const contrast = grading?.contrast ?? presetInfo.contrast;
  const saturation = grading?.saturation ?? presetInfo.saturation;

  if (
    preset === 'none' &&
    brightness === 100 &&
    contrast === 100 &&
    saturation === 100
  ) {
    return 'none';
  }

  const parts = [
    `brightness(${brightness}%)`,
    `contrast(${contrast}%)`,
    `saturate(${saturation}%)`,
  ];
  if (presetInfo.sepiaPct > 0) parts.push(`sepia(${presetInfo.sepiaPct}%)`);
  if (presetInfo.hueRotateDeg !== 0) parts.push(`hue-rotate(${presetInfo.hueRotateDeg}deg)`);
  return parts.join(' ');
}

export const EdlClipSchema = z
  .object({
    id: z.string().trim().min(1, 'ID klip wajib diisi.').max(120),
    track: EdlTrackSchema,
    layer: z.number().int().min(0).max(50).default(0),
    startSec: z
      .number()
      .finite('Waktu mulai klip harus berupa angka valid.')
      .min(0, 'Waktu mulai klip tidak boleh negatif.')
      .max(86400),
    durationSec: z
      .number()
      .finite('Durasi klip harus berupa angka valid.')
      .min(0.1, 'Durasi klip minimal 0.1 detik.')
      .max(86400),
    sourceType: EdlSourceTypeSchema,
    assetId: z.string().trim().min(1).max(200).optional(),
    assetSource: z.string().max(1000).optional(),
    text: z.string().max(4000).optional(),
    textPosition: EdlTextPositionSchema.optional(),
    label: z.string().max(200).optional(),
    voiceDirection: z.string().max(2000).optional(),
    sourceRef: z.string().max(200).optional(),
    motion: EdlClipMotionSchema.optional(),
    textStyle: EdlClipTextStyleSchema.optional(),
    colorGrading: EdlClipColorGradingSchema.optional(),
    audio: EdlClipAudioSchema.optional(),
    sentenceTimestamps: z.array(SentenceTimestampSchema).optional(),
    sentenceTimestampEstimated: z.boolean().optional(),
    /** Penanda klip hasil productionPlan (dialog/SFX/musik per adegan). */
    actorId: z.string().trim().min(1).max(100).optional(),
    voiceId: z.string().trim().min(1).max(64).optional(),
    productionShotNo: z.number().int().min(1).max(100).optional(),
    audioKind: z.enum(['dialogue', 'sound_effect', 'music']).optional(),
    ttsMeasuredDurationSec: z.number().finite().min(0).optional(),
    /**
     * Offset mulai di dalam file aset sumber (detik). Dipakai klip dialog
     * hasil generate gabungan satu episode: banyak klip berbagi satu aset,
     * tiap klip memutar segmennya sendiri mulai offset ini.
     */
    sourceOffsetSec: z.number().finite().min(0).max(86400).optional(),
    isMockTts: z.boolean().optional(),
    boundSentenceRange: SentenceRangeSchema.optional(),
  })
  .superRefine((clip, ctx) => {
    if (clip.track === 'text') {
      if (clip.sourceType !== 'text') {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          message: 'Klip pada track text wajib menggunakan sourceType "text".',
          path: ['sourceType'],
        });
      }
      if (!clip.text || clip.text.trim().length === 0) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          message: 'Klip text wajib memiliki isi teks yang tidak kosong.',
          path: ['text'],
        });
      }
      if (!clip.textPosition) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          message: 'Klip text wajib menentukan posisi teks (top, center, atau bottom).',
          path: ['textPosition'],
        });
      }
    } else if (clip.track === 'voice') {
      const hasAsset = clip.sourceType === 'asset' && Boolean(clip.assetId?.trim());
      const hasText = Boolean(clip.text?.trim());
      const hasAssetSpec = Boolean(clip.assetSource?.trim());
      if (!hasAsset && !hasText && !hasAssetSpec) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          message: 'Klip voice wajib memiliki narasi teks atau assetId audio.',
          path: ['text'],
        });
      }
    } else {
      if (clip.sourceType !== 'asset') {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          message: `Klip pada track ${clip.track} wajib menggunakan sourceType "asset".`,
          path: ['sourceType'],
        });
      }
      if (!clip.assetId?.trim() && !clip.assetSource?.trim()) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          message: `Klip ${clip.track} wajib memiliki assetId atau deskripsi kebutuhan aset (assetSource).`,
          path: ['assetSource'],
        });
      }
    }
  });

export type EdlClip = z.infer<typeof EdlClipSchema>;

export const EdlVoiceTrackParamSchema = z.object({
  direction: z.string().max(4000),
  voiceType: z.string().max(500).optional(),
});
export type EdlVoiceTrackParam = z.infer<typeof EdlVoiceTrackParamSchema>;

export const EdlKnowledgeRefSchema = z.object({
  id: z
    .string()
    .min(1)
    .max(64)
    .regex(/^[A-Za-z0-9_-]{1,64}$/),
  title: z.string().min(1).max(200),
  group: KnowledgeGroupSchema,
  certainty: CertaintyLevelSchema,
  verifiedAt: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
});
export type EdlKnowledgeRef = z.infer<typeof EdlKnowledgeRefSchema>;

export const EdlModelAttributionSchema = z.object({
  agentId: AgentIdSchema,
  providerId: ProviderIdSchema,
  model: z.string().min(1).max(120).regex(MODEL_ID_REGEX),
  source: z.enum(['run_history', 'model_settings']),
});
export type EdlModelAttribution = z.infer<typeof EdlModelAttributionSchema>;

export const EdlProjectSchema = z.object({
  projectId: z.string().trim().min(1, 'projectId wajib diisi.').max(200),
  sourceHistoryId: z.string().trim().min(1).max(200).optional(),
  title: z.string().trim().min(1, 'Judul EDL wajib diisi.').max(300),
  targetPlatform: PlatformSchema,
  outputAspectRatio: EdlAspectRatioSchema.optional(),
  totalDurationSec: z.number().finite().min(0).max(86400),
  voiceTrack: EdlVoiceTrackParamSchema,
  trackAudio: EdlProjectTrackAudioSchema.optional(),
  /**
   * Sumber suara narasi episode ini (per proyek EDL, bukan global).
   * Opsional agar EDL lama tetap terbaca; tanpa field ini sumber diputuskan
   * dari status kunci ElevenLabs (lihat shared/voiceSource.ts).
   */
  voiceSource: VoiceSourceSchema.optional(),
  clips: z.array(EdlClipSchema).max(500),
  knowledgeRefs: z.array(EdlKnowledgeRefSchema).max(32),
  modelRefs: z.array(EdlModelAttributionSchema).max(20),
  ttsModelRef: EdlTtsAttributionSchema.optional(),
  /** Rencana produksi sumber EDL ini (bila diimpor dari output visual beraktor). */
  productionPlan: ProductionPlanSchema.optional(),
  aiLabelConfirmed: z.boolean().optional(),
  contentPolicyConfirmed: z.boolean().optional(),
  updatedAt: z.string().min(1).max(64),
});
export type EdlProject = z.infer<typeof EdlProjectSchema>;

export function roundSec(value: number): number {
  return Math.round(value * 100) / 100;
}

export function hasMockTtsInEdl(edl: Pick<EdlProject, 'ttsModelRef' | 'clips'>): boolean {
  if (edl.ttsModelRef?.providerId === 'mock') return true;
  return edl.clips.some(
    (c) =>
      c.track === 'voice' &&
      (c.isMockTts === true ||
        (c.label ?? '').includes('[SIMULASI MOCK]') ||
        (c.assetSource ?? '').includes('[SIMULASI MOCK]'))
  );
}

export function computeEdlTotalDuration(clips: readonly EdlClip[]): number {
  let maxEnd = 0;
  for (const clip of clips) {
    const end = clip.startSec + clip.durationSec;
    if (end > maxEnd) maxEnd = end;
  }
  return roundSec(maxEnd);
}

const EXCLUDED_KNOWLEDGE_BY_PLATFORM: Record<Platform, ReadonlySet<string>> = {
  youtube_long: new Set(['yt_shorts', 'tt_fyp']),
  youtube_shorts: new Set(['yt_longform', 'tt_fyp']),
  tiktok: new Set(['yt_surfaces', 'yt_longform', 'yt_shorts', 'yt_inauthentic']),
};

/**
 * Memilih blok Pengetahuan yang relevan untuk platform target channel aktif.
 * Blok kustom atau blok umum (ai_labels, monetization, quality_rules, dll.) tetap disertakan.
 */
export function selectApplicableKnowledgeBlocks(
  knowledge: readonly KnowledgeBlock[],
  targetPlatform: Platform
): KnowledgeBlock[] {
  const excluded = EXCLUDED_KNOWLEDGE_BY_PLATFORM[targetPlatform];
  const relevantAgents = [AGENTS.scriptwriter, AGENTS.visual, AGENTS.compliance, AGENTS.orchestrator];
  const relevantGroups = new Set(relevantAgents.flatMap((a) => a.knowledgeGroups));

  return knowledge.filter((block) => {
    if (excluded.has(block.id)) return false;
    return relevantGroups.has(block.group);
  });
}

export function toEdlKnowledgeRefs(
  knowledge: readonly KnowledgeBlock[],
  targetPlatform: Platform
): EdlKnowledgeRef[] {
  return selectApplicableKnowledgeBlocks(knowledge, targetPlatform).map((block) => ({
    id: block.id,
    title: block.title,
    group: block.group,
    certainty: block.certainty,
    verifiedAt: block.verifiedAt,
  }));
}

export function collectModelAttributions(
  entry: HistoryEntry,
  modelConfigs: readonly AgentModelConfig[] = []
): EdlModelAttribution[] {
  const result: EdlModelAttribution[] = [];
  const seenAgents = new Set<string>();

  const pipelineAgents = [
    'scriptwriter',
    'visual',
    'packaging',
    'compliance',
    'orchestrator',
    'researcher',
  ] as const;

  for (const agentId of pipelineAgents) {
    const stepResult = entry.run.steps[agentId]?.result;
    if (stepResult?.model && stepResult.providerId) {
      result.push({
        agentId,
        providerId: stepResult.providerId,
        model: stepResult.model,
        source: 'run_history',
      });
      seenAgents.add(agentId);
    }
  }

  for (const cfg of modelConfigs) {
    if (seenAgents.has(cfg.agentId)) continue;
    if (
      cfg.agentId === 'scriptwriter' ||
      cfg.agentId === 'visual' ||
      cfg.agentId === 'packaging' ||
      cfg.agentId === 'compliance' ||
      cfg.agentId === 'orchestrator'
    ) {
      result.push({
        agentId: cfg.agentId,
        providerId: cfg.providerId,
        model: cfg.model,
        source: 'model_settings',
      });
      seenAgents.add(cfg.agentId);
    }
  }

  return result;
}

function inferVisualTrackFromShot(visualDesc: string, assetSource: string): 'video' | 'image' {
  const combined = `${visualDesc} ${assetSource}`;
  const looksLikeImage =
    /\b(gambar|foto|ilustrasi|infografik|grafik|diagram|screenshot|tangkapan layar|image|photo|illustration|poster|slide|statis|static)\b/i.test(
      combined
    );
  const looksLikeMotion =
    /\b(video|footage|b-roll|broll|klip|rekaman|animasi|motion|cinematic|timelapse)\b/i.test(
      combined
    );
  if (looksLikeImage && !looksLikeMotion) {
    return 'image';
  }
  return 'video';
}

export interface ImportHistoryToEdlOptions {
  knowledge?: readonly KnowledgeBlock[];
  modelConfigs?: readonly AgentModelConfig[];
  projectId?: string;
}

/**
 * Klip EDL dari productionPlan: video per adegan (prompt gambar kunci +
 * image-to-video sebagai kebutuhan aset — gambar kunci yang sudah dibuat di
 * Rencana Video dipasang ke klip adegan oleh attachKeyframeAssetsToEdl saat
 * impor di Rakit Video; eksekutor image-to-video belum ada), dialog
 * aktor per baris di track voice, subtitle per adegan, SFX per adegan, dan
 * satu klip musik sepanjang video. Audio ElevenLabs dibuat dari Rakit Video
 * lalu terpasang sebagai assetId pada klip-klip ini.
 */
function buildProductionPlanClips(
  plan: NonNullable<VisualOutput['productionPlan']>,
  ensureUniqueId: (baseId: string) => string
): EdlClip[] {
  const clips: EdlClip[] = [];
  const actorById = new Map(plan.actors.map((a) => [a.id, a]));
  const shots = [...plan.shots].sort((a, b) => a.shotNo - b.shotNo);
  let cursor = 0;

  for (const shot of shots) {
    const startSec = roundSec(cursor);
    const dur = roundSec(Math.max(0.1, shot.durationSec));
    const actorNames = shot.actorIds
      .map((id) => actorById.get(id)?.characterName ?? id)
      .join(', ');
    // Foto referensi utama per shot (assetId saja, tanpa base64); rencana
    // lama tanpa field ini diturunkan dari foto utama aktor shot.
    const shotRefs =
      shot.referencePhotos ??
      shot.actorIds.flatMap((actorId) => {
        const primary = actorById
          .get(actorId)
          ?.referencePhotos.find((photo) => photo.role === 'primary');
        return primary ? [{ actorId, assetId: primary.assetId, role: 'primary' as const }] : [];
      });
    const promptText = [
      `Lokasi: ${shot.location}`,
      `Aktor: ${actorNames || '-'}`,
      `Foto referensi utama: ${shotRefs.map((r) => `${r.actorId}=${r.assetId}`).join(', ') || '-'}`,
      `Emosi/aksi: ${shot.emotion} — ${shot.action}`,
      `Kamera: ${shot.camera}`,
      `Gambar kunci: ${shot.keyframePrompt}`,
      `Image-to-video: ${shot.imageToVideoPrompt}`,
      `Transisi: ${shot.transition}`,
    ]
      .join('\n')
      .slice(0, 4000);

    clips.push({
      id: ensureUniqueId(`clip_plan_shot_${shot.shotNo}`),
      track: 'video',
      layer: 0,
      startSec,
      durationSec: dur,
      sourceType: 'asset',
      assetSource:
        `Gambar kunci + image-to-video adegan ${shot.shotNo} (gambar kunci yang sudah dibuat di Rencana Video dipasang otomatis ke EDL saat impor di Rakit Video; adegan tanpa gambar kunci tetap butuh file; eksekutor image-to-video belum ada; prompt lengkap di teks klip): ${shot.keyframePrompt}`.slice(
          0,
          1000
        ),
      text: promptText,
      label: `Adegan ${shot.shotNo}: ${shot.location}`.slice(0, 200),
      sourceRef: `production_shot_${shot.shotNo}`,
      productionShotNo: shot.shotNo,
      motion: { preset: 'none', intensity: 0.25 },
      colorGrading: { ...DEFAULT_CLIP_COLOR_GRADING },
      audio: { ...DEFAULT_CLIP_AUDIO },
    });

    // Dialog aktor: bagi durasi adegan proporsional panjang teks tiap baris.
    const totalChars = shot.dialogue.reduce((sum, line) => sum + Math.max(1, line.text.length), 0);
    let dialogueCursor = startSec;
    shot.dialogue.forEach((line, lineIdx) => {
      const isLast = lineIdx === shot.dialogue.length - 1;
      const lineDur = isLast
        ? roundSec(Math.max(0.1, startSec + dur - dialogueCursor))
        : roundSec(Math.max(0.1, (Math.max(1, line.text.length) / totalChars) * dur));
      const actor = actorById.get(line.actorId);
      clips.push({
        id: ensureUniqueId(`clip_plan_dialogue_${shot.shotNo}_${lineIdx + 1}`),
        track: 'voice',
        layer: 0,
        startSec: roundSec(dialogueCursor),
        durationSec: lineDur,
        sourceType: 'text',
        text: line.text,
        label: `Dialog ${actor?.characterName ?? line.actorId}`.slice(0, 200),
        voiceDirection: line.emotion,
        sourceRef: `production_shot_${shot.shotNo}_dialogue_${lineIdx + 1}`,
        actorId: line.actorId,
        ...(actor?.voiceId ? { voiceId: actor.voiceId } : {}),
        productionShotNo: shot.shotNo,
        audioKind: 'dialogue',
        audio: { ...DEFAULT_CLIP_AUDIO },
        sentenceTimestamps: computeSentenceTimestamps(line.text, dialogueCursor, lineDur),
        sentenceTimestampEstimated: true,
      });
      dialogueCursor = roundSec(dialogueCursor + lineDur);
    });

    if (shot.subtitleText.trim()) {
      clips.push({
        id: ensureUniqueId(`clip_plan_subtitle_${shot.shotNo}`),
        track: 'text',
        layer: 1,
        startSec,
        durationSec: dur,
        sourceType: 'text',
        text: shot.subtitleText.trim(),
        textPosition: 'bottom',
        label: `Subtitle adegan ${shot.shotNo}`,
        // Samakan sourceRef dengan dialog pertama agar gaya/posisi subtitle
        // mengikuti cue timestamp dialog adegan ini.
        sourceRef:
          shot.dialogue.length > 0
            ? `production_shot_${shot.shotNo}_dialogue_1`
            : `production_shot_${shot.shotNo}_subtitle`,
        productionShotNo: shot.shotNo,
        textStyle: { ...DEFAULT_CLIP_TEXT_STYLE },
      });
    }

    if (shot.soundEffects.length > 0) {
      const sfxPrompt = shot.soundEffects.join(', ');
      clips.push({
        id: ensureUniqueId(`clip_plan_sfx_${shot.shotNo}`),
        track: 'sfx',
        layer: 0,
        startSec,
        durationSec: dur,
        sourceType: 'asset',
        assetSource: `SFX ElevenLabs adegan ${shot.shotNo}: ${sfxPrompt}`.slice(0, 1000),
        text: sfxPrompt.slice(0, 4000),
        label: `SFX adegan ${shot.shotNo}`,
        sourceRef: `production_shot_${shot.shotNo}_sfx`,
        productionShotNo: shot.shotNo,
        audioKind: 'sound_effect',
        audio: { ...DEFAULT_CLIP_AUDIO },
      });
    }

    cursor = roundSec(cursor + dur);
  }

  // Satu klip musik episode: arahan yang sama di semua shot tidak diulang.
  const musicPrompt = episodeMusicPrompt(shots);
  if (musicPrompt.trim() && cursor > 0) {
    clips.push({
      id: ensureUniqueId('clip_plan_music'),
      track: 'music',
      layer: 0,
      startSec: 0,
      durationSec: roundSec(cursor),
      sourceType: 'asset',
      assetSource: `Musik ElevenLabs: ${musicPrompt}`.slice(0, 1000),
      text: musicPrompt.slice(0, 4000),
      label: 'Musik rencana produksi',
      sourceRef: 'production_music',
      audioKind: 'music',
      audio: { volume: 0.35, muted: false, fadeInSec: 0.5, fadeOutSec: 1 },
    });
  }

  return clips;
}

export interface KeyframeAssetLink {
  /** Nomor adegan rencana produksi (productionShotNo). */
  shotNo: number;
  /** ID aset IndexedDB gambar kunci adegan ini. */
  assetId: string;
  /** True bila gambar hasil simulasi Mock (bukan model gambar nyata). */
  isMock?: boolean;
}

export interface AttachKeyframeAssetsResult {
  edl: EdlProject;
  /** Nomor adegan yang berhasil dipasangi gambar kunci. */
  attachedShotNos: number[];
  /** Nomor adegan dari daftar yang tidak punya klip adegan di EDL ini. */
  skippedShotNos: number[];
}

/**
 * Pasang gambar kunci yang sudah dibuat di Rencana Video (tersimpan di
 * IndexedDB) ke klip adegan EDL hasil productionPlan — assetId per adegan.
 * Klip adegan berubah track 'video' -> 'image' karena yang dipasang adalah
 * GAMBAR DIAM, bukan video AI bergerak (eksekutor image-to-video belum ada);
 * motion zoom_in memberi efek gerak ringan pada gambar diam saat render.
 * Klip tanpa gambar kunci tidak diubah. Fungsi murni (tanpa IndexedDB):
 * pemanggil yang memuat daftar aset gambar kunci dari IndexedDB.
 */
export function attachKeyframeAssetsToEdl(
  edlInput: EdlProject,
  keyframes: readonly KeyframeAssetLink[]
): AttachKeyframeAssetsResult {
  const edl = EdlProjectSchema.parse(edlInput);
  const byShot = new Map<number, KeyframeAssetLink>();
  for (const link of keyframes) {
    if (!Number.isInteger(link.shotNo) || link.shotNo < 1) continue;
    if (!link.assetId?.trim()) continue;
    if (!byShot.has(link.shotNo)) byShot.set(link.shotNo, link);
  }
  const attachedShotNos: number[] = [];
  const matchedShotNos = new Set<number>();
  const nextClips = edl.clips.map((clip) => {
    if (clip.productionShotNo == null) return clip;
    const link = byShot.get(clip.productionShotNo);
    if (!link) return clip;
    if (clip.track !== 'video' && clip.track !== 'image') return clip;
    matchedShotNos.add(clip.productionShotNo);
    if (!attachedShotNos.includes(clip.productionShotNo)) {
      attachedShotNos.push(clip.productionShotNo);
    }
    const motion =
      clip.motion?.preset && clip.motion.preset !== 'none'
        ? clip.motion
        : { preset: 'zoom_in' as const, intensity: 0.25 };
    return {
      ...clip,
      track: 'image' as const,
      sourceType: 'asset' as const,
      assetId: link.assetId.trim(),
      motion,
      assetSource: `Gambar kunci adegan ${clip.productionShotNo} (gambar diam — bukan video AI bergerak; image-to-video belum ada; efek gerak hanya menggerakkan gambar diam)${link.isMock ? ' [SIMULASI MOCK]' : ''}`.slice(
        0,
        1000
      ),
    };
  });
  const skippedShotNos = [...byShot.keys()].filter((n) => !matchedShotNos.has(n));
  return {
    edl: EdlProjectSchema.parse({
      ...edl,
      clips: nextClips,
      updatedAt: new Date().toISOString(),
    }),
    attachedShotNos: attachedShotNos.sort((a, b) => a - b),
    skippedShotNos: skippedShotNos.sort((a, b) => a - b),
  };
}

/**
 * Mengonversi satu entri riwayat pipeline Rencana Video menjadi EDL awal tervalidasi Zod.
 * - Section naskah -> klip voice + klip teks
 * - Shot list -> klip visual (video/image) dengan kebutuhan aset per shot (`assetSource`)
 * - `voiceDirection` -> parameter voice track EDL & klip voice
 * - Blok Pengetahuan relevan & atribusi provider/model ikut disematkan ke EDL
 */
export function importHistoryToEdl(
  entry: HistoryEntry,
  options: ImportHistoryToEdlOptions = {}
): EdlProject {
  const scriptParsed = scriptwriterOut.safeParse(entry.run.steps.scriptwriter?.result?.output);
  const visualParsed = visualOut.safeParse(entry.run.steps.visual?.result?.output);
  const packagingParsed = packagingOut.safeParse(entry.run.steps.packaging?.result?.output);

  const scriptData: ScriptwriterOutput | null = scriptParsed.success ? scriptParsed.data : null;
  const visualData: VisualOutput | null = visualParsed.success ? visualParsed.data : null;
  const packagingData: PackagingOutput | null = packagingParsed.success
    ? packagingParsed.data
    : null;

  if (!scriptData && !visualData) {
    throw new Error(
      'Entri riwayat belum memiliki output Penulis Naskah maupun Pengarah Visual yang dapat diimpor menjadi EDL.'
    );
  }

  const productionPlan = visualData?.productionPlan;
  const chosenTitle =
    packagingData?.titles[entry.selection.titleIndex]?.trim() ||
    packagingData?.titles[0]?.trim() ||
    productionPlan?.title.trim() ||
    entry.input.topic.trim() ||
    'Proyek Tanpa Judul';

  const voiceDirection = visualData?.voiceDirection?.trim() ?? '';
  const profileVoiceType =
    entry.profileSnapshot.voiceType === 'Lainnya' && entry.profileSnapshot.customVoiceType?.trim()
      ? entry.profileSnapshot.customVoiceType.trim()
      : entry.profileSnapshot.voiceType;

  const clips: EdlClip[] = [];
  const usedIds = new Set<string>();
  const ensureUniqueId = (baseId: string): string => {
    let candidate = baseId.slice(0, 120);
    let suffix = 2;
    while (usedIds.has(candidate)) {
      const next = `${baseId.slice(0, 110)}_${suffix}`;
      candidate = next;
      suffix += 1;
    }
    usedIds.add(candidate);
    return candidate;
  };

  const voiceClipsForMapping: Array<{
    startSec: number;
    durationSec: number;
    sentenceTimestamps?: SentenceTimestamp[];
  }> = [];

  // Bila ada productionPlan, EDL dibangun dari plan (dialog aktor, SFX,
  // musik, subtitle per adegan). Tanpa plan, jalur naskah + shotList lama.
  if (productionPlan) {
    clips.push(...buildProductionPlanClips(productionPlan, ensureUniqueId));
  }

  if (!productionPlan && scriptData) {
    let voiceCursor = 0;
    const defaultTextPos: EdlTextPosition =
      entry.input.targetPlatform === 'youtube_long' ? 'bottom' : 'center';

    scriptData.script.forEach((sec, idx) => {
      const dur = roundSec(Math.max(1, sec.durationSec));
      const sectionLabel = sec.section.trim() || `Segmen ${idx + 1}`;
      const narration = sec.narration.trim() || sectionLabel;
      const overlayText = sec.onScreenText.trim() || sectionLabel;
      const sentenceTimestamps = computeSentenceTimestamps(narration, voiceCursor, dur);

      clips.push({
        id: ensureUniqueId(`clip_voice_${idx + 1}`),
        track: 'voice',
        layer: 0,
        startSec: roundSec(voiceCursor),
        durationSec: dur,
        sourceType: 'text',
        text: narration,
        label: sectionLabel.slice(0, 200),
        voiceDirection: voiceDirection || undefined,
        sourceRef: `script_section_${idx + 1}`,
        audio: { ...DEFAULT_CLIP_AUDIO },
        sentenceTimestamps,
        sentenceTimestampEstimated: true,
      });

      voiceClipsForMapping.push({
        startSec: roundSec(voiceCursor),
        durationSec: dur,
        sentenceTimestamps,
      });

      clips.push({
        id: ensureUniqueId(`clip_text_${idx + 1}`),
        track: 'text',
        layer: 1,
        startSec: roundSec(voiceCursor),
        durationSec: dur,
        sourceType: 'text',
        text: overlayText,
        textPosition: defaultTextPos,
        label: `Teks: ${sectionLabel}`.slice(0, 200),
        sourceRef: `script_section_${idx + 1}`,
        textStyle: { ...DEFAULT_CLIP_TEXT_STYLE },
      });

      voiceCursor = roundSec(voiceCursor + dur);
    });
  }

  if (!productionPlan && visualData) {
    const rawShots = visualData.shotList.map((shot) => ({
      no: shot.no,
      durationSec: Math.max(1, shot.durationSec),
    }));
    const mappedShots = mapShotsToSentences(rawShots, voiceClipsForMapping);

    visualData.shotList.forEach((shot, idx) => {
      const mapping = mappedShots[idx] ?? {
        startSec: roundSec(idx * 3),
        durationSec: roundSec(Math.max(1, shot.durationSec)),
      };
      const track = inferVisualTrackFromShot(shot.visual, shot.assetSource);
      const assetReq =
        shot.assetSource.trim() || shot.visual.trim() || `Kebutuhan aset Shot #${shot.no}`;

      clips.push({
        id: ensureUniqueId(`clip_shot_${shot.no}_${idx + 1}`),
        track,
        layer: 0,
        startSec: mapping.startSec,
        durationSec: mapping.durationSec,
        sourceType: 'asset',
        assetSource: assetReq.slice(0, 1000),
        label: `Shot #${shot.no}: ${shot.visual.trim()}`.slice(0, 200),
        sourceRef: `shot_${shot.no}`,
        ...(mapping.boundSentenceRange ? { boundSentenceRange: mapping.boundSentenceRange } : {}),
        motion: {
          preset: track === 'image' ? 'zoom_in' : 'none',
          intensity: 0.25,
        },
        colorGrading: { ...DEFAULT_CLIP_COLOR_GRADING },
        ...(track === 'video' ? { audio: { ...DEFAULT_CLIP_AUDIO } } : {}),
      });
    });
  }

  const projectId = options.projectId?.trim() || `edl_${entry.id}`;
  const knowledgeRefs = toEdlKnowledgeRefs(options.knowledge ?? [], entry.input.targetPlatform);
  const modelRefs = collectModelAttributions(entry, options.modelConfigs ?? []);

  return EdlProjectSchema.parse({
    projectId,
    sourceHistoryId: entry.id,
    title: chosenTitle.slice(0, 300),
    targetPlatform: entry.input.targetPlatform,
    ...(productionPlan ? { outputAspectRatio: productionPlan.aspectRatio, productionPlan } : {}),
    ...(entry.input.voiceSource ? { voiceSource: entry.input.voiceSource } : {}),
    totalDurationSec: computeEdlTotalDuration(clips),
    voiceTrack: {
      direction: voiceDirection,
      voiceType: profileVoiceType,
    },
    trackAudio: structuredClone(DEFAULT_TRACK_AUDIO),
    clips,
    knowledgeRefs,
    modelRefs,
    updatedAt: new Date().toISOString(),
  });
}

/**
 * Memperbarui durasi klip voice setelah audio TTS didekode di browser,
 * menghitung ulang estimasi timestamp per kalimat, lalu menyinkronkan klip voice berurutan,
 * klip text overlay terkait, serta shot visual yang terikat ke rentang kalimat.
 */
export function resyncEdlAfterVoiceDurationUpdate(
  edlInput: EdlProject,
  voiceClipId: string,
  actualDurationSec: number,
  measuredAudioDurationSec?: number | null
): EdlProject {
  const edl = EdlProjectSchema.parse(edlInput);
  const voiceSorted = edl.clips
    .filter((c) => c.track === 'voice')
    .slice()
    .sort((a, b) => a.startSec - b.startSec);

  if (voiceSorted.length === 0) return edl;

  const updatedVoiceMap = new Map<string, EdlClip>();
  let cursor = voiceSorted[0].startSec;

  for (const vClip of voiceSorted) {
    const isTarget = vClip.id === voiceClipId;
    const nextDur = isTarget
      ? roundSec(Math.max(0.1, actualDurationSec))
      : vClip.durationSec;
    const nextStart = roundSec(cursor);
    const narration = vClip.text?.trim() ?? '';
    const nextTimestamps = narration
      ? computeSentenceTimestamps(narration, nextStart, nextDur)
      : vClip.sentenceTimestamps;

    updatedVoiceMap.set(vClip.id, {
      ...vClip,
      startSec: nextStart,
      durationSec: nextDur,
      ...(nextTimestamps && nextTimestamps.length > 0
        ? { sentenceTimestamps: nextTimestamps, sentenceTimestampEstimated: true }
        : {}),
      ...(isTarget && measuredAudioDurationSec != null
        ? { ttsMeasuredDurationSec: roundSec(measuredAudioDurationSec) }
        : {}),
    });

    cursor = roundSec(nextStart + nextDur);
  }

  const reorderedVoiceClips = voiceSorted.map((v) => updatedVoiceMap.get(v.id)!);
  const allSentences = reorderedVoiceClips.flatMap((v) => v.sentenceTimestamps ?? []);

  const nextClips = edl.clips.map((clip) => {
    if (clip.track === 'voice') {
      return updatedVoiceMap.get(clip.id) ?? clip;
    }

    if (clip.track === 'text' && clip.sourceRef) {
      const matchedVoice = reorderedVoiceClips.find((v) => v.sourceRef === clip.sourceRef);
      if (matchedVoice) {
        return {
          ...clip,
          startSec: matchedVoice.startSec,
          durationSec: matchedVoice.durationSec,
        };
      }
    }

    if (
      (clip.track === 'video' || clip.track === 'image') &&
      clip.boundSentenceRange &&
      allSentences.length > 0
    ) {
      const sStart = allSentences[clip.boundSentenceRange.startSentenceIndex];
      const sEnd = allSentences[clip.boundSentenceRange.endSentenceIndex];
      if (sStart && sEnd && sEnd.endSec > sStart.startSec) {
        return {
          ...clip,
          startSec: roundSec(sStart.startSec),
          durationSec: roundSec(Math.max(0.1, sEnd.endSec - sStart.startSec)),
        };
      }
    }

    return clip;
  });

  return EdlProjectSchema.parse({
    ...edl,
    clips: nextClips,
    totalDurationSec: computeEdlTotalDuration(nextClips),
    updatedAt: new Date().toISOString(),
  });
}

export interface SyncEdlAfterGeneratedAudioResult {
  edl: EdlProject;
  /** Selisih durasi nyata vs durasi klip sebelumnya (0 bila tidak digeser). */
  deltaSec: number;
  shiftedClipIds: string[];
  extendedClipIds: string[];
  /** Jejak jujur hal yang tidak bisa/tidak ikut disinkronkan. */
  notes: string[];
}

/**
 * Sinkronkan timeline setelah audio hasil generate (dialog/SFX/musik rencana
 * produksi) terukur durasi nyatanya di browser:
 * - Dialog (track voice): durasi klip = durasi nyata; klip yang mulai
 *   sesudahnya bergeser sebesar selisih; klip visual/subtitle yang membentang
 *   melewati akhir dialog lama memanjang/memendek mengikuti; timestamp
 *   kalimat klip sesudahnya ikut bergeser. SFX/musik overlay yang membentang
 *   dan BELUM ter-generate ikut menyesuaikan durasi rencananya (agar request
 *   generate berikutnya memakai durasi baru); yang SUDAH punya aset audio
 *   tidak diubah melebihi audionya sendiri — dicatat di notes.
 * - SFX/musik: durasi klip = durasi nyata, klip lain tidak digeser (overlay,
 *   bukan penggerak urutan). Musik lebih pendek dari video = celah di akhir
 *   dicatat; lebih panjang = total durasi memanjang mengikuti audionya.
 * - Durasi tidak terukur/invalid: timeline TIDAK diubah dan alasannya dicatat
 *   (tidak menggeser diam-diam).
 * Alignment ElevenLabs (bila diberikan) dipakai apa adanya sebagai timestamp
 * subtitle (isEstimated=false), di-clamp ke akhir klip; tanpa alignment,
 * timestamp estimasi dihitung ulang dalam durasi nyata.
 */
export function syncEdlAfterGeneratedAudioDuration(
  edlInput: EdlProject,
  clipId: string,
  actualDurationSec: number | null,
  options: { sentenceTimestamps?: SentenceTimestamp[] | null } = {}
): SyncEdlAfterGeneratedAudioResult {
  const edl = EdlProjectSchema.parse(edlInput);
  const target = edl.clips.find((c) => c.id === clipId);
  if (!target) {
    return {
      edl,
      deltaSec: 0,
      shiftedClipIds: [],
      extendedClipIds: [],
      notes: [`Klip ${clipId} tidak ditemukan; timeline tidak diubah.`],
    };
  }
  if (
    actualDurationSec === null ||
    !Number.isFinite(actualDurationSec) ||
    actualDurationSec <= 0
  ) {
    return {
      edl,
      deltaSec: 0,
      shiftedClipIds: [],
      extendedClipIds: [],
      notes: [
        `Durasi audio "${target.label || target.id}" tidak terukur di browser; durasi klip dan timeline tidak diubah.`,
      ],
    };
  }

  const actual = roundSec(Math.max(0.1, actualDurationSec));
  const deltaSec = roundSec(actual - target.durationSec);
  const notes: string[] = [];
  const shiftedClipIds: string[] = [];
  const extendedClipIds: string[] = [];
  const isDialogue = target.audioKind === 'dialogue' || target.track === 'voice';
  const oldEnd = roundSec(target.startSec + target.durationSec);
  const eps = 0.001;

  const alignment =
    options.sentenceTimestamps && options.sentenceTimestamps.length > 0
      ? options.sentenceTimestamps.map((st) => {
          const startSec = roundSec(Math.min(st.startSec, target.startSec + actual - 0.01));
          const endSec = roundSec(
            Math.max(startSec + 0.01, Math.min(st.endSec, target.startSec + actual))
          );
          return { ...st, startSec, endSec, durationSec: roundSec(endSec - startSec) };
        })
      : null;

  const nextClips = edl.clips.map((clip) => {
    if (clip.id === target.id) {
      const narration = clip.text?.trim() ?? '';
      return {
        ...clip,
        durationSec: actual,
        ttsMeasuredDurationSec: actual,
        ...(alignment
          ? { sentenceTimestamps: alignment, sentenceTimestampEstimated: false }
          : isDialogue && narration
            ? {
                sentenceTimestamps: computeSentenceTimestamps(narration, clip.startSec, actual),
                sentenceTimestampEstimated: true,
              }
            : {}),
      };
    }
    if (!isDialogue || deltaSec === 0) return clip;

    if (clip.startSec >= oldEnd - eps) {
      shiftedClipIds.push(clip.id);
      const startSec = roundSec(Math.max(0, clip.startSec + deltaSec));
      const shift = roundSec(startSec - clip.startSec);
      return {
        ...clip,
        startSec,
        ...(clip.sentenceTimestamps
          ? {
              sentenceTimestamps: clip.sentenceTimestamps.map((st) => ({
                ...st,
                startSec: roundSec(st.startSec + shift),
                endSec: roundSec(st.endSec + shift),
              })),
            }
          : {}),
      };
    }
    const clipEnd = roundSec(clip.startSec + clip.durationSec);
    if (clipEnd >= oldEnd - eps && clip.startSec < oldEnd - eps) {
      if (
        clip.track === 'video' ||
        clip.track === 'image' ||
        clip.track === 'text' ||
        !clip.assetId
      ) {
        const durationSec = roundSec(clip.durationSec + deltaSec);
        if (durationSec < 0.1) {
          notes.push(
            `Klip "${clip.label || clip.id}" tidak bisa memendek mengikuti dialog (batas minimum 0,1 detik); akhirnya tidak lagi sejajar akhir adegan.`
          );
          extendedClipIds.push(clip.id);
          return { ...clip, durationSec: 0.1 };
        }
        extendedClipIds.push(clip.id);
        return { ...clip, durationSec };
      }
      // Overlay audio (SFX/musik) yang sudah ter-generate: durasinya milik
      // audionya sendiri, tidak dipanjangkan/dipendekkan mengikuti dialog.
      notes.push(
        `Klip audio "${clip.label || clip.id}" tidak diubah durasinya mengikuti dialog; akhir klipnya mungkin tidak lagi sejajar akhir adegan/video.`
      );
    }
    return clip;
  });

  const totalDurationSec = computeEdlTotalDuration(nextClips);
  if (target.audioKind === 'music' && deltaSec !== 0) {
    const otherEnd = computeEdlTotalDuration(nextClips.filter((c) => c.id !== target.id));
    if (actual < otherEnd - eps) {
      notes.push(
        `Musik nyata ${actual} detik lebih pendek dari video ${otherEnd} detik; ada celah tanpa musik di akhir (klip lain tidak digeser).`
      );
    } else if (actual > otherEnd + eps) {
      notes.push(
        `Musik nyata ${actual} detik lebih panjang dari video ${otherEnd} detik; total durasi memanjang mengikuti musik.`
      );
    }
  }
  if (target.audioKind === 'sound_effect' && target.startSec + actual > edl.totalDurationSec + eps) {
    notes.push(
      `SFX nyata berakhir di ${roundSec(target.startSec + actual)} detik, melewati total durasi sebelumnya ${edl.totalDurationSec} detik; total durasi memanjang mengikuti SFX.`
    );
  }

  return {
    edl: EdlProjectSchema.parse({
      ...edl,
      clips: nextClips,
      totalDurationSec,
      updatedAt: new Date().toISOString(),
    }),
    deltaSec,
    shiftedClipIds,
    extendedClipIds,
    notes,
  };
}
