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
} from './schemas';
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
    ttsMeasuredDurationSec: z.number().finite().min(0).optional(),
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
  clips: z.array(EdlClipSchema).max(500),
  knowledgeRefs: z.array(EdlKnowledgeRefSchema).max(32),
  modelRefs: z.array(EdlModelAttributionSchema).max(20),
  ttsModelRef: EdlTtsAttributionSchema.optional(),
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
 * Mengonversi satu entri riwayat pipeline Studio Video menjadi EDL awal tervalidasi Zod.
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

  const chosenTitle =
    packagingData?.titles[entry.selection.titleIndex]?.trim() ||
    packagingData?.titles[0]?.trim() ||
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

  if (scriptData) {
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

  if (visualData) {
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
