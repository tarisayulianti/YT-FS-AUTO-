import { z } from 'zod';
import {
  computeEdlTotalDuration,
  DEFAULT_TRACK_AUDIO,
  EdlClipSchema,
  EdlProjectSchema,
  EdlTrackAudioLevelSchema,
  roundSec,
  toEdlKnowledgeRefs,
  type EdlAspectRatio,
  type EdlClip,
  type EdlClipAudio,
  type EdlClipColorGrading,
  type EdlClipMotion,
  type EdlClipTextStyle,
  type EdlModelAttribution,
  type EdlProject,
  type EdlTextPosition,
  type EdlTrack,
  type EdlTrackAudioLevel,
  type EdlTtsAttribution,
} from '../../shared/edl';
import type { AgentModelConfig, KnowledgeBlock, Platform, VoiceSource } from '../../shared/schemas';

export const TIMELINE_STORAGE_KEY = 'faceless_studio_edl_timeline_v1';

export const TimelineStateSchema = z.object({
  activeProjectId: z.string().min(1).max(200).nullable(),
  projects: z.record(z.string().min(1).max(200), EdlProjectSchema),
});
export type TimelineState = z.infer<typeof TimelineStateSchema>;

export interface StorageLike {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
  removeItem(key: string): void;
}

let inMemoryTimelineState: TimelineState = {
  activeProjectId: null,
  projects: {},
};

function resolveStorage(customStorage?: StorageLike): StorageLike | null {
  if (customStorage) return customStorage;
  if (typeof window !== 'undefined' && window.localStorage) {
    return window.localStorage;
  }
  return null;
}

export function validateEdl(edl: unknown): EdlProject {
  return EdlProjectSchema.parse(edl);
}

export function safeValidateEdl(edl: unknown) {
  return EdlProjectSchema.safeParse(edl);
}

export interface CreateEmptyEdlParams {
  projectId: string;
  title: string;
  targetPlatform: Platform;
  voiceDirection?: string;
  voiceType?: string;
  /** Sumber suara episode ini (per proyek, bukan global). */
  voiceSource?: VoiceSource;
  knowledge?: readonly KnowledgeBlock[];
  modelConfigs?: readonly AgentModelConfig[];
}

export function createEmptyEdl(params: CreateEmptyEdlParams): EdlProject {
  const modelRefs: EdlModelAttribution[] = (params.modelConfigs ?? [])
    .filter(
      (cfg) =>
        cfg.agentId === 'scriptwriter' ||
        cfg.agentId === 'visual' ||
        cfg.agentId === 'packaging' ||
        cfg.agentId === 'compliance' ||
        cfg.agentId === 'orchestrator'
    )
    .map((cfg) => ({
      agentId: cfg.agentId,
      providerId: cfg.providerId,
      model: cfg.model,
      source: 'model_settings',
    }));

  return EdlProjectSchema.parse({
    projectId: params.projectId,
    title: params.title,
    targetPlatform: params.targetPlatform,
    totalDurationSec: 0,
    voiceTrack: {
      direction: params.voiceDirection ?? '',
      voiceType: params.voiceType,
    },
    ...(params.voiceSource ? { voiceSource: params.voiceSource } : {}),
    clips: [],
    knowledgeRefs: toEdlKnowledgeRefs(params.knowledge ?? [], params.targetPlatform),
    modelRefs,
    updatedAt: new Date().toISOString(),
  });
}

function finalizeEdlMutation(base: EdlProject, clips: EdlClip[]): EdlProject {
  const candidate: EdlProject = {
    ...base,
    clips,
    totalDurationSec: computeEdlTotalDuration(clips),
    updatedAt: new Date().toISOString(),
  };
  return EdlProjectSchema.parse(candidate);
}

export function recalculateDuration(edl: EdlProject): EdlProject {
  const parsed = EdlProjectSchema.parse(edl);
  return finalizeEdlMutation(parsed, parsed.clips);
}

export interface AddClipInput {
  id?: string;
  track: EdlTrack;
  layer?: number;
  startSec: number;
  durationSec: number;
  sourceType?: 'asset' | 'text';
  assetId?: string;
  assetSource?: string;
  text?: string;
  textPosition?: EdlTextPosition;
  label?: string;
  voiceDirection?: string;
  sourceRef?: string;
  motion?: EdlClipMotion;
  textStyle?: EdlClipTextStyle;
  colorGrading?: EdlClipColorGrading;
  audio?: EdlClipAudio;
}

export function addClip(edl: EdlProject, input: AddClipInput): EdlProject {
  const validatedEdl = EdlProjectSchema.parse(edl);
  const existingIds = new Set(validatedEdl.clips.map((c) => c.id));

  let nextId = input.id?.trim() || `clip_${input.track}_${Date.now()}`;
  if (existingIds.has(nextId)) {
    let n = 2;
    while (existingIds.has(`${nextId}_${n}`)) {
      n += 1;
    }
    nextId = `${nextId}_${n}`;
  }

  const sameTrackClips = validatedEdl.clips.filter((c) => c.track === input.track);
  const defaultLayer =
    sameTrackClips.length > 0
      ? Math.min(50, Math.max(...sameTrackClips.map((c) => c.layer)) + 1)
      : input.track === 'text'
      ? 1
      : 0;

  const inferredSourceType: 'asset' | 'text' =
    input.sourceType ??
    (input.track === 'text'
      ? 'text'
      : input.track === 'voice'
      ? input.assetId
        ? 'asset'
        : 'text'
      : 'asset');

  const newClip = EdlClipSchema.parse({
    id: nextId,
    track: input.track,
    layer: input.layer ?? defaultLayer,
    startSec: roundSec(input.startSec),
    durationSec: roundSec(input.durationSec),
    sourceType: inferredSourceType,
    assetId: input.assetId,
    assetSource: input.assetSource,
    text: input.text,
    textPosition: input.track === 'text' ? input.textPosition ?? 'bottom' : input.textPosition,
    label: input.label,
    voiceDirection: input.voiceDirection,
    sourceRef: input.sourceRef,
    ...(input.motion ? { motion: input.motion } : {}),
    ...(input.textStyle ? { textStyle: input.textStyle } : {}),
    ...(input.colorGrading ? { colorGrading: input.colorGrading } : {}),
    ...(input.audio ? { audio: input.audio } : {}),
  });

  return finalizeEdlMutation(validatedEdl, [...validatedEdl.clips, newClip]);
}

export function removeClip(edl: EdlProject, clipId: string): EdlProject {
  const validatedEdl = EdlProjectSchema.parse(edl);
  const exists = validatedEdl.clips.some((c) => c.id === clipId);
  if (!exists) {
    throw new Error(`Klip "${clipId}" tidak ditemukan di EDL.`);
  }
  const nextClips = validatedEdl.clips.filter((c) => c.id !== clipId);
  return finalizeEdlMutation(validatedEdl, nextClips);
}

export function moveClip(
  edl: EdlProject,
  clipId: string,
  newStartSec: number,
  newTrack?: EdlTrack
): EdlProject {
  const validatedEdl = EdlProjectSchema.parse(edl);
  if (!Number.isFinite(newStartSec) || newStartSec < 0) {
    throw new Error('Waktu mulai klip tidak valid atau bernilai negatif.');
  }
  let found = false;
  const nextClips = validatedEdl.clips.map((clip) => {
    if (clip.id !== clipId) return clip;
    found = true;
    const targetTrack = newTrack ?? clip.track;
    const nextClip: EdlClip = {
      ...clip,
      track: targetTrack,
      startSec: roundSec(newStartSec),
      ...(targetTrack === 'text'
        ? {
            sourceType: 'text' as const,
            text: clip.text?.trim() || clip.label?.trim() || clip.assetSource?.trim() || 'Teks',
            textPosition: clip.textPosition ?? 'bottom',
          }
        : {}),
    };
    return EdlClipSchema.parse(nextClip);
  });

  if (!found) {
    throw new Error(`Klip "${clipId}" tidak ditemukan di EDL.`);
  }

  return finalizeEdlMutation(validatedEdl, nextClips);
}

export interface TrimClipParams {
  startDeltaSec?: number;
  endDeltaSec?: number;
  startSec?: number;
  durationSec?: number;
}

/**
 * Trim klip:
 * - Bila `startDeltaSec` / `endDeltaSec` diberikan: memotong awal (menggeser `startSec` dan mengurangi `durationSec`)
 *   dan/atau menambah/mengurangi akhir (`durationSec`).
 * - Atau set langsung `startSec` & `durationSec` secara tervalidasi.
 */
export function trimClip(edl: EdlProject, clipId: string, params: TrimClipParams): EdlProject {
  const validatedEdl = EdlProjectSchema.parse(edl);
  let found = false;

  const nextClips = validatedEdl.clips.map((clip) => {
    if (clip.id !== clipId) return clip;
    found = true;

    let nextStart = clip.startSec;
    let nextDuration = clip.durationSec;

    if (params.startDeltaSec !== undefined) {
      if (!Number.isFinite(params.startDeltaSec)) {
        throw new Error('Perubahan trim awal harus berupa angka valid.');
      }
      nextStart = roundSec(clip.startSec + params.startDeltaSec);
      nextDuration = roundSec(clip.durationSec - params.startDeltaSec);
    }

    if (params.endDeltaSec !== undefined) {
      if (!Number.isFinite(params.endDeltaSec)) {
        throw new Error('Perubahan trim akhir harus berupa angka valid.');
      }
      nextDuration = roundSec(nextDuration + params.endDeltaSec);
    }

    if (params.startSec !== undefined) {
      nextStart = roundSec(params.startSec);
    }
    if (params.durationSec !== undefined) {
      nextDuration = roundSec(params.durationSec);
    }

    return EdlClipSchema.parse({
      ...clip,
      startSec: nextStart,
      durationSec: nextDuration,
    });
  });

  if (!found) {
    throw new Error(`Klip "${clipId}" tidak ditemukan di EDL.`);
  }

  return finalizeEdlMutation(validatedEdl, nextClips);
}

export function updateClipDuration(
  edl: EdlProject,
  clipId: string,
  durationSec: number
): EdlProject {
  return trimClip(edl, clipId, { durationSec });
}

export function updateClip(
  edl: EdlProject,
  clipId: string,
  patch: Partial<Omit<EdlClip, 'id'>>
): EdlProject {
  const validatedEdl = EdlProjectSchema.parse(edl);
  let found = false;

  const nextClips = validatedEdl.clips.map((clip) => {
    if (clip.id !== clipId) return clip;
    found = true;
    const merged: EdlClip = {
      ...clip,
      ...patch,
      id: clip.id,
      startSec: patch.startSec !== undefined ? roundSec(patch.startSec) : clip.startSec,
      durationSec: patch.durationSec !== undefined ? roundSec(patch.durationSec) : clip.durationSec,
    };
    return EdlClipSchema.parse(merged);
  });

  if (!found) {
    throw new Error(`Klip "${clipId}" tidak ditemukan di EDL.`);
  }

  return finalizeEdlMutation(validatedEdl, nextClips);
}

export function setClipLayer(edl: EdlProject, clipId: string, layer: number): EdlProject {
  if (!Number.isInteger(layer) || layer < 0 || layer > 50) {
    throw new Error('Nilai layer harus bilangan bulat 0 sampai 50.');
  }
  return updateClip(edl, clipId, { layer });
}

export function updateTrackAudio(
  edl: EdlProject,
  track: 'video' | 'voice' | 'music' | 'sfx',
  patch: Partial<EdlTrackAudioLevel>
): EdlProject {
  const validatedEdl = EdlProjectSchema.parse(edl);
  const currentLevel =
    validatedEdl.trackAudio?.[track] ?? DEFAULT_TRACK_AUDIO[track] ?? { volume: 1, muted: false };
  const nextLevel = EdlTrackAudioLevelSchema.parse({
    ...currentLevel,
    ...patch,
  });
  return EdlProjectSchema.parse({
    ...validatedEdl,
    trackAudio: {
      ...DEFAULT_TRACK_AUDIO,
      ...(validatedEdl.trackAudio ?? {}),
      [track]: nextLevel,
    },
    updatedAt: new Date().toISOString(),
  });
}

export function setEdlTtsAttribution(
  edl: EdlProject,
  ttsModelRef: EdlTtsAttribution
): EdlProject {
  const validatedEdl = EdlProjectSchema.parse(edl);
  return EdlProjectSchema.parse({
    ...validatedEdl,
    ttsModelRef,
    updatedAt: new Date().toISOString(),
  });
}

/**
 * Ubah sumber suara episode ini (per proyek EDL, tersimpan di timeline
 * localStorage bersama EDL). Tidak menyentuh default global / ttsConfig.
 */
export function setEdlVoiceSource(edl: EdlProject, voiceSource: VoiceSource): EdlProject {
  const validatedEdl = EdlProjectSchema.parse(edl);
  return EdlProjectSchema.parse({
    ...validatedEdl,
    voiceSource,
    updatedAt: new Date().toISOString(),
  });
}

/** Kembalikan sumber suara ke otomatis (hapus pilihan eksplisit per episode). */
export function clearEdlVoiceSource(edl: EdlProject): EdlProject {
  const validatedEdl = EdlProjectSchema.parse(edl);
  const { voiceSource: _removed, ...rest } = validatedEdl;
  void _removed;
  return EdlProjectSchema.parse({
    ...rest,
    updatedAt: new Date().toISOString(),
  });
}

export function setEdlOutputAspectRatio(
  edl: EdlProject,
  outputAspectRatio: EdlAspectRatio
): EdlProject {
  const validatedEdl = EdlProjectSchema.parse(edl);
  return EdlProjectSchema.parse({
    ...validatedEdl,
    outputAspectRatio,
    updatedAt: new Date().toISOString(),
  });
}

export function reorderClip(
  edl: EdlProject,
  clipId: string,
  direction: 'up' | 'down' | 'front' | 'back'
): EdlProject {
  const validatedEdl = EdlProjectSchema.parse(edl);
  const idx = validatedEdl.clips.findIndex((c) => c.id === clipId);
  if (idx === -1) {
    throw new Error(`Klip "${clipId}" tidak ditemukan di EDL.`);
  }

  const nextClips = [...validatedEdl.clips];
  const current = nextClips[idx];

  if (direction === 'up' && idx < nextClips.length - 1) {
    nextClips[idx] = nextClips[idx + 1];
    nextClips[idx + 1] = { ...current, layer: Math.min(50, current.layer + 1) };
  } else if (direction === 'down' && idx > 0) {
    nextClips[idx] = nextClips[idx - 1];
    nextClips[idx - 1] = { ...current, layer: Math.max(0, current.layer - 1) };
  } else if (direction === 'front') {
    nextClips.splice(idx, 1);
    const maxLayer = nextClips.reduce((acc, c) => Math.max(acc, c.layer), 0);
    nextClips.push({ ...current, layer: Math.min(50, Math.max(current.layer, maxLayer + 1)) });
  } else if (direction === 'back') {
    nextClips.splice(idx, 1);
    nextClips.unshift({ ...current, layer: 0 });
  } else if (direction === 'up') {
    nextClips[idx] = { ...current, layer: Math.min(50, current.layer + 1) };
  } else if (direction === 'down') {
    nextClips[idx] = { ...current, layer: Math.max(0, current.layer - 1) };
  }

  return finalizeEdlMutation(validatedEdl, nextClips);
}

export function saveTimelineState(
  state: TimelineState,
  customStorage?: StorageLike
): TimelineState {
  const validated = TimelineStateSchema.parse(state);
  inMemoryTimelineState = structuredClone(validated);

  const storage = resolveStorage(customStorage);
  if (storage) {
    try {
      storage.setItem(TIMELINE_STORAGE_KEY, JSON.stringify(validated));
    } catch {
      // Abaikan kegagalan penulisan kuota; salinan memori tetap terjaga
    }
  }
  return validated;
}

export function loadTimelineState(customStorage?: StorageLike): TimelineState {
  const storage = resolveStorage(customStorage);
  if (!storage) {
    return structuredClone(inMemoryTimelineState);
  }

  try {
    const raw = storage.getItem(TIMELINE_STORAGE_KEY);
    if (!raw) {
      return { activeProjectId: null, projects: {} };
    }
    const parsedJson = JSON.parse(raw) as unknown;
    const validated = TimelineStateSchema.safeParse(parsedJson);
    if (!validated.success) {
      return { activeProjectId: null, projects: {} };
    }
    inMemoryTimelineState = structuredClone(validated.data);
    return validated.data;
  } catch {
    return { activeProjectId: null, projects: {} };
  }
}

export function upsertEdlInTimelineState(
  edl: EdlProject,
  customStorage?: StorageLike
): TimelineState {
  const validatedEdl = EdlProjectSchema.parse(edl);
  const current = loadTimelineState(customStorage);
  const next: TimelineState = {
    activeProjectId: validatedEdl.projectId,
    projects: {
      ...current.projects,
      [validatedEdl.projectId]: validatedEdl,
    },
  };
  return saveTimelineState(next, customStorage);
}

export function clearTimelineState(customStorage?: StorageLike): void {
  inMemoryTimelineState = { activeProjectId: null, projects: {} };
  const storage = resolveStorage(customStorage);
  if (storage) {
    try {
      storage.removeItem(TIMELINE_STORAGE_KEY);
    } catch {
      // Abaikan
    }
  }
}
