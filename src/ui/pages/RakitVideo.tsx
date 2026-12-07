import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertCircle,
  AlertTriangle,
  ArrowDown,
  ArrowUp,
  BookOpen,
  Captions,
  CheckCircle2,
  Copy,
  Cpu,
  Download,
  FileJson,
  FileText,
  Film,
  Image as ImageIcon,
  Layers,
  Loader2,
  Mic,
  Music,
  Palette,
  Pause,
  Play,
  Plus,
  RotateCcw,
  Scissors,
  ShieldAlert,
  ShieldCheck,
  Sliders,
  Sparkles,
  Square,
  Trash2,
  Type,
  Upload,
  Video,
  Volume2,
  VolumeX,
  Wrench,
  XCircle,
} from 'lucide-react';
import {
  COLOR_PRESET_VALUES,
  DEFAULT_CLIP_AUDIO,
  DEFAULT_CLIP_COLOR_GRADING,
  DEFAULT_CLIP_MOTION,
  DEFAULT_CLIP_TEXT_STYLE,
  DEFAULT_TRACK_AUDIO,
  EDL_ASPECT_RATIOS,
  EDL_COLOR_PRESETS,
  EDL_FONT_WEIGHTS,
  EDL_MOTION_PRESETS,
  EDL_RENDER_TIERS,
  EDL_TEXT_POSITIONS,
  EDL_TRACKS,
  defaultAspectRatioForPlatform,
  hasMockTtsInEdl,
  importHistoryToEdl,
  resolveColorGradingFilter,
  resolveTargetRenderDimensions,
  resyncEdlAfterVoiceDurationUpdate,
  roundSec,
  selectApplicableKnowledgeBlocks,
  toEdlKnowledgeRefs,
  type EdlAspectRatio,
  type EdlClip,
  type EdlClipAudio,
  type EdlClipColorGrading,
  type EdlClipMotion,
  type EdlClipTextStyle,
  type EdlColorPreset,
  type EdlFontWeight,
  type EdlMotionPreset,
  type EdlProject,
  type EdlRenderResolutionTier,
  type EdlTextPosition,
  type EdlTrack,
  type EdlTrackAudioLevel,
} from '../../../shared/edl';
import {
  applyQcAutoFixToEdl,
  evaluateFinalQaBlocking,
  runRenderedVideoQc,
  validateRenderedOutput,
  type QcFinding,
  type QcReport,
} from '../../../shared/renderQc';
import {
  extractSubtitleCuesFromEdl,
  generateAss,
  generateSrt,
} from '../../../shared/subtitles';
import {
  TTS_TIMESTAMP_ESTIMATE_LABEL,
  computeSentenceTimestamps,
} from '../../../shared/ttsTimestamps';
import type { PackagingOutput, ScriptwriterOutput } from '../../../shared/agentSchemas';
import { generateUploadMetadata } from '../../../shared/uploadMetadata';
import { evaluateShortsQa } from '../../../shared/shortsQa';
import { mapPipelineToWorkflowV2, deriveWorkflowAssetPresence } from '../../../shared/workflowV2';
import { DEFAULT_ELEVENLABS_MODEL, KNOWLEDGE_STALE_DAYS } from '../../../shared/constants';
import { generateTts } from '../../api/client';
import { label } from '../../config/labels';
import {
  YOUTUBE_AUDIO_LIBRARY_TRACKS,
  formatMusicLicenseAssetSource,
  hasMusicLibraryTracks,
  selectRotatedMusicTrack,
} from '../../config/musicLibrary';
import { decodeAudioDurationSec } from '../../utils/audioDuration';
import { createSilentWavBlob } from '../../utils/mockTtsAudio';
import type {
  RenderProgressInfo,
  RenderRunnerFn,
  RenderSuccessResult,
} from '../../render/ffmpegRenderer';
import {
  createAssetObjectUrl,
  deleteAsset,
  formatBytes,
  listAssetsForProject,
  revokeAssetObjectUrl,
  saveAsset,
  toAssetMeta,
  type MediaAssetKind,
  type MediaAssetMeta,
} from '../../state/assetManager';
import { DEFAULT_MOCK_MODEL, DEFAULT_TTS_CONFIG } from '../../state/defaults';
import { useStore } from '../../state/store';
import {
  addClip,
  createEmptyEdl,
  loadTimelineState,
  moveClip,
  removeClip,
  reorderClip,
  setClipLayer,
  setEdlOutputAspectRatio,
  setEdlTtsAttribution,
  trimClip,
  updateClip,
  updateClipDuration,
  updateTrackAudio,
  upsertEdlInTimelineState,
} from '../../state/timelineEngine';
import { ActiveChannelSummary } from '../components/ActiveChannelSummary';
import { Banner } from '../components/Banner';
import { Card } from '../components/Card';
import { StatusBadge } from '../components/StatusBadge';
import { WorkflowV2Status } from '../components/WorkflowV2Status';

const TRACK_ORDER: readonly EdlTrack[] = EDL_TRACKS;

const TRACK_COLORS: Record<EdlTrack, string> = {
  video: 'border-sky-500/40 bg-sky-500/15 text-sky-100',
  image: 'border-indigo-500/40 bg-indigo-500/15 text-indigo-100',
  voice: 'border-emerald-500/40 bg-emerald-500/15 text-emerald-100',
  music: 'border-amber-500/40 bg-amber-500/15 text-amber-100',
  sfx: 'border-rose-500/40 bg-rose-500/15 text-rose-100',
  text: 'border-slate-500/50 bg-slate-700/40 text-slate-100',
};

function trackIcon(track: EdlTrack) {
  switch (track) {
    case 'video':
      return Film;
    case 'image':
      return ImageIcon;
    case 'voice':
      return Mic;
    case 'music':
      return Music;
    case 'sfx':
      return Volume2;
    case 'text':
      return Type;
  }
}

function expectedMediaKindForTrack(track: EdlTrack): MediaAssetKind | undefined {
  if (track === 'video') return 'video';
  if (track === 'image') return 'image';
  if (track === 'voice' || track === 'music' || track === 'sfx') return 'audio';
  return undefined;
}

function formatTimecode(sec: number): string {
  const safe = Math.max(0, Number.isFinite(sec) ? sec : 0);
  const mins = Math.floor(safe / 60);
  const rem = safe - mins * 60;
  return `${String(mins).padStart(2, '0')}:${rem.toFixed(1).padStart(4, '0')}`;
}

function isKnowledgeStale(verifiedAt: string): boolean {
  const parsed = Date.parse(`${verifiedAt}T00:00:00Z`);
  if (!Number.isFinite(parsed)) return false;
  const ageDays = (Date.now() - parsed) / (1000 * 60 * 60 * 24);
  return ageDays > KNOWLEDGE_STALE_DAYS;
}

function wrapCanvasText(
  ctx: CanvasRenderingContext2D,
  text: string,
  maxWidth: number
): string[] {
  const words = text.trim().split(/\s+/).filter(Boolean);
  if (words.length === 0) return [];
  const lines: string[] = [];
  let current = words[0];
  for (let i = 1; i < words.length; i++) {
    const test = `${current} ${words[i]}`;
    if (ctx.measureText(test).width <= maxWidth) {
      current = test;
    } else {
      lines.push(current);
      current = words[i];
    }
  }
  lines.push(current);
  return lines.slice(0, 4);
}

const AUDIO_MIXER_TRACKS = ['video', 'voice', 'music', 'sfx'] as const;
type AudioMixerTrack = (typeof AUDIO_MIXER_TRACKS)[number];

function base64ToBlob(base64: string, mimeType: string): Blob {
  const binary = atob(base64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i += 1) {
    bytes[i] = binary.charCodeAt(i);
  }
  return new Blob([bytes], { type: mimeType });
}

function hexToRgba(hex: string | undefined, alpha: number): string {
  const clean = (hex && /^#[0-9A-Fa-f]{6}$/.test(hex) ? hex : '#020617').slice(1);
  const r = Number.parseInt(clean.slice(0, 2), 16);
  const g = Number.parseInt(clean.slice(2, 4), 16);
  const b = Number.parseInt(clean.slice(4, 6), 16);
  const safeAlpha = Math.max(0, Math.min(1, Number.isFinite(alpha) ? alpha : 0.72));
  return `rgba(${r}, ${g}, ${b}, ${safeAlpha})`;
}

function computeEffectiveAudioVolume(
  edl: EdlProject,
  clip: EdlClip,
  localOffsetSec: number
): { volume: number; muted: boolean } {
  const trackKey = (
    clip.track === 'video' || clip.track === 'voice' || clip.track === 'music' || clip.track === 'sfx'
      ? clip.track
      : 'voice'
  ) as AudioMixerTrack;
  const trackLevel = edl.trackAudio?.[trackKey] ?? DEFAULT_TRACK_AUDIO[trackKey];
  const clipAudio = clip.audio ?? DEFAULT_CLIP_AUDIO;

  if (trackLevel.muted || clipAudio.muted) {
    return { volume: 0, muted: true };
  }

  let fadeFactor = 1;
  if (clipAudio.fadeInSec > 0 && localOffsetSec < clipAudio.fadeInSec) {
    fadeFactor = Math.min(fadeFactor, Math.max(0, localOffsetSec / clipAudio.fadeInSec));
  }
  const remainingSec = Math.max(0, clip.durationSec - localOffsetSec);
  if (clipAudio.fadeOutSec > 0 && remainingSec < clipAudio.fadeOutSec) {
    fadeFactor = Math.min(fadeFactor, Math.max(0, remainingSec / clipAudio.fadeOutSec));
  }

  const combined = Math.max(0, Math.min(1, trackLevel.volume * clipAudio.volume * fadeFactor));
  return { volume: combined, muted: combined === 0 };
}

function downloadBlobFile(filename: string, blob: Blob): void {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

function downloadTextFile(
  filename: string,
  content: string,
  mimeType = 'text/plain;charset=utf-8'
): void {
  const blob = new Blob([content], { type: mimeType });
  downloadBlobFile(filename, blob);
}

export interface RakitVideoProps {
  renderRunner?: RenderRunnerFn;
}

export const RakitVideo: React.FC<RakitVideoProps> = ({ renderRunner }) => {
  const { state, dispatch } = useStore();

  const [selectedHistoryId, setSelectedHistoryId] = useState<string>(
    () => state.history[0]?.id ?? ''
  );

  const [activeEdl, setActiveEdl] = useState<EdlProject | null>(() => {
    const savedTimeline = loadTimelineState();
    if (savedTimeline.activeProjectId && savedTimeline.projects[savedTimeline.activeProjectId]) {
      return savedTimeline.projects[savedTimeline.activeProjectId];
    }
    return null;
  });

  const [selectedClipId, setSelectedClipId] = useState<string>('');
  const [statusMessage, setStatusMessage] = useState<string | null>(null);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);

  // IndexedDB assets for activeEdl.projectId
  const [projectAssets, setProjectAssets] = useState<MediaAssetMeta[]>([]);
  const [assetUrls, setAssetUrls] = useState<Record<string, string>>({});
  const assetUrlsRef = useRef<Record<string, string>>({});
  const [assetsLoading, setAssetsLoading] = useState(false);

  // Preview playback state
  const [playheadSec, setPlayheadSec] = useState(0);
  const [isPlaying, setIsPlaying] = useState(false);

  // New clip form state
  const [newTrack, setNewTrack] = useState<EdlTrack>('video');
  const [newStartSec, setNewStartSec] = useState('0');
  const [newDurationSec, setNewDurationSec] = useState('4');
  const [newLabel, setNewLabel] = useState('');
  const [newAssetSource, setNewAssetSource] = useState('');
  const [newTextContent, setNewTextContent] = useState('');
  const [newTextPosition, setNewTextPosition] = useState<EdlTextPosition>('bottom');

  // Tahap 2: TTS generation, music rotation & subtitle preview state
  const [ttsGeneratingClipId, setTtsGeneratingClipId] = useState<string | null>(null);
  const [ttsBatchGenerating, setTtsBatchGenerating] = useState(false);
  const [showSubtitlesInPreview, setShowSubtitlesInPreview] = useState(true);
  const [subtitleFormatTab, setSubtitleFormatTab] = useState<'srt' | 'ass'>('srt');
  const [musicRotationIndex, setMusicRotationIndex] = useState(0);
  const [selectedMusicTrackId, setSelectedMusicTrackId] = useState<string>(() => {
    const initial = selectRotatedMusicTrack(YOUTUBE_AUDIO_LIBRARY_TRACKS, { rotationIndex: 0 });
    return initial?.id ?? '';
  });

  // Tahap 3: FFmpeg WASM lazy render, output validation, QC & Export Center state
  const [renderTier, setRenderTier] = useState<EdlRenderResolutionTier>('720p');
  const [isRendering, setIsRendering] = useState(false);
  const [renderProgress, setRenderProgress] = useState<RenderProgressInfo>({
    percent: 0,
    step: '',
  });
  const [renderError, setRenderError] = useState<string | null>(null);
  const [renderedVideo, setRenderedVideo] = useState<
    (RenderSuccessResult & { objectUrl: string }) | null
  >(null);
  const [qcReport, setQcReport] = useState<QcReport | null>(null);
  const [renderStale, setRenderStale] = useState(false);
  const renderedUrlRef = useRef<string | null>(null);
  const renderAbortRef = useRef<AbortController | null>(null);

  // Canvas & media element refs for browser composition preview
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const audioRefs = useRef<Record<string, HTMLAudioElement | null>>({});
  const imageCacheRef = useRef<Record<string, HTMLImageElement>>({});
  const isMountedRef = useRef(true);

  useEffect(() => {
    isMountedRef.current = true;
    return () => {
      isMountedRef.current = false;
      renderAbortRef.current?.abort();
    };
  }, []);

  // Sync selectedHistoryId when history changes
  useEffect(() => {
    if (!selectedHistoryId && state.history.length > 0) {
      setSelectedHistoryId(state.history[0].id);
    }
  }, [state.history, selectedHistoryId]);

  // Revoke all Object URLs on unmount
  useEffect(() => {
    return () => {
      for (const url of Object.values(assetUrlsRef.current)) {
        revokeAssetObjectUrl(url);
      }
      assetUrlsRef.current = {};
      if (renderedUrlRef.current) {
        revokeAssetObjectUrl(renderedUrlRef.current);
        renderedUrlRef.current = null;
      }
    };
  }, []);

  // Load IndexedDB assets whenever activeEdl.projectId changes
  const refreshProjectAssets = useCallback(async (projectId: string) => {
    if (!projectId || typeof indexedDB === 'undefined') {
      if (isMountedRef.current) {
        setProjectAssets([]);
        setAssetsLoading(false);
      }
      return;
    }
    setAssetsLoading(true);
    try {
      const records = await listAssetsForProject(projectId);
      if (!isMountedRef.current) return;
      const nextUrls: Record<string, string> = {};
      const metas: MediaAssetMeta[] = [];
      for (const rec of records) {
        metas.push(toAssetMeta(rec));
        nextUrls[rec.id] = createAssetObjectUrl(rec.blob);
      }
      for (const oldUrl of Object.values(assetUrlsRef.current)) {
        revokeAssetObjectUrl(oldUrl);
      }
      assetUrlsRef.current = nextUrls;
      setAssetUrls(nextUrls);
      setProjectAssets(metas);
    } catch (err) {
      if (!isMountedRef.current) return;
      setErrorMessage(
        err instanceof Error
          ? err.message
          : 'IndexedDB tidak dapat diakses untuk memuat aset media.'
      );
    } finally {
      if (isMountedRef.current) {
        setAssetsLoading(false);
      }
    }
  }, []);

  useEffect(() => {
    if (activeEdl?.projectId) {
      void refreshProjectAssets(activeEdl.projectId);
    } else {
      setProjectAssets([]);
    }
  }, [activeEdl?.projectId, refreshProjectAssets]);

  const commitEdl = useCallback((nextEdl: EdlProject, notice?: string) => {
    upsertEdlInTimelineState(nextEdl);
    setActiveEdl(nextEdl);
    setErrorMessage(null);
    setRenderStale((prev) => prev || Boolean(renderedUrlRef.current));
    if (notice) setStatusMessage(notice);
  }, []);

  const handleImportSelectedHistory = () => {
    const entry = state.history.find((h) => h.id === selectedHistoryId);
    if (!entry) {
      setErrorMessage('Pilih satu entri riwayat Studio Video terlebih dahulu.');
      return;
    }
    try {
      const imported = importHistoryToEdl(entry, {
        knowledge: state.knowledge,
        modelConfigs: state.modelConfigs,
      });
      setIsPlaying(false);
      setPlayheadSec(0);
      setSelectedClipId(imported.clips[0]?.id ?? '');
      commitEdl(
        imported,
        `Berhasil mengimpor "${imported.title}" menjadi EDL (${imported.clips.length} klip).`
      );
    } catch (err) {
      setErrorMessage(err instanceof Error ? err.message : 'Gagal mengimpor entri riwayat ke EDL.');
    }
  };

  const handleCreateBlankEdl = () => {
    const blank = createEmptyEdl({
      projectId: `edl_manual_${Date.now()}`,
      title: `Proyek Rakit Video (${state.profile.niche})`,
      targetPlatform: state.profile.platform,
      voiceDirection: '',
      voiceType: state.profile.voiceType,
      knowledge: state.knowledge,
      modelConfigs: state.modelConfigs,
    });
    setIsPlaying(false);
    setPlayheadSec(0);
    setSelectedClipId('');
    commitEdl(blank, 'Proyek EDL baru dibuat dari Profil Channel aktif.');
  };

  const handleSelectSavedOrHistoryEdl = (historyId: string) => {
    setSelectedHistoryId(historyId);
    const savedTimeline = loadTimelineState();
    const savedForHistory = savedTimeline.projects[`edl_${historyId}`];
    if (savedForHistory) {
      setIsPlaying(false);
      setPlayheadSec(0);
      setActiveEdl(savedForHistory);
      setSelectedClipId(savedForHistory.clips[0]?.id ?? '');
      setStatusMessage(`Memuat EDL tersimpan untuk "${savedForHistory.title}".`);
      setErrorMessage(null);
    }
  };

  const selectedClip = useMemo(
    () => activeEdl?.clips.find((c) => c.id === selectedClipId) ?? null,
    [activeEdl, selectedClipId]
  );

  // Asset requirement clips per shot / media slot
  const assetRequirementClips = useMemo(() => {
    if (!activeEdl) return [];
    return activeEdl.clips.filter(
      (c) =>
        c.track === 'video' ||
        c.track === 'image' ||
        c.track === 'music' ||
        c.track === 'sfx' ||
        c.track === 'voice'
    );
  }, [activeEdl]);

  const applicableKnowledge = useMemo(() => {
    const platform = activeEdl?.targetPlatform ?? state.profile.platform;
    if (activeEdl && activeEdl.knowledgeRefs.length > 0) {
      return activeEdl.knowledgeRefs;
    }
    return toEdlKnowledgeRefs(selectApplicableKnowledgeBlocks(state.knowledge, platform), platform);
  }, [activeEdl, state.knowledge, state.profile.platform]);

  const activeModelAttributions = useMemo(() => {
    if (activeEdl && activeEdl.modelRefs.length > 0) {
      return activeEdl.modelRefs;
    }
    return state.modelConfigs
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
        source: 'model_settings' as const,
      }));
  }, [activeEdl, state.modelConfigs]);

  const handleUploadAssetForClip = async (clip: EdlClip, file: File | null) => {
    if (!file || !activeEdl) return;
    try {
      const expected = expectedMediaKindForTrack(clip.track);
      const saved = await saveAsset({
        projectId: activeEdl.projectId,
        clipId: clip.id,
        file,
        expectedKind: expected,
      });
      await refreshProjectAssets(activeEdl.projectId);
      const updated = updateClip(activeEdl, clip.id, {
        sourceType: 'asset',
        assetId: saved.id,
      });
      commitEdl(updated, `Aset "${saved.name}" disimpan ke IndexedDB & ditautkan ke ${clip.label || clip.id}.`);
    } catch (err) {
      setErrorMessage(err instanceof Error ? err.message : 'Gagal mengunggah aset ke IndexedDB.');
    }
  };

  const handleAssignExistingAsset = (clipId: string, assetId: string) => {
    if (!activeEdl) return;
    try {
      const clip = activeEdl.clips.find((c) => c.id === clipId);
      if (!clip) return;
      const updated = updateClip(activeEdl, clipId, {
        assetId: assetId || undefined,
        sourceType: clip.track === 'voice' && !assetId ? 'text' : clip.track === 'text' ? 'text' : 'asset',
      });
      commitEdl(
        updated,
        assetId ? 'Aset IndexedDB ditautkan ke klip.' : 'Tautan aset pada klip dilepas.'
      );
    } catch (err) {
      setErrorMessage(err instanceof Error ? err.message : 'Gagal menautkan aset ke klip.');
    }
  };

  const handleDeleteStoredAsset = async (assetId: string) => {
    if (!activeEdl) return;
    try {
      await deleteAsset(assetId);
      let nextEdl = activeEdl;
      for (const clip of activeEdl.clips) {
        if (clip.assetId === assetId) {
          nextEdl = updateClip(nextEdl, clip.id, {
            assetId: undefined,
            sourceType: clip.track === 'voice' ? 'text' : clip.sourceType,
          });
        }
      }
      await refreshProjectAssets(activeEdl.projectId);
      commitEdl(nextEdl, 'Aset media dihapus dari IndexedDB.');
    } catch (err) {
      setErrorMessage(err instanceof Error ? err.message : 'Gagal menghapus aset dari IndexedDB.');
    }
  };

  const activeTtsConfig = state.ttsConfig ?? DEFAULT_TTS_CONFIG;

  const generateAndAttachTtsForClip = async (
    baseEdl: EdlProject,
    clip: EdlClip
  ): Promise<EdlProject> => {
    const providerId = activeTtsConfig.providerId;
    if (providerId !== 'openrouter' && providerId !== 'mock' && providerId !== 'elevenlabs') {
      throw new Error(
        'Pembuatan suara narasi TTS hanya mendukung OpenRouter, ElevenLabs, atau Mock (Simulasi). Ubah provider TTS di Pengaturan Model.'
      );
    }

    const text = clip.text?.trim();
    if (!text) {
      throw new Error(`Klip voice "${clip.label || clip.id}" belum memiliki teks narasi.`);
    }

    const cleanBaseLabel = (clip.label || clip.id)
      .replace(/^\[SIMULASI MOCK\]\s*/i, '')
      .trim();

    if (providerId === 'mock') {
      const initialTimestamps =
        clip.sentenceTimestamps && clip.sentenceTimestamps.length > 0
          ? clip.sentenceTimestamps
          : computeSentenceTimestamps(text, clip.startSec, clip.durationSec);
      const timestampTotalSec = initialTimestamps.reduce(
        (sum, st) => sum + Math.max(0, st.durationSec),
        0
      );
      const estimatedDurationSec = roundSec(
        Math.max(0.2, timestampTotalSec > 0 ? timestampTotalSec : clip.durationSec)
      );

      const audioBlob = createSilentWavBlob(estimatedDurationSec);
      const measuredDurationSec = await decodeAudioDurationSec(audioBlob);
      const effectiveDurationSec = measuredDurationSec ?? estimatedDurationSec;
      const sentenceTimestamps = computeSentenceTimestamps(
        text,
        clip.startSec,
        effectiveDurationSec
      );

      const saved = await saveAsset({
        projectId: baseEdl.projectId,
        clipId: clip.id,
        file: audioBlob,
        name: `[SIMULASI MOCK] tts-${clip.id}.wav`,
        expectedKind: 'audio',
      });

      const mockLabel = `[SIMULASI MOCK] ${cleanBaseLabel || clip.id}`.slice(0, 200);
      const withClipAsset = updateClip(baseEdl, clip.id, {
        sourceType: 'asset',
        assetId: saved.id,
        label: mockLabel,
        assetSource: '[SIMULASI MOCK] Audio placeholder sunyi lokal — bukan suara narasi asli',
        isMockTts: true,
        sentenceTimestamps,
        sentenceTimestampEstimated: true,
        ...(measuredDurationSec !== null ? { ttsMeasuredDurationSec: measuredDurationSec } : {}),
      });

      const resyncedEdl = resyncEdlAfterVoiceDurationUpdate(
        withClipAsset,
        clip.id,
        effectiveDurationSec,
        measuredDurationSec
      );

      return setEdlTtsAttribution(resyncedEdl, {
        providerId: 'mock',
        model: DEFAULT_MOCK_MODEL,
        voice: activeTtsConfig.voice.trim() || 'alloy',
      });
    }

    let res;
    if (providerId === 'elevenlabs') {
      const voiceId = activeTtsConfig.voice.trim();
      if (!voiceId) {
        throw new Error(
          'Voice ID ElevenLabs belum diisi di Pengaturan Model. Isi Voice ID terlebih dahulu sebelum membuat suara narasi.'
        );
      }
      const modelId = activeTtsConfig.model.trim() || DEFAULT_ELEVENLABS_MODEL;
      res = await generateTts({
        providerId: 'elevenlabs',
        model: modelId,
        text,
        voice: voiceId,
        format: 'mp3',
      });
    } else {
      const model = activeTtsConfig.model.trim();
      if (!model) {
        throw new Error(
          'Model TTS OpenRouter belum diatur di Pengaturan Model. Pilih atau isi ID model TTS terlebih dahulu sebelum membuat suara narasi.'
        );
      }

      res = await generateTts({
        providerId: 'openrouter',
        model,
        text,
        voice: activeTtsConfig.voice.trim() || 'alloy',
        instructions: clip.voiceDirection || baseEdl.voiceTrack.direction || undefined,
        format: activeTtsConfig.format === 'wav' ? 'wav' : 'mp3',
      });
    }

    if (!res.audioBase64) {
      throw new Error('Server tidak mengembalikan data audio TTS.');
    }

    const audioBlob = base64ToBlob(res.audioBase64, res.mimeType);
    const measuredDurationSec = await decodeAudioDurationSec(audioBlob);
    const effectiveDurationSec = measuredDurationSec ?? clip.durationSec;
    const sentenceTimestamps = computeSentenceTimestamps(text, clip.startSec, effectiveDurationSec);

    const saved = await saveAsset({
      projectId: baseEdl.projectId,
      clipId: clip.id,
      file: audioBlob,
      name: `tts-${clip.id}.${res.format}`,
      expectedKind: 'audio',
    });

    const withClipAsset = updateClip(baseEdl, clip.id, {
      sourceType: 'asset',
      assetId: saved.id,
      label: cleanBaseLabel || clip.id,
      assetSource: undefined,
      isMockTts: false,
      sentenceTimestamps,
      sentenceTimestampEstimated: true,
      ...(measuredDurationSec !== null ? { ttsMeasuredDurationSec: measuredDurationSec } : {}),
    });

    const resyncedEdl =
      measuredDurationSec !== null
        ? resyncEdlAfterVoiceDurationUpdate(
            withClipAsset,
            clip.id,
            measuredDurationSec,
            measuredDurationSec
          )
        : withClipAsset;

    return setEdlTtsAttribution(resyncedEdl, {
      providerId: res.providerId,
      model: res.model,
      voice: res.voice,
    });
  };

  const handleGenerateClipTts = async (clip: EdlClip) => {
    if (!activeEdl) return;
    setErrorMessage(null);
    setStatusMessage(null);
    setTtsGeneratingClipId(clip.id);
    try {
      const updated = await generateAndAttachTtsForClip(activeEdl, clip);
      await refreshProjectAssets(activeEdl.projectId);
      const isMock = activeTtsConfig.providerId === 'mock';
      const isElevenLabs = activeTtsConfig.providerId === 'elevenlabs';
      commitEdl(
        updated,
        isMock
          ? `Audio placeholder [SIMULASI MOCK] berhasil dibuat secara lokal (tanpa jaringan) untuk "${clip.label || clip.id}".`
          : isElevenLabs
          ? `Suara narasi TTS ElevenLabs berhasil dibuat dengan ${activeTtsConfig.model.trim() || DEFAULT_ELEVENLABS_MODEL} dan disimpan ke IndexedDB untuk "${clip.label || clip.id}".`
          : `Suara narasi TTS berhasil dibuat dengan ${activeTtsConfig.model.trim()} dan disimpan ke IndexedDB untuk "${clip.label || clip.id}".`
      );
    } catch (err) {
      setErrorMessage(
        err instanceof Error
          ? `Gagal membuat suara narasi TTS: ${err.message}`
          : 'Gagal membuat suara narasi TTS.'
      );
    } finally {
      if (isMountedRef.current) {
        setTtsGeneratingClipId(null);
      }
    }
  };

  const handleGenerateAllVoiceTts = async () => {
    if (!activeEdl) return;
    const voiceClips = activeEdl.clips.filter(
      (c) => c.track === 'voice' && Boolean(c.text?.trim())
    );
    if (voiceClips.length === 0) {
      setErrorMessage('Tidak ada klip voice dengan teks narasi pada EDL ini.');
      return;
    }

    setErrorMessage(null);
    setStatusMessage(null);
    setTtsBatchGenerating(true);
    let workingEdl = activeEdl;
    let generatedCount = 0;

    try {
      for (const clip of voiceClips) {
        setTtsGeneratingClipId(clip.id);
        workingEdl = await generateAndAttachTtsForClip(workingEdl, clip);
        generatedCount += 1;
      }
      await refreshProjectAssets(workingEdl.projectId);
      const isMock = activeTtsConfig.providerId === 'mock';
      const isElevenLabs = activeTtsConfig.providerId === 'elevenlabs';
      commitEdl(
        workingEdl,
        isMock
          ? `Berhasil membuat ${generatedCount} audio placeholder [SIMULASI MOCK] (tanpa jaringan) ke IndexedDB.`
          : isElevenLabs
          ? `Berhasil membuat ${generatedCount} audio narasi TTS ElevenLabs ke IndexedDB.`
          : `Berhasil membuat ${generatedCount} audio narasi TTS OpenRouter ke IndexedDB.`
      );
    } catch (err) {
      if (generatedCount > 0) {
        await refreshProjectAssets(workingEdl.projectId);
        upsertEdlInTimelineState(workingEdl);
        setActiveEdl(workingEdl);
      }
      setErrorMessage(
        err instanceof Error
          ? `Pembuatan TTS terhenti (${generatedCount}/${voiceClips.length} selesai): ${err.message}`
          : 'Gagal membuat suara narasi TTS.'
      );
    } finally {
      if (isMountedRef.current) {
        setTtsGeneratingClipId(null);
        setTtsBatchGenerating(false);
      }
    }
  };

  const handleTrackAudioChange = (
    track: AudioMixerTrack,
    patch: Partial<EdlTrackAudioLevel>
  ) => {
    if (!activeEdl) return;
    try {
      commitEdl(updateTrackAudio(activeEdl, track, patch));
    } catch (err) {
      setErrorMessage(
        err instanceof Error ? err.message : 'Gagal memperbarui level audio track.'
      );
    }
  };

  const handleAddLicensedMusicClip = () => {
    if (!activeEdl) return;
    const track =
      YOUTUBE_AUDIO_LIBRARY_TRACKS.find((t) => t.id === selectedMusicTrackId) ??
      selectRotatedMusicTrack(YOUTUBE_AUDIO_LIBRARY_TRACKS, {
        rotationIndex: musicRotationIndex,
      });
    if (!track) {
      setErrorMessage('Daftar lagu YouTube Audio Library belum tersedia di src/config/musicLibrary.ts.');
      return;
    }

    try {
      const targetDuration = Math.max(1, activeEdl.totalDurationSec || 10);
      const nextEdl = addClip(activeEdl, {
        track: 'music',
        startSec: 0,
        durationSec: targetDuration,
        sourceType: 'asset',
        label: `Musik: ${track.title}`,
        assetSource: formatMusicLicenseAssetSource(track),
        audio: {
          ...DEFAULT_CLIP_AUDIO,
          volume: 0.35,
          fadeInSec: 0.5,
          fadeOutSec: 1.0,
        },
      });
      const nextRotation = musicRotationIndex + 1;
      setMusicRotationIndex(nextRotation);
      const nextSuggested = selectRotatedMusicTrack(YOUTUBE_AUDIO_LIBRARY_TRACKS, {
        lastTrackId: track.id,
        rotationIndex: nextRotation,
      });
      if (nextSuggested) {
        setSelectedMusicTrackId(nextSuggested.id);
      }
      commitEdl(
        nextEdl,
        `Klip musik "${track.title}" beserta bukti lisensi YouTube Audio Library ditambahkan. Unggah file audio hasil unduhan manual ke IndexedDB.`
      );
    } catch (err) {
      setErrorMessage(err instanceof Error ? err.message : 'Gagal menambahkan klip musik.');
    }
  };

  const patchSelectedClipMotion = (clip: EdlClip, patch: Partial<EdlClipMotion>) => {
    if (!activeEdl) return;
    try {
      const next: EdlClipMotion = {
        ...(clip.motion ?? DEFAULT_CLIP_MOTION),
        ...patch,
      };
      commitEdl(updateClip(activeEdl, clip.id, { motion: next }));
    } catch (err) {
      setErrorMessage(err instanceof Error ? err.message : 'Gagal memperbarui motion klip.');
    }
  };

  const patchSelectedClipColorGrading = (
    clip: EdlClip,
    patch: Partial<EdlClipColorGrading>
  ) => {
    if (!activeEdl) return;
    try {
      const next: EdlClipColorGrading = {
        ...(clip.colorGrading ?? DEFAULT_CLIP_COLOR_GRADING),
        ...patch,
      };
      commitEdl(updateClip(activeEdl, clip.id, { colorGrading: next }));
    } catch (err) {
      setErrorMessage(err instanceof Error ? err.message : 'Gagal memperbarui grading warna.');
    }
  };

  const patchSelectedClipTextStyle = (
    clip: EdlClip,
    patch: Partial<EdlClipTextStyle>
  ) => {
    if (!activeEdl) return;
    try {
      const next: EdlClipTextStyle = {
        ...(clip.textStyle ?? DEFAULT_CLIP_TEXT_STYLE),
        ...patch,
      };
      commitEdl(updateClip(activeEdl, clip.id, { textStyle: next }));
    } catch (err) {
      setErrorMessage(err instanceof Error ? err.message : 'Gagal memperbarui gaya teks.');
    }
  };

  const patchSelectedClipAudio = (clip: EdlClip, patch: Partial<EdlClipAudio>) => {
    if (!activeEdl) return;
    try {
      const next: EdlClipAudio = {
        ...(clip.audio ?? DEFAULT_CLIP_AUDIO),
        ...patch,
      };
      commitEdl(updateClip(activeEdl, clip.id, { audio: next }));
    } catch (err) {
      setErrorMessage(err instanceof Error ? err.message : 'Gagal memperbarui audio klip.');
    }
  };

  // Timeline CRUD handlers
  const handleAddClip = (e: React.FormEvent) => {
    e.preventDefault();
    if (!activeEdl) return;
    try {
      const startSec = Number.parseFloat(newStartSec);
      const durationSec = Number.parseFloat(newDurationSec);
      const updated = addClip(activeEdl, {
        track: newTrack,
        startSec,
        durationSec,
        label: newLabel.trim() || undefined,
        assetSource: newTrack === 'text' ? undefined : newAssetSource.trim() || 'Kebutuhan aset baru',
        text:
          newTrack === 'text' || newTrack === 'voice'
            ? newTextContent.trim() || newLabel.trim() || 'Teks baru'
            : undefined,
        textPosition: newTrack === 'text' ? newTextPosition : undefined,
      });
      const added = updated.clips[updated.clips.length - 1];
      setSelectedClipId(added.id);
      setNewLabel('');
      setNewAssetSource('');
      setNewTextContent('');
      commitEdl(updated, `Klip baru ditambahkan ke track ${label(newTrack)}.`);
    } catch (err) {
      setErrorMessage(err instanceof Error ? err.message : 'Gagal menambah klip.');
    }
  };

  const handleMoveClip = (clipId: string, targetStartSec: number) => {
    if (!activeEdl) return;
    try {
      const updated = moveClip(activeEdl, clipId, Math.max(0, targetStartSec));
      commitEdl(updated);
    } catch (err) {
      setErrorMessage(err instanceof Error ? err.message : 'Gagal memindahkan klip.');
    }
  };

  const handleTrimClip = (clipId: string, params: { startDeltaSec?: number; endDeltaSec?: number }) => {
    if (!activeEdl) return;
    try {
      const updated = trimClip(activeEdl, clipId, params);
      commitEdl(updated);
    } catch (err) {
      setErrorMessage(err instanceof Error ? err.message : 'Gagal melakukan trim klip.');
    }
  };

  const handleDurationChange = (clipId: string, durationSec: number) => {
    if (!activeEdl) return;
    try {
      const updated = updateClipDuration(activeEdl, clipId, durationSec);
      commitEdl(updated);
    } catch (err) {
      setErrorMessage(err instanceof Error ? err.message : 'Gagal mengubah durasi klip.');
    }
  };

  const handleLayerChange = (clipId: string, layer: number) => {
    if (!activeEdl) return;
    try {
      const updated = setClipLayer(activeEdl, clipId, layer);
      commitEdl(updated);
    } catch (err) {
      setErrorMessage(err instanceof Error ? err.message : 'Gagal mengatur layer klip.');
    }
  };

  const handleReorder = (clipId: string, direction: 'up' | 'down' | 'front' | 'back') => {
    if (!activeEdl) return;
    try {
      const updated = reorderClip(activeEdl, clipId, direction);
      commitEdl(updated);
    } catch (err) {
      setErrorMessage(err instanceof Error ? err.message : 'Gagal mengatur urutan klip.');
    }
  };

  const handleRemoveClip = (clipId: string) => {
    if (!activeEdl) return;
    try {
      const updated = removeClip(activeEdl, clipId);
      if (selectedClipId === clipId) {
        setSelectedClipId(updated.clips[0]?.id ?? '');
      }
      commitEdl(updated, 'Klip dihapus dari timeline EDL.');
    } catch (err) {
      setErrorMessage(err instanceof Error ? err.message : 'Gagal menghapus klip.');
    }
  };

  // Active clips at current playheadSec
  const activeClipsAtPlayhead = useMemo(() => {
    if (!activeEdl) return [];
    return activeEdl.clips
      .filter((c) => playheadSec >= c.startSec && playheadSec < c.startSec + c.durationSec)
      .sort((a, b) => a.layer - b.layer);
  }, [activeEdl, playheadSec]);

  const activeVisualClip = useMemo(() => {
    const visuals = activeClipsAtPlayhead.filter(
      (c) => c.track === 'video' || c.track === 'image'
    );
    return visuals.length > 0 ? visuals[visuals.length - 1] : null;
  }, [activeClipsAtPlayhead]);

  const activeTextClips = useMemo(
    () => activeClipsAtPlayhead.filter((c) => c.track === 'text'),
    [activeClipsAtPlayhead]
  );

  const activeVoiceClips = useMemo(
    () => activeClipsAtPlayhead.filter((c) => c.track === 'voice'),
    [activeClipsAtPlayhead]
  );

  const activeAudioClips = useMemo(
    () =>
      activeClipsAtPlayhead.filter(
        (c) =>
          (c.track === 'voice' || c.track === 'music' || c.track === 'sfx') &&
          Boolean(c.assetId && assetUrls[c.assetId])
      ),
    [activeClipsAtPlayhead, assetUrls]
  );

  const activeVideoAssetUrl =
    activeVisualClip?.track === 'video' && activeVisualClip.assetId
      ? assetUrls[activeVisualClip.assetId]
      : undefined;

  // Playback timer loop
  useEffect(() => {
    if (!isPlaying || !activeEdl) return;
    const total = activeEdl.totalDurationSec;
    if (total <= 0) {
      setIsPlaying(false);
      return;
    }

    let lastTs = performance.now();
    let rafId = 0;

    const tick = (now: number) => {
      const dt = (now - lastTs) / 1000;
      lastTs = now;
      setPlayheadSec((prev) => {
        const next = prev + dt;
        if (next >= total) {
          setIsPlaying(false);
          return 0;
        }
        return next;
      });
      rafId = requestAnimationFrame(tick);
    };

    rafId = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(rafId);
  }, [isPlaying, activeEdl]);

  // Sync <video> element with playhead and audio level
  useEffect(() => {
    const vid = videoRef.current;
    if (!vid) return;
    if (!activeVideoAssetUrl || !activeVisualClip || !activeEdl) {
      if (!vid.paused) {
        vid.pause();
      }
      if (vid.getAttribute('src')) {
        vid.removeAttribute('src');
        vid.load();
      }
      return;
    }

    if (vid.getAttribute('src') !== activeVideoAssetUrl) {
      vid.src = activeVideoAssetUrl;
    }
    const targetOffset = Math.max(0, playheadSec - activeVisualClip.startSec);
    const volInfo = computeEffectiveAudioVolume(activeEdl, activeVisualClip, targetOffset);
    vid.volume = volInfo.volume;
    vid.muted = volInfo.muted;

    if (Math.abs(vid.currentTime - targetOffset) > 0.35) {
      try {
        vid.currentTime = targetOffset;
      } catch {
        // Abaikan jika metadata video belum siap
      }
    }
    if (isPlaying) {
      void vid.play().catch(() => {});
    } else if (!vid.paused) {
      vid.pause();
    }
  }, [activeEdl, activeVideoAssetUrl, activeVisualClip, playheadSec, isPlaying]);

  // Sync <audio> elements with playhead & track/clip volume envelope
  useEffect(() => {
    const activeIds = new Set(activeAudioClips.map((c) => c.id));
    for (const [clipId, el] of Object.entries(audioRefs.current)) {
      if (!el) continue;
      if (!activeIds.has(clipId) || !isPlaying || !activeEdl) {
        if (!el.paused) {
          el.pause();
        }
      } else {
        const clip = activeAudioClips.find((c) => c.id === clipId);
        if (clip) {
          const offset = Math.max(0, playheadSec - clip.startSec);
          const volInfo = computeEffectiveAudioVolume(activeEdl, clip, offset);
          el.volume = volInfo.volume;
          el.muted = volInfo.muted;
          if (Math.abs(el.currentTime - offset) > 0.35) {
            try {
              el.currentTime = offset;
            } catch {
              // Abaikan
            }
          }
          void el.play().catch(() => {});
        }
      }
    }
  }, [activeEdl, activeAudioClips, playheadSec, isPlaying]);

  // Draw browser composition preview onto <canvas>
  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas || !activeEdl) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    const w = canvas.width;
    const h = canvas.height;

    ctx.fillStyle = '#090d16';
    ctx.fillRect(0, 0, w, h);

    let drewVisual = false;

    const drawVisualWithMotionAndColor = (
      source: CanvasImageSource,
      srcWidth: number,
      srcHeight: number,
      clip: EdlClip
    ) => {
      const progress = Math.max(
        0,
        Math.min(1, (playheadSec - clip.startSec) / Math.max(clip.durationSec, 0.1))
      );
      const motion = clip.motion ?? DEFAULT_CLIP_MOTION;
      const intensity = motion.intensity ?? 0.25;

      let zoom = 1;
      let panX = 0;
      if (motion.preset === 'zoom_in') {
        zoom = 1 + intensity * 0.45 * progress;
      } else if (motion.preset === 'zoom_out') {
        zoom = 1 + intensity * 0.45 * (1 - progress);
      } else if (motion.preset === 'pan_left') {
        zoom = 1 + intensity * 0.35;
        panX = (0.5 - progress) * intensity * w * 0.35;
      } else if (motion.preset === 'pan_right') {
        zoom = 1 + intensity * 0.35;
        panX = (progress - 0.5) * intensity * w * 0.35;
      }

      const baseScale = Math.max(w / srcWidth, h / srcHeight) * zoom;
      const dw = srcWidth * baseScale;
      const dh = srcHeight * baseScale;
      const dx = (w - dw) / 2 + panX;
      const dy = (h - dh) / 2;

      ctx.save();
      if ('filter' in ctx) {
        ctx.filter = resolveColorGradingFilter(clip.colorGrading);
      }
      ctx.drawImage(source, dx, dy, dw, dh);
      ctx.restore();
    };

    if (activeVisualClip?.track === 'video' && activeVideoAssetUrl && videoRef.current) {
      const vid = videoRef.current;
      if (vid.readyState >= 2 && vid.videoWidth > 0 && vid.videoHeight > 0) {
        drawVisualWithMotionAndColor(vid, vid.videoWidth, vid.videoHeight, activeVisualClip);
        drewVisual = true;
      }
    } else if (activeVisualClip?.track === 'image' && activeVisualClip.assetId) {
      const imgUrl = assetUrls[activeVisualClip.assetId];
      if (imgUrl) {
        let img = imageCacheRef.current[imgUrl];
        if (!img) {
          img = new Image();
          img.src = imgUrl;
          imageCacheRef.current[imgUrl] = img;
        }
        if (img.complete && img.naturalWidth > 0) {
          drawVisualWithMotionAndColor(img, img.naturalWidth, img.naturalHeight, activeVisualClip);
          drewVisual = true;
        }
      }
    }

    if (!drewVisual) {
      // Slate netral saat aset shot belum tersedia
      ctx.strokeStyle = 'rgba(148, 163, 184, 0.25)';
      ctx.lineWidth = 1;
      ctx.strokeRect(12, 12, w - 24, h - 24);

      ctx.fillStyle = '#94a3b8';
      ctx.font = '600 13px sans-serif';
      ctx.textAlign = 'center';
      if (activeVisualClip) {
        ctx.fillText(
          activeVisualClip.assetId ? 'Memuat aset media...' : 'Aset visual shot belum tersedia',
          w / 2,
          h / 2 - 18
        );
        ctx.fillStyle = '#e2e8f0';
        ctx.font = '500 12px sans-serif';
        const descLines = wrapCanvasText(
          ctx,
          activeVisualClip.label || activeVisualClip.assetSource || activeVisualClip.id,
          w - 48
        );
        descLines.forEach((line, idx) => {
          ctx.fillText(line, w / 2, h / 2 + 8 + idx * 18);
        });
      } else {
        ctx.fillText('Tidak ada klip visual aktif pada detik ini', w / 2, h / 2);
      }
    }

    // Draw active text overlay / subtitle clips when enabled
    if (showSubtitlesInPreview) {
      for (const tClip of activeTextClips) {
        const content = tClip.text?.trim();
        if (!content) continue;
        const style = tClip.textStyle ?? DEFAULT_CLIP_TEXT_STYLE;
        const fontWeightNum = style.fontWeight === 'normal' ? '400' : '700';
        const fontSize = Math.max(10, Math.min(40, style.fontSize ?? 16));
        const lineHeight = Math.round(fontSize * 1.35);

        ctx.font = `${fontWeightNum} ${fontSize}px sans-serif`;
        ctx.textAlign = 'center';
        const lines = wrapCanvasText(ctx, content, w - 44);
        const boxHeight = lines.length * lineHeight + 18;
        const pos = tClip.textPosition ?? 'bottom';
        const boxY =
          pos === 'top' ? 24 : pos === 'center' ? (h - boxHeight) / 2 : h - boxHeight - 28;

        ctx.fillStyle = hexToRgba(style.bgColor, style.bgOpacity ?? 0.72);
        ctx.fillRect(16, boxY, w - 32, boxHeight);

        lines.forEach((line, idx) => {
          const textY = boxY + 12 + fontSize + idx * lineHeight;
          if (style.outline) {
            ctx.lineWidth = 3;
            ctx.strokeStyle = '#020617';
            ctx.strokeText(line, w / 2, textY);
          }
          ctx.fillStyle = style.textColor || '#f8fafc';
          ctx.fillText(line, w / 2, textY);
        });
      }
    }
  }, [
    activeEdl,
    activeVisualClip,
    activeVideoAssetUrl,
    activeTextClips,
    assetUrls,
    playheadSec,
    showSubtitlesInPreview,
  ]);

  const activeAspectRatio: EdlAspectRatio = activeEdl
    ? activeEdl.outputAspectRatio ?? defaultAspectRatioForPlatform(activeEdl.targetPlatform)
    : defaultAspectRatioForPlatform(state.profile.platform);

  const renderTargetSpec = useMemo(
    () =>
      resolveTargetRenderDimensions(
        activeEdl?.targetPlatform ?? state.profile.platform,
        activeAspectRatio,
        renderTier
      ),
    [activeEdl?.targetPlatform, state.profile.platform, activeAspectRatio, renderTier]
  );

  const subtitleCues = useMemo(
    () => (activeEdl ? extractSubtitleCuesFromEdl(activeEdl) : []),
    [activeEdl]
  );

  const linkedHistoryEntry = useMemo(() => {
    if (!activeEdl) return state.history.find((h) => h.id === selectedHistoryId);
    return (
      state.history.find((h) => `edl_${h.id}` === activeEdl.projectId) ??
      state.history.find((h) => h.id === selectedHistoryId)
    );
  }, [activeEdl, state.history, selectedHistoryId]);

  const linkedScript = linkedHistoryEntry?.run.steps.scriptwriter.result?.output as
    | ScriptwriterOutput
    | undefined;
  const linkedPackaging = linkedHistoryEntry?.run.steps.packaging.result?.output as
    | PackagingOutput
    | undefined;

  const finalQaBlock = useMemo(
    () => evaluateFinalQaBlocking({ qcReport, edl: activeEdl }),
    [qcReport, activeEdl]
  );

  const shortsQaReport = useMemo(() => {
    if (!activeEdl) return null;
    return evaluateShortsQa({
      durationSec: renderedVideo?.probe.durationSec ?? activeEdl.totalDurationSec,
      aspectRatio: activeAspectRatio,
      width: renderedVideo?.probe.videoStream.width,
      height: renderedVideo?.probe.videoStream.height,
      subtitleCues,
      edl: activeEdl,
      script: linkedScript,
    });
  }, [activeEdl, renderedVideo, activeAspectRatio, subtitleCues, linkedScript]);

  const uploadMetadata = useMemo(() => {
    if (!activeEdl) return null;
    const activeTitle =
      linkedPackaging?.titles?.[linkedHistoryEntry?.selection.titleIndex ?? 0] ??
      activeEdl.title;
    return generateUploadMetadata({
      title: activeTitle,
      platform: activeEdl.targetPlatform,
      edl: activeEdl,
      script: linkedScript,
      packaging: linkedPackaging,
    });
  }, [activeEdl, linkedPackaging, linkedHistoryEntry, linkedScript]);

  const workflowAssetPresence = useMemo(
    () => deriveWorkflowAssetPresence(activeEdl, projectAssets),
    [activeEdl, projectAssets]
  );

  const workflowV2Steps = useMemo(
    () =>
      mapPipelineToWorkflowV2(
        linkedHistoryEntry?.run ?? state.activeRun,
        state.profile,
        Boolean(activeEdl),
        Boolean(renderedVideo),
        qcReport?.verdict ?? null,
        {
          hasFinalTitle: Boolean(linkedHistoryEntry),
          hasMetadata: Boolean(uploadMetadata),
          shortsQaStatus: shortsQaReport?.status ?? null,
          analyticsCount: state.analyticsEntries?.length ?? 0,
          hasTtsAssets: workflowAssetPresence.hasTtsAssets,
          hasMediaAssets: workflowAssetPresence.hasMediaAssets,
        }
      ),
    [
      linkedHistoryEntry,
      state.activeRun,
      state.profile,
      activeEdl,
      renderedVideo,
      qcReport?.verdict,
      uploadMetadata,
      shortsQaReport?.status,
      state.analyticsEntries,
      workflowAssetPresence,
    ]
  );

  const [copiedMetadataMsg, setCopiedMetadataMsg] = useState<string | null>(null);
  const handleCopyMetadataBlock = async (labelName: string, content: string) => {
    try {
      await navigator.clipboard.writeText(content);
      setCopiedMetadataMsg(`${labelName} disalin ke clipboard.`);
      setTimeout(() => setCopiedMetadataMsg(null), 2000);
    } catch {
      // Abaikan jika clipboard API tidak tersedia di headless test
    }
  };

  const srtContent = useMemo(() => generateSrt(subtitleCues), [subtitleCues]);
  const assContent = useMemo(
    () =>
      activeEdl
        ? generateAss(subtitleCues, {
            title: activeEdl.title,
            targetPlatform: activeEdl.targetPlatform,
            targetAspectRatio: activeAspectRatio,
          })
        : '',
    [activeEdl, subtitleCues, activeAspectRatio]
  );

  const handleDownloadSubtitle = (ext: 'srt' | 'ass') => {
    if (!activeEdl || subtitleCues.length === 0) return;
    const slug = activeEdl.projectId.replace(/[^a-zA-Z0-9_-]+/g, '_');
    const content = ext === 'srt' ? srtContent : assContent;
    downloadTextFile(`${slug}.${ext}`, content);
    setStatusMessage(`File subtitle ${ext.toUpperCase()} (${subtitleCues.length} segmen) diunduh.`);
  };

  const handleDownloadEdlJson = () => {
    if (!activeEdl) return;
    const slug = activeEdl.projectId.replace(/[^a-zA-Z0-9_-]+/g, '_');
    downloadTextFile(
      `${slug}.edl.json`,
      JSON.stringify(activeEdl, null, 2),
      'application/json;charset=utf-8'
    );
    setStatusMessage(`File EDL JSON (${activeEdl.clips.length} klip) diunduh.`);
  };

  const handleDownloadRenderedVideo = () => {
    if (!renderedVideo) return;
    downloadBlobFile(renderedVideo.fileName, renderedVideo.blob);
    setStatusMessage(
      `File video ${renderedVideo.fileName} (${formatBytes(renderedVideo.blob.size)}) diunduh.`
    );
  };

  const handleAspectRatioChange = (nextRatio: EdlAspectRatio) => {
    if (!activeEdl) return;
    try {
      commitEdl(
        setEdlOutputAspectRatio(activeEdl, nextRatio),
        `Format rasio output diubah menjadi ${nextRatio}.`
      );
    } catch (err) {
      setErrorMessage(err instanceof Error ? err.message : 'Gagal mengubah format rasio.');
    }
  };

  const handleToggleAiLabel = (confirmed: boolean) => {
    if (!activeEdl) return;
    commitEdl(
      { ...activeEdl, aiLabelConfirmed: confirmed, updatedAt: new Date().toISOString() },
      confirmed ? 'Konfirmasi Label AI dicatat.' : 'Konfirmasi Label AI dibatalkan.'
    );
  };

  const handleToggleContentPolicy = (confirmed: boolean) => {
    if (!activeEdl) return;
    commitEdl(
      { ...activeEdl, contentPolicyConfirmed: confirmed, updatedAt: new Date().toISOString() },
      confirmed ? 'Konfirmasi Kebijakan Konten AI dicatat.' : 'Konfirmasi Kebijakan Konten AI dibatalkan.'
    );
  };

  const clearPreviousRenderOutput = useCallback(() => {
    if (renderedUrlRef.current) {
      revokeAssetObjectUrl(renderedUrlRef.current);
      renderedUrlRef.current = null;
    }
    setRenderedVideo(null);
    setQcReport(null);
    setRenderStale(false);
  }, []);

  const handleStartRender = async () => {
    if (!activeEdl || isRendering) return;

    clearPreviousRenderOutput();
    setRenderError(null);
    setErrorMessage(null);
    setStatusMessage(null);
    setIsRendering(true);
    setRenderProgress({ percent: 2, step: 'Menyiapkan modul render FFmpeg WASM...' });

    const abortController = new AbortController();
    renderAbortRef.current = abortController;

    try {
      let runner: RenderRunnerFn;
      if (renderRunner) {
        runner = renderRunner;
      } else {
        const mod = await import('../../render/ffmpegRenderer');
        runner = mod.renderEdlInBrowser;
      }

      const res = await runner(
        {
          edl: activeEdl,
          aspectRatio: activeAspectRatio,
          tier: renderTier,
        },
        {
          signal: abortController.signal,
          onProgress: (info) => {
            if (isMountedRef.current) {
              setRenderProgress(info);
            }
          },
        }
      );

      if (!isMountedRef.current || abortController.signal.aborted) return;

      // Pertahanan berlapis: pastikan output ada & lolos validasi keras sebelum dianggap berhasil
      if (!(res.blob instanceof Blob) || res.blob.size <= 0) {
        throw new Error('File video hasil render tidak tersedia atau berukuran 0 byte.');
      }
      const verifiedValidation = validateRenderedOutput(res.probe, activeEdl, res.target);
      const verifiedQc = runRenderedVideoQc(res.probe, activeEdl, res.target, subtitleCues);

      if (!verifiedValidation.ok || verifiedQc.verdict === 'REJECT') {
        setQcReport(verifiedQc);
        const rejectReasons = verifiedQc.findings
          .filter((f) => f.severity === 'high')
          .map((f) => f.title)
          .join('; ');
        setRenderError(
          `Render ditolak oleh gerbang QC Final (Verdict: REJECT). Alasan: ${rejectReasons || verifiedValidation.errors.join(' ')}`
        );
        return;
      }

      const objectUrl = createAssetObjectUrl(res.blob);
      renderedUrlRef.current = objectUrl;
      setRenderedVideo({
        ...res,
        validation: verifiedValidation,
        qcReport: verifiedQc,
        objectUrl,
      });
      setQcReport(verifiedQc);
      setRenderStale(false);
      setRenderProgress({ percent: 100, step: 'Render & Quality Control selesai.' });
      setStatusMessage(
        `Video ${res.target.width}x${res.target.height} (${res.probe.durationSec.toFixed(
          1
        )}s) selesai dirender. Verdict QC: ${verifiedQc.verdict}.`
      );
    } catch (err) {
      if (!isMountedRef.current) return;
      const errObj = err as {
        name?: string;
        message?: string;
        qcReport?: QcReport;
      };
      if (errObj?.name === 'RenderCancelledError' || abortController.signal.aborted) {
        setRenderError('Render dibatalkan oleh pengguna. Tidak ada file output yang dihasilkan.');
      } else {
        if (errObj?.qcReport) {
          setQcReport(errObj.qcReport);
        }
        setRenderError(
          err instanceof Error
            ? err.message
            : 'Render video FFmpeg WASM gagal dijalankan.'
        );
      }
    } finally {
      if (renderAbortRef.current === abortController) {
        renderAbortRef.current = null;
      }
      if (isMountedRef.current) {
        setIsRendering(false);
      }
    }
  };

  const handleCancelRender = () => {
    renderAbortRef.current?.abort();
  };

  const handleApplyQcAutoFix = (finding: QcFinding) => {
    if (!activeEdl || !finding.autoFixable) return;
    try {
      const updated = applyQcAutoFixToEdl(
        activeEdl,
        finding,
        qcReport?.metrics.durationSec
      );
      commitEdl(
        updated,
        `Auto-Fix "${finding.title}" diterapkan ke EDL. Jalankan render ulang untuk memverifikasi ulang QC.`
      );
    } catch (err) {
      setErrorMessage(
        err instanceof Error ? err.message : 'Gagal menerapkan Auto-Fix QC ke EDL.'
      );
    }
  };

  const canvasDimensions =
    activeAspectRatio === '9:16'
      ? { width: 320, height: 568 }
      : activeAspectRatio === '1:1'
      ? { width: 420, height: 420 }
      : { width: 568, height: 320 };

  const totalSec = Math.max(activeEdl?.totalDurationSec ?? 0, 1);

  return (
    <div className="space-y-5">
      <ActiveChannelSummary currentPlatformOverride={activeEdl?.targetPlatform} />

      <Banner
        tone="info"
        title="Rakit Video — Komposisi, Render Browser FFmpeg WASM, QC & Export Center"
        message="Susun timeline multitrack, kelola aset IndexedDB dan narasi TTS OpenRouter, render video H.264/AAC (9:16, 16:9, 1:1) langsung di browser saat diperlukan, jalankan Quality Control otomatis, lalu unduh paket ekspor Anda."
      />

      {errorMessage && (
        <Banner
          tone="danger"
          title="Kendala Rakit Video"
          message={errorMessage}
          onDismiss={() => setErrorMessage(null)}
        />
      )}

      {statusMessage && (
        <Banner
          tone="info"
          title="Pembaruan EDL"
          message={statusMessage}
          onDismiss={() => setStatusMessage(null)}
        />
      )}

      {/* 1. Impor Riwayat ke EDL */}
      <Card
        title="1. Sumber Proyek & Impor Riwayat ke EDL"
        description="Pilih hasil paket dari Studio Video untuk dikonversi menjadi Editing Decision List (EDL), atau buat proyek EDL kosong sesuai Profil Channel aktif."
        headerAction={
          activeEdl && (
            <span className="text-xs font-mono tabular-nums text-slate-300">
              Total Durasi: {formatTimecode(activeEdl.totalDurationSec)} · {activeEdl.clips.length} klip
            </span>
          )
        }
      >
        {state.history.length === 0 ? (
          <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-slate-800 bg-slate-950/60 p-4 text-xs text-slate-300">
            <div className="space-y-1">
              <p className="font-medium text-slate-100">
                Riwayat paket Studio Video belum tersedia.
              </p>
              <p className="text-slate-400">
                Jalankan pipeline di Studio Video terlebih dahulu untuk mengimpor naskah, shot list, dan arahan suara otomatis ke EDL, atau mulai dari EDL kosong.
              </p>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                onClick={() => dispatch({ type: 'SET_SCREEN', screen: 'studio' })}
                className="rounded-lg border border-slate-700 bg-slate-900 px-3 py-2 text-xs font-medium text-slate-100 hover:bg-slate-800 whitespace-nowrap"
              >
                Buka Studio Video
              </button>
              <button
                type="button"
                onClick={handleCreateBlankEdl}
                className="rounded-lg bg-sky-500 px-3 py-2 text-xs font-semibold text-slate-950 hover:bg-sky-400 whitespace-nowrap"
              >
                Buat EDL Kosong
              </button>
            </div>
          </div>
        ) : (
          <div className="flex flex-col gap-3 md:flex-row md:items-end">
            <div className="flex-1 space-y-1.5">
              <label
                htmlFor="rakit-history-select"
                className="block text-xs font-medium text-slate-200"
              >
                Pilih Paket Riwayat Studio Video
              </label>
              <select
                id="rakit-history-select"
                value={selectedHistoryId}
                onChange={(e) => handleSelectSavedOrHistoryEdl(e.target.value)}
                className="w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-sm text-slate-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky-400"
              >
                {state.history.map((entry) => {
                  const isMock = entry.run.steps.scriptwriter.result?.isMock;
                  const prefix = isMock && !entry.input.topic.includes('[SIMULASI MOCK]') ? '[SIMULASI MOCK] ' : '';
                  return (
                    <option key={entry.id} value={entry.id}>
                      {prefix}{entry.input.topic.slice(0, 70)} — {label(entry.input.targetPlatform)} ({entry.createdAt.slice(0, 10)})
                    </option>
                  );
                })}
              </select>
            </div>
            <div className="flex flex-wrap items-center gap-2 shrink-0">
              <button
                type="button"
                onClick={handleImportSelectedHistory}
                className="inline-flex items-center gap-1.5 rounded-lg bg-sky-500 px-4 py-2 text-xs font-semibold text-slate-950 hover:bg-sky-400 whitespace-nowrap focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky-300"
              >
                <Sparkles className="h-3.5 w-3.5" aria-hidden="true" />
                <span>Impor Paket ke EDL</span>
              </button>
              <button
                type="button"
                onClick={handleCreateBlankEdl}
                className="inline-flex items-center gap-1.5 rounded-lg border border-slate-700 bg-slate-900 px-3 py-2 text-xs font-medium text-slate-200 hover:bg-slate-800 whitespace-nowrap"
              >
                <span>Buat EDL Kosong</span>
              </button>
            </div>
          </div>
        )}
      </Card>

      {/* 2. Asal Konfigurasi Model & Pengetahuan yang Berlaku */}
      <div className="grid gap-4 lg:grid-cols-2">
        <Card
          title="Provider & Model Terpakai"
          description="Menampilkan provider dan ID model langsung dari hasil run riwayat atau konfigurasi Pengaturan Model Anda (tanpa nilai bawaan hardcoded)."
          headerAction={
            <button
              type="button"
              onClick={() => dispatch({ type: 'SET_SCREEN', screen: 'models' })}
              className="inline-flex items-center gap-1.5 rounded-md border border-slate-700 bg-slate-950 px-2.5 py-1 text-[11px] font-medium text-slate-200 hover:bg-slate-800 whitespace-nowrap"
            >
              <Cpu className="h-3.5 w-3.5 text-sky-400" aria-hidden="true" />
              <span>Pengaturan Model</span>
            </button>
          }
        >
          {activeModelAttributions.length === 0 ? (
            <p className="text-xs text-slate-400">
              Informasi model belum tersedia. Atur provider dan model di Pengaturan Model.
            </p>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead>
                  <tr className="border-b border-slate-800 text-slate-400">
                    <th className="py-1.5 pr-2 font-medium">Agent</th>
                    <th className="py-1.5 pr-2 font-medium">Provider</th>
                    <th className="py-1.5 pr-2 font-medium">Model</th>
                    <th className="py-1.5 font-medium">Asal</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-800/70 text-slate-200">
                  {activeModelAttributions.map((item) => (
                    <tr key={`${item.agentId}-${item.source}`}>
                      <td className="py-2 pr-2 font-medium">{label(item.agentId)}</td>
                      <td className="py-2 pr-2 text-slate-300">{label(item.providerId)}</td>
                      <td className="py-2 pr-2 font-mono text-[11px] text-sky-300">
                        {item.model}
                      </td>
                      <td className="py-2 text-[11px] text-slate-400">{label(item.source)}</td>
                    </tr>
                  ))}
                  <tr>
                    <td className="py-2 pr-2 font-medium">{label('tts')}</td>
                    <td className="py-2 pr-2 text-slate-300">{label(activeTtsConfig.providerId)}</td>
                    <td className="py-2 pr-2 font-mono text-[11px] text-emerald-300">
                      {activeTtsConfig.providerId === 'mock'
                        ? '[SIMULASI MOCK] Audio sunyi lokal (tanpa ID model)'
                        : activeTtsConfig.providerId === 'elevenlabs'
                        ? `${activeTtsConfig.model.trim() || DEFAULT_ELEVENLABS_MODEL} (Voice: ${activeTtsConfig.voice.trim() || 'kosong'})`
                        : activeTtsConfig.model.trim() || 'belum diatur'}
                    </td>
                    <td className="py-2 text-[11px] text-slate-400">{label('model_settings')}</td>
                  </tr>
                </tbody>
              </table>
            </div>
          )}
        </Card>

        <Card
          title="Blok Pengetahuan yang Berlaku"
          description="Referensi aturan dari tab Pengetahuan yang berlaku untuk platform target channel ini dan disematkan ke EDL."
          headerAction={
            <button
              type="button"
              onClick={() => dispatch({ type: 'SET_SCREEN', screen: 'knowledge' })}
              className="inline-flex items-center gap-1.5 rounded-md border border-slate-700 bg-slate-950 px-2.5 py-1 text-[11px] font-medium text-slate-200 hover:bg-slate-800 whitespace-nowrap"
            >
              <BookOpen className="h-3.5 w-3.5 text-sky-400" aria-hidden="true" />
              <span>Buka Pengetahuan</span>
            </button>
          }
        >
          {applicableKnowledge.length === 0 ? (
            <p className="text-xs text-slate-400">
              Belum ada blok pengetahuan yang cocok untuk platform ini.
            </p>
          ) : (
            <ul className="divide-y divide-slate-800/70 text-xs">
              {applicableKnowledge.map((ref) => {
                const stale = isKnowledgeStale(ref.verifiedAt);
                return (
                  <li key={ref.id} className="py-2 flex items-start justify-between gap-2">
                    <div className="min-w-0">
                      <p className="font-medium text-slate-100">{ref.title}</p>
                      <p className="mt-0.5 text-[11px] text-slate-400">
                        {label(ref.group)} · Verifikasi:{' '}
                        <span className="font-mono tabular-nums">{ref.verifiedAt}</span>
                        {stale ? ' · Perlu verifikasi ulang (>30 hari)' : ''}
                      </p>
                    </div>
                    <StatusBadge value={ref.certainty} kind="certainty" />
                  </li>
                );
              })}
            </ul>
          )}
        </Card>
      </div>

      {/* Konten utama EDL hanya muncul setelah ada EDL aktif */}
      {activeEdl ? (
        <>
          {/* 3. Preview Komposisi Browser + Arahan Voice Track */}
          <div className="grid gap-4 lg:grid-cols-12">
            <Card
              title="2. Preview Komposisi Browser (Tanpa Render)"
              description={`Kanvas ${label(activeAspectRatio)} · ${activeEdl.title} (${label(activeEdl.targetPlatform)})`}
              className="lg:col-span-5"
            >
              <div className="space-y-3">
                <div className="relative flex justify-center rounded-lg border border-slate-800 bg-slate-950 p-3">
                  <canvas
                    ref={canvasRef}
                    width={canvasDimensions.width}
                    height={canvasDimensions.height}
                    aria-label="Preview komposisi video browser"
                    className="max-h-[420px] w-auto rounded border border-slate-800 bg-black"
                  />
                  {/* Elemen video nyata untuk sinkronisasi frame aset video dari IndexedDB */}
                  <video
                    ref={videoRef}
                    playsInline
                    muted={false}
                    className="sr-only"
                    aria-label="Pemutar video komposisi sumber"
                  />
                  {/* Elemen audio nyata untuk voice, musik, dan SFX dari IndexedDB */}
                  {activeEdl.clips
                    .filter(
                      (c) =>
                        (c.track === 'voice' || c.track === 'music' || c.track === 'sfx') &&
                        c.assetId &&
                        assetUrls[c.assetId]
                    )
                    .map((c) => (
                      <audio
                        key={c.id}
                        ref={(el) => {
                          audioRefs.current[c.id] = el;
                        }}
                        src={c.assetId ? assetUrls[c.assetId] : undefined}
                        preload="auto"
                      />
                    ))}
                </div>

                {/* Kontrol Pemutaran Preview */}
                <div className="space-y-2 rounded-lg border border-slate-800 bg-slate-950/70 p-3">
                  <div className="flex items-center justify-between gap-2">
                    <div className="flex items-center gap-2">
                      <button
                        type="button"
                        onClick={() => setIsPlaying((v) => !v)}
                        className="inline-flex items-center gap-1.5 rounded-md bg-sky-500 px-3 py-1.5 text-xs font-semibold text-slate-950 hover:bg-sky-400 whitespace-nowrap"
                      >
                        {isPlaying ? (
                          <>
                            <Pause className="h-3.5 w-3.5" aria-hidden="true" />
                            <span>Jeda Preview</span>
                          </>
                        ) : (
                          <>
                            <Play className="h-3.5 w-3.5" aria-hidden="true" />
                            <span>Putar Preview</span>
                          </>
                        )}
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          setIsPlaying(false);
                          setPlayheadSec(0);
                        }}
                        className="inline-flex items-center gap-1 rounded-md border border-slate-700 bg-slate-900 px-2.5 py-1.5 text-xs text-slate-200 hover:bg-slate-800 whitespace-nowrap"
                      >
                        <RotateCcw className="h-3.5 w-3.5" aria-hidden="true" />
                        <span>Ke Awal</span>
                      </button>
                    </div>
                    <span className="font-mono text-xs tabular-nums text-slate-300">
                      {formatTimecode(playheadSec)} / {formatTimecode(activeEdl.totalDurationSec)}
                    </span>
                  </div>

                  <div>
                    <label htmlFor="rakit-playhead-slider" className="sr-only">
                      Posisi waktu preview
                    </label>
                    <input
                      id="rakit-playhead-slider"
                      type="range"
                      min={0}
                      max={totalSec}
                      step={0.1}
                      value={Math.min(playheadSec, totalSec)}
                      onChange={(e) => {
                        setIsPlaying(false);
                        setPlayheadSec(Number.parseFloat(e.target.value) || 0);
                      }}
                      className="w-full accent-sky-400"
                    />
                  </div>

                  {/* Narasi aktif, subtitle preview toggle & parameter voice */}
                  <div className="border-t border-slate-800 pt-2 text-xs space-y-1.5">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <p className="text-[11px] font-medium text-slate-400">
                        Narasi Voice Aktif ({formatTimecode(playheadSec)}):
                      </p>
                      <label
                        htmlFor="rakit-show-subtitles"
                        className="inline-flex items-center gap-1.5 text-[11px] text-slate-200 cursor-pointer"
                      >
                        <input
                          id="rakit-show-subtitles"
                          type="checkbox"
                          checked={showSubtitlesInPreview}
                          onChange={(e) => setShowSubtitlesInPreview(e.target.checked)}
                          className="h-3.5 w-3.5 accent-sky-400"
                        />
                        <span>Tampilkan Subtitle di Preview</span>
                      </label>
                    </div>
                    <p className="text-slate-100 leading-relaxed">
                      {activeVoiceClips[0]?.text?.trim() || 'Tidak ada segmen voice pada posisi ini.'}
                    </p>
                    {showSubtitlesInPreview && (
                      <p className="text-[11px] text-sky-200">
                        <span className="text-slate-400">Subtitle Aktif: </span>
                        {activeTextClips[0]?.text?.trim() || 'Tidak ada teks layar pada detik ini.'}
                      </p>
                    )}
                    <p className="text-[11px] text-slate-400">
                      Arahan Suara (voiceDirection):{' '}
                      <span className="text-slate-300">
                        {activeEdl.voiceTrack.direction || 'belum tersedia'}
                      </span>
                      {activeEdl.voiceTrack.voiceType
                        ? ` · Tipe: ${activeEdl.voiceTrack.voiceType}`
                        : ''}
                    </p>
                  </div>
                </div>
              </div>
            </Card>

            {/* 4. Daftar Kebutuhan Aset per Shot (assetSource) + Upload ke IndexedDB + TTS OpenRouter */}
            <Card
              title="3. Daftar Kebutuhan Aset per Shot (IndexedDB)"
              description="Unggah media per shot atau hasilkan suara narasi TTS via OpenRouter sesuai Pengaturan Model. Seluruh media disimpan di IndexedDB browser (bukan localStorage)."
              headerAction={
                <div className="flex flex-wrap items-center gap-2">
                  <button
                    type="button"
                    disabled={ttsBatchGenerating || ttsGeneratingClipId !== null}
                    onClick={() => void handleGenerateAllVoiceTts()}
                    className="inline-flex items-center gap-1.5 rounded-md border border-emerald-500/40 bg-emerald-500/15 px-2.5 py-1 text-[11px] font-semibold text-emerald-200 hover:bg-emerald-500/25 disabled:opacity-60 whitespace-nowrap"
                  >
                    {ttsBatchGenerating ? (
                      <Loader2 className="h-3 w-3 animate-spin" aria-hidden="true" />
                    ) : (
                      <Mic className="h-3 w-3" aria-hidden="true" />
                    )}
                    <span>
                      {ttsBatchGenerating ? 'Membuat TTS...' : 'Buat Semua TTS Narasi'}
                    </span>
                  </button>
                  <span className="text-xs tabular-nums text-slate-400">
                    {assetsLoading
                      ? 'Memuat IndexedDB...'
                      : `${projectAssets.length} aset tersimpan di IndexedDB`}
                  </span>
                </div>
              }
              className="lg:col-span-7"
            >
              {assetRequirementClips.length === 0 ? (
                <p className="text-xs text-slate-400">
                  Belum ada klip visual atau audio di EDL ini. Tambahkan klip melalui editor timeline di bawah.
                </p>
              ) : (
                <div className="space-y-3 max-h-[520px] overflow-y-auto pr-1">
                  {assetRequirementClips.map((clip) => {
                    const assignedAsset = clip.assetId
                      ? projectAssets.find((a) => a.id === clip.assetId)
                      : undefined;
                    const expectedKind = expectedMediaKindForTrack(clip.track);
                    const acceptAttr =
                      expectedKind === 'video'
                        ? 'video/*'
                        : expectedKind === 'image'
                        ? 'image/png,image/jpeg,image/webp,image/gif'
                        : expectedKind === 'audio'
                        ? 'audio/*'
                        : 'video/*,image/png,image/jpeg,image/webp,audio/*';

                    return (
                      <div
                        key={clip.id}
                        className="rounded-lg border border-slate-800 bg-slate-950/70 p-3 space-y-2"
                      >
                        {(() => {
                          const isMockClip = Boolean(
                            clip.isMockTts ||
                              clip.label?.includes('[SIMULASI MOCK]') ||
                              assignedAsset?.name.includes('[SIMULASI MOCK]')
                          );
                          return (
                            <div className="flex flex-wrap items-start justify-between gap-2">
                              <div className="min-w-0 space-y-0.5">
                                <p className="text-xs font-semibold text-slate-100 flex flex-wrap items-center gap-1.5">
                                  <span>{clip.label || clip.id}</span>
                                  {isMockClip && (
                                    <span className="rounded border border-amber-500/40 bg-amber-500/15 px-1.5 py-0.5 text-[10px] font-semibold text-amber-200">
                                      [SIMULASI MOCK]
                                    </span>
                                  )}
                                </p>
                                <p className="text-[11px] text-slate-400 font-mono tabular-nums">
                                  {label(clip.track)} · {formatTimecode(clip.startSec)} –{' '}
                                  {formatTimecode(clip.startSec + clip.durationSec)} (
                                  {clip.durationSec}s)
                                </p>
                              </div>
                              <span
                                className={`text-[11px] font-medium ${
                                  assignedAsset
                                    ? isMockClip
                                      ? 'text-amber-300'
                                      : 'text-emerald-300'
                                    : 'text-amber-300'
                                }`}
                              >
                                {assignedAsset
                                  ? `Terisi: ${assignedAsset.name} (${formatBytes(assignedAsset.sizeBytes)})`
                                  : 'Aset media belum tersedia'}
                              </span>
                            </div>
                          );
                        })()}

                        <p className="text-xs text-slate-300">
                          <span className="text-slate-400">Kebutuhan aset: </span>
                          {clip.assetSource ||
                            (clip.track === 'voice'
                              ? 'Opsional: unggah rekaman suara/TTS untuk narasi ini'
                              : 'belum tersedia')}
                        </p>

                        <div className="flex flex-wrap items-center gap-2 pt-1">
                          <label
                            htmlFor={`upload-${clip.id}`}
                            className="inline-flex cursor-pointer items-center gap-1.5 rounded-md border border-slate-700 bg-slate-900 px-2.5 py-1.5 text-xs font-medium text-slate-100 hover:bg-slate-800"
                          >
                            <Upload className="h-3.5 w-3.5 text-sky-400" aria-hidden="true" />
                            <span>Unggah ke IndexedDB</span>
                          </label>
                          <input
                            id={`upload-${clip.id}`}
                            type="file"
                            accept={acceptAttr}
                            aria-label={`Unggah aset untuk ${clip.label || clip.id}`}
                            onChange={(e) => {
                              const file = e.target.files?.[0] ?? null;
                              void handleUploadAssetForClip(clip, file);
                              e.target.value = '';
                            }}
                            className="sr-only"
                          />

                          {projectAssets.length > 0 && (
                            <div className="flex items-center gap-1.5">
                              <label htmlFor={`select-asset-${clip.id}`} className="sr-only">
                                Pilih aset tersimpan untuk {clip.label || clip.id}
                              </label>
                              <select
                                id={`select-asset-${clip.id}`}
                                value={clip.assetId ?? ''}
                                onChange={(e) => handleAssignExistingAsset(clip.id, e.target.value)}
                                className="rounded-md border border-slate-700 bg-slate-900 px-2 py-1.5 text-xs text-slate-200 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky-400"
                              >
                                <option value="">-- Pilih aset IndexedDB --</option>
                                {projectAssets.map((a) => (
                                  <option key={a.id} value={a.id}>
                                    {a.name} ({a.kind})
                                  </option>
                                ))}
                              </select>
                            </div>
                          )}

                          {clip.track === 'voice' && (
                            <button
                              type="button"
                              disabled={
                                !clip.text?.trim() ||
                                ttsBatchGenerating ||
                                ttsGeneratingClipId === clip.id
                              }
                              onClick={() => void handleGenerateClipTts(clip)}
                              className="inline-flex items-center gap-1.5 rounded-md border border-emerald-500/40 bg-emerald-500/15 px-2.5 py-1.5 text-xs font-medium text-emerald-200 hover:bg-emerald-500/25 disabled:opacity-50"
                            >
                              {ttsGeneratingClipId === clip.id ? (
                                <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
                              ) : (
                                <Mic className="h-3.5 w-3.5" aria-hidden="true" />
                              )}
                              <span>
                                {ttsGeneratingClipId === clip.id
                                  ? 'Membuat TTS...'
                                  : 'Buat Suara TTS'}
                              </span>
                            </button>
                          )}

                          {assignedAsset && (
                            <button
                              type="button"
                              onClick={() => void handleDeleteStoredAsset(assignedAsset.id)}
                              className="inline-flex items-center gap-1 rounded-md border border-rose-500/40 bg-rose-950/50 px-2 py-1.5 text-[11px] font-medium text-rose-200 hover:bg-rose-900/60"
                            >
                              <Trash2 className="h-3 w-3" aria-hidden="true" />
                              <span>Hapus Aset</span>
                            </button>
                          )}
                        </div>

                        {(clip.track === 'video' || clip.track === 'image') &&
                          clip.boundSentenceRange && (
                            <p className="text-[11px] text-sky-300/90">
                              Sinkron visual terikat kalimat #{clip.boundSentenceRange.startSentenceIndex + 1}
                              {clip.boundSentenceRange.endSentenceIndex !==
                              clip.boundSentenceRange.startSentenceIndex
                                ? `–#${clip.boundSentenceRange.endSentenceIndex + 1}`
                                : ''}
                            </p>
                          )}

                        {clip.track === 'voice' && (
                          <div className="mt-2 rounded-md border border-emerald-500/20 bg-slate-900/80 p-2.5 space-y-1.5">
                            <div className="flex flex-wrap items-center justify-between gap-2">
                              <span className="text-[11px] font-semibold text-emerald-200">
                                Estimasi Timestamp per Kalimat
                              </span>
                              <span className="text-[10px] text-slate-400">
                                {clip.ttsMeasuredDurationSec != null
                                  ? `Durasi audio terukur: ${clip.ttsMeasuredDurationSec.toFixed(2)}s · ${TTS_TIMESTAMP_ESTIMATE_LABEL}`
                                  : `Estimasi dari durasi section (${clip.durationSec}s) · ${TTS_TIMESTAMP_ESTIMATE_LABEL}`}
                              </span>
                            </div>
                            {clip.sentenceTimestamps && clip.sentenceTimestamps.length > 0 ? (
                              <ul className="space-y-1">
                                {clip.sentenceTimestamps.map((st, stIdx) => (
                                  <li
                                    key={`${clip.id}_st_${stIdx}`}
                                    className="flex items-start gap-2 text-[11px] text-slate-200"
                                  >
                                    <span className="shrink-0 font-mono tabular-nums text-emerald-300">
                                      [{formatTimecode(st.startSec)} – {formatTimecode(st.endSec)}]
                                    </span>
                                    <span className="leading-snug">{st.sentence}</span>
                                  </li>
                                ))}
                              </ul>
                            ) : (
                              <p className="text-[11px] text-slate-400">
                                Timestamp per kalimat belum tersedia (menggunakan waktu section).
                              </p>
                            )}
                          </div>
                        )}
                      </div>
                    );
                  })}
                </div>
              )}
            </Card>
          </div>

          {/* 5. Timeline Multitrack Sederhana */}
          <Card
            title="4. Timeline Multitrack EDL"
            description="Klik klip untuk mengedit waktu mulai (pindah), durasi/trim, layer, isi teks, atau hapus klip. Semua perubahan divalidasi ulang dengan Zod."
          >
            <div className="space-y-4">
              {/* Visual Multitrack Lanes */}
              <div className="overflow-x-auto rounded-lg border border-slate-800 bg-slate-950 p-3">
                <div className="min-w-[680px] space-y-2">
                  {/* Time Ruler */}
                  <div className="flex items-center border-b border-slate-800 pb-2 text-[11px] font-mono tabular-nums text-slate-400">
                    <div className="w-32 shrink-0">Track</div>
                    <div className="relative flex-1 flex justify-between px-1">
                      <span>0.0s</span>
                      <span>{(totalSec * 0.25).toFixed(1)}s</span>
                      <span>{(totalSec * 0.5).toFixed(1)}s</span>
                      <span>{(totalSec * 0.75).toFixed(1)}s</span>
                      <span>{totalSec.toFixed(1)}s</span>
                    </div>
                  </div>

                  {TRACK_ORDER.map((track) => {
                    const Icon = trackIcon(track);
                    const laneClips = activeEdl.clips
                      .filter((c) => c.track === track)
                      .sort((a, b) => a.startSec - b.startSec || a.layer - b.layer);

                    return (
                      <div key={track} className="flex items-center gap-2 min-h-[44px]">
                        <div className="w-32 shrink-0 flex items-center gap-1.5 text-xs font-medium text-slate-300">
                          <Icon className="h-3.5 w-3.5 text-slate-400 shrink-0" aria-hidden="true" />
                          <span className="truncate">{label(track)}</span>
                        </div>
                        <div className="relative flex-1 h-10 rounded border border-slate-800/80 bg-slate-900/60 overflow-hidden">
                          {/* Playhead line */}
                          <div
                            aria-hidden="true"
                            className="pointer-events-none absolute top-0 bottom-0 z-10 w-0.5 bg-sky-400"
                            style={{ left: `${Math.min(100, (playheadSec / totalSec) * 100)}%` }}
                          />
                          {laneClips.length === 0 ? (
                            <div className="flex h-full items-center px-2 text-[11px] text-slate-500">
                              Belum ada klip di track {label(track)}
                            </div>
                          ) : (
                            laneClips.map((clip) => {
                              const leftPct = (clip.startSec / totalSec) * 100;
                              const widthPct = Math.max(4, (clip.durationSec / totalSec) * 100);
                              const isSelected = clip.id === selectedClipId;
                              return (
                                <button
                                  key={clip.id}
                                  type="button"
                                  onClick={() => {
                                    setSelectedClipId(clip.id);
                                    setPlayheadSec(clip.startSec);
                                  }}
                                  title={`${clip.label || clip.id} (${clip.startSec}s + ${clip.durationSec}s)`}
                                  style={{
                                    left: `${Math.min(96, leftPct)}%`,
                                    width: `${Math.min(100 - leftPct, widthPct)}%`,
                                  }}
                                  className={`absolute top-1 bottom-1 rounded border px-1.5 text-left text-[11px] truncate transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky-400 ${
                                    TRACK_COLORS[track]
                                  } ${isSelected ? 'ring-2 ring-sky-400 z-20' : 'opacity-90 hover:opacity-100'}`}
                                >
                                  <span className="font-medium">
                                    {clip.label || clip.text || clip.assetSource || clip.id}
                                  </span>{' '}
                                  <span className="font-mono tabular-nums opacity-75">
                                    ({clip.durationSec}s · L{clip.layer})
                                  </span>
                                </button>
                              );
                            })
                          )}
                        </div>
                      </div>
                    );
                  })}
                </div>
              </div>

              {/* Mixer Level Audio per Track */}
              <div className="rounded-lg border border-slate-800 bg-slate-950/70 p-3 space-y-2.5">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <h3 className="text-xs font-semibold text-slate-100 flex items-center gap-1.5">
                    <Sliders className="h-3.5 w-3.5 text-sky-400" aria-hidden="true" />
                    <span>Level Audio Per Track (Mixer Preview)</span>
                  </h3>
                  <span className="text-[11px] text-slate-400">
                    Disimpan langsung pada skema EDL &amp; diterapkan saat putar preview.
                  </span>
                </div>
                <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4 text-xs">
                  {AUDIO_MIXER_TRACKS.map((tr) => {
                    const level = activeEdl.trackAudio?.[tr] ?? DEFAULT_TRACK_AUDIO[tr];
                    return (
                      <div
                        key={tr}
                        className="rounded border border-slate-800 bg-slate-900/60 p-2.5 space-y-1.5"
                      >
                        <div className="flex items-center justify-between gap-2">
                          <label
                            htmlFor={`track-vol-${tr}`}
                            className="font-medium text-slate-200"
                          >
                            {label(tr)}
                          </label>
                          <span className="font-mono text-[11px] tabular-nums text-sky-300">
                            {Math.round(level.volume * 100)}%
                          </span>
                        </div>
                        <input
                          id={`track-vol-${tr}`}
                          type="range"
                          min={0}
                          max={1.5}
                          step={0.05}
                          value={level.volume}
                          onChange={(e) =>
                            handleTrackAudioChange(tr, {
                              volume: Number.parseFloat(e.target.value) || 0,
                            })
                          }
                          className="w-full accent-sky-400"
                        />
                        <label
                          htmlFor={`track-mute-${tr}`}
                          className="inline-flex items-center gap-1.5 text-[11px] text-slate-300 cursor-pointer"
                        >
                          <input
                            id={`track-mute-${tr}`}
                            type="checkbox"
                            checked={level.muted}
                            onChange={(e) =>
                              handleTrackAudioChange(tr, { muted: e.target.checked })
                            }
                            className="h-3.5 w-3.5 accent-rose-400"
                          />
                          <VolumeX className="h-3 w-3 text-slate-400" aria-hidden="true" />
                          <span>Bisukan Track {label(tr)}</span>
                        </label>
                      </div>
                    );
                  })}
                </div>

                {/* Musik Latar YouTube Audio Library & Rotasi Lisensi */}
                <div className="mt-3 rounded-lg border border-amber-500/25 bg-slate-900/70 p-3 space-y-2.5">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex items-center gap-1.5 text-xs font-semibold text-amber-200">
                      <Music className="h-3.5 w-3.5 text-amber-300" aria-hidden="true" />
                      <span>Katalog Musik YouTube Audio Library (Rotasi &amp; Bukti Lisensi)</span>
                    </div>
                    <span className="text-[11px] text-slate-300">
                      {(() => {
                        const musicClips = activeEdl.clips.filter((c) => c.track === 'music');
                        if (!hasMusicLibraryTracks()) {
                          return 'Daftar lagu YouTube Audio Library: belum tersedia';
                        }
                        if (musicClips.length === 0) {
                          return 'Klip musik EDL: belum tersedia';
                        }
                        const hasAsset = musicClips.some((m) => Boolean(m.assetId));
                        return hasAsset
                          ? `${musicClips.length} klip musik · aset terpasang`
                          : 'File audio musik: belum tersedia (unggah file manual ke IndexedDB)';
                      })()}
                    </span>
                  </div>

                  {!hasMusicLibraryTracks() ? (
                    <p className="text-[11px] text-amber-300">
                      Lagu YouTube Audio Library belum tersedia. Tambahkan daftar lagu beserta ID/URL &amp; tanggal unduh di src/config/musicLibrary.ts.
                    </p>
                  ) : (
                    <div className="space-y-2">
                      <div className="flex flex-wrap items-end gap-2">
                        <div className="flex-1 min-w-[220px] space-y-1">
                          <label
                            htmlFor="music-library-select"
                            className="block text-[11px] text-slate-300"
                          >
                            Pilih Lagu Terdaftar (otomatis berotasi tiap klip musik)
                          </label>
                          <select
                            id="music-library-select"
                            value={selectedMusicTrackId}
                            onChange={(e) => setSelectedMusicTrackId(e.target.value)}
                            className="w-full rounded-md border border-slate-700 bg-slate-950 px-2.5 py-1.5 text-xs text-slate-100"
                          >
                            {YOUTUBE_AUDIO_LIBRARY_TRACKS.map((tr) => (
                              <option key={tr.id} value={tr.id}>
                                {tr.title} — {tr.genre} ({tr.youtubeAudioLibraryId})
                              </option>
                            ))}
                          </select>
                        </div>
                        <button
                          type="button"
                          onClick={handleAddLicensedMusicClip}
                          className="inline-flex items-center gap-1.5 rounded-md border border-amber-500/40 bg-amber-500/15 px-3 py-1.5 text-xs font-semibold text-amber-100 hover:bg-amber-500/25 whitespace-nowrap"
                        >
                          <Plus className="h-3.5 w-3.5" aria-hidden="true" />
                          <span>Pasang Musik (Rotasi)</span>
                        </button>
                      </div>
                      {(() => {
                        const previewTrack =
                          YOUTUBE_AUDIO_LIBRARY_TRACKS.find((t) => t.id === selectedMusicTrackId) ??
                          YOUTUBE_AUDIO_LIBRARY_TRACKS[0];
                        return previewTrack ? (
                          <p className="text-[11px] text-slate-400">
                            Bukti lisensi tercatat: <span className="text-slate-200">{previewTrack.licenseLabel}</span> · ID:{' '}
                            <span className="font-mono text-slate-200">{previewTrack.youtubeAudioLibraryId}</span> · Diunduh:{' '}
                            <span className="font-mono text-slate-200">{previewTrack.downloadedAt}</span>. Unduh file audio secara manual dari YouTube Audio Library lalu unggah sebagai aset di bagian atas.
                          </p>
                        ) : null;
                      })()}
                    </div>
                  )}
                </div>
              </div>

              {/* Editor Klip Terpilih & Form Tambah Klip */}
              <div className="grid gap-4 lg:grid-cols-2">
                {/* Editor Klip Terpilih */}
                <div className="rounded-lg border border-slate-800 bg-slate-950/60 p-4 space-y-3">
                  <h3 className="text-sm font-semibold text-slate-100 flex items-center gap-1.5">
                    <Scissors className="h-4 w-4 text-sky-400" aria-hidden="true" />
                    <span>Edit Klip Terpilih (Pindah, Trim, Durasi, Layer)</span>
                  </h3>

                  {!selectedClip ? (
                    <p className="text-xs text-slate-400">
                      Pilih salah satu klip pada timeline di atas untuk memindahkan posisi, trim durasi, mengatur layer/urutan, atau menghapus klip.
                    </p>
                  ) : (
                    <div className="space-y-3 text-xs">
                      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-800 pb-2">
                        <div>
                          <p className="font-semibold text-slate-100">
                            {selectedClip.label || selectedClip.id}
                          </p>
                          <p className="text-[11px] text-slate-400 font-mono tabular-nums">
                            Track: {label(selectedClip.track)} · Mulai: {selectedClip.startSec}s · Durasi:{' '}
                            {selectedClip.durationSec}s · Layer: {selectedClip.layer}
                          </p>
                        </div>
                        <button
                          type="button"
                          onClick={() => handleRemoveClip(selectedClip.id)}
                          className="inline-flex items-center gap-1 rounded-md border border-rose-500/40 bg-rose-950/50 px-2.5 py-1.5 text-xs font-medium text-rose-200 hover:bg-rose-900/60"
                        >
                          <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                          <span>Hapus Klip</span>
                        </button>
                      </div>

                      <div className="grid grid-cols-2 sm:grid-cols-3 gap-3">
                        <div className="space-y-1">
                          <label
                            htmlFor="edit-clip-start"
                            className="block text-[11px] font-medium text-slate-300"
                          >
                            Waktu Mulai (detik)
                          </label>
                          <input
                            id="edit-clip-start"
                            type="number"
                            min={0}
                            step={0.5}
                            value={selectedClip.startSec}
                            onChange={(e) => {
                              const val = Number.parseFloat(e.target.value);
                              if (Number.isFinite(val)) handleMoveClip(selectedClip.id, val);
                            }}
                            className="w-full rounded-md border border-slate-700 bg-slate-900 px-2.5 py-1.5 font-mono tabular-nums text-slate-100"
                          />
                        </div>

                        <div className="space-y-1">
                          <label
                            htmlFor="edit-clip-duration"
                            className="block text-[11px] font-medium text-slate-300"
                          >
                            Durasi (detik)
                          </label>
                          <input
                            id="edit-clip-duration"
                            type="number"
                            min={0.1}
                            step={0.1}
                            value={selectedClip.durationSec}
                            onChange={(e) => {
                              const val = Number.parseFloat(e.target.value);
                              if (Number.isFinite(val) && val >= 0.1) {
                                handleDurationChange(selectedClip.id, val);
                              }
                            }}
                            className="w-full rounded-md border border-slate-700 bg-slate-900 px-2.5 py-1.5 font-mono tabular-nums text-slate-100"
                          />
                        </div>

                        <div className="space-y-1">
                          <label
                            htmlFor="edit-clip-layer"
                            className="block text-[11px] font-medium text-slate-300"
                          >
                            Layer (0–50)
                          </label>
                          <input
                            id="edit-clip-layer"
                            type="number"
                            min={0}
                            max={50}
                            step={1}
                            value={selectedClip.layer}
                            onChange={(e) => {
                              const val = Number.parseInt(e.target.value, 10);
                              if (Number.isInteger(val)) handleLayerChange(selectedClip.id, val);
                            }}
                            className="w-full rounded-md border border-slate-700 bg-slate-900 px-2.5 py-1.5 font-mono tabular-nums text-slate-100"
                          />
                        </div>
                      </div>

                      {/* Quick Pindah / Trim / Layer controls */}
                      <div className="flex flex-wrap gap-1.5">
                        <button
                          type="button"
                          onClick={() =>
                            handleMoveClip(selectedClip.id, Math.max(0, selectedClip.startSec - 0.5))
                          }
                          className="rounded border border-slate-700 bg-slate-900 px-2 py-1 text-[11px] text-slate-200 hover:bg-slate-800"
                        >
                          Geser -0.5s
                        </button>
                        <button
                          type="button"
                          onClick={() => handleMoveClip(selectedClip.id, selectedClip.startSec + 0.5)}
                          className="rounded border border-slate-700 bg-slate-900 px-2 py-1 text-[11px] text-slate-200 hover:bg-slate-800"
                        >
                          Geser +0.5s
                        </button>
                        <button
                          type="button"
                          onClick={() => handleTrimClip(selectedClip.id, { startDeltaSec: 0.5 })}
                          className="rounded border border-slate-700 bg-slate-900 px-2 py-1 text-[11px] text-slate-200 hover:bg-slate-800"
                        >
                          Trim Awal +0.5s
                        </button>
                        <button
                          type="button"
                          onClick={() => handleTrimClip(selectedClip.id, { endDeltaSec: -0.5 })}
                          className="rounded border border-slate-700 bg-slate-900 px-2 py-1 text-[11px] text-slate-200 hover:bg-slate-800"
                        >
                          Trim Akhir -0.5s
                        </button>
                        <button
                          type="button"
                          onClick={() => handleTrimClip(selectedClip.id, { endDeltaSec: 0.5 })}
                          className="rounded border border-slate-700 bg-slate-900 px-2 py-1 text-[11px] text-slate-200 hover:bg-slate-800"
                        >
                          Tambah +0.5s
                        </button>
                        <button
                          type="button"
                          onClick={() => handleReorder(selectedClip.id, 'up')}
                          className="inline-flex items-center gap-1 rounded border border-slate-700 bg-slate-900 px-2 py-1 text-[11px] text-slate-200 hover:bg-slate-800"
                        >
                          <ArrowUp className="h-3 w-3" aria-hidden="true" />
                          <span>Naik Layer</span>
                        </button>
                        <button
                          type="button"
                          onClick={() => handleReorder(selectedClip.id, 'down')}
                          className="inline-flex items-center gap-1 rounded border border-slate-700 bg-slate-900 px-2 py-1 text-[11px] text-slate-200 hover:bg-slate-800"
                        >
                          <ArrowDown className="h-3 w-3" aria-hidden="true" />
                          <span>Turun Layer</span>
                        </button>
                        <button
                          type="button"
                          onClick={() => handleReorder(selectedClip.id, 'front')}
                          className="inline-flex items-center gap-1 rounded border border-slate-700 bg-slate-900 px-2 py-1 text-[11px] text-slate-200 hover:bg-slate-800"
                        >
                          <Layers className="h-3 w-3" aria-hidden="true" />
                          <span>Ke Depan</span>
                        </button>
                      </div>

                      {(selectedClip.track === 'text' || selectedClip.track === 'voice') && (
                        <div className="space-y-2">
                          <div className="space-y-1">
                            <label
                              htmlFor="edit-clip-text"
                              className="block text-[11px] font-medium text-slate-300"
                            >
                              {selectedClip.track === 'text' ? 'Isi Teks Layar' : 'Isi Narasi'}
                            </label>
                            <textarea
                              id="edit-clip-text"
                              rows={2}
                              value={selectedClip.text ?? ''}
                              onChange={(e) => {
                                const val = e.target.value;
                                if (!val.trim()) return;
                                try {
                                  commitEdl(updateClip(activeEdl, selectedClip.id, { text: val }));
                                } catch (err) {
                                  setErrorMessage(
                                    err instanceof Error ? err.message : 'Gagal memperbarui teks.'
                                  );
                                }
                              }}
                              className="w-full rounded-md border border-slate-700 bg-slate-900 px-2.5 py-1.5 text-xs text-slate-100"
                            />
                          </div>

                          {selectedClip.track === 'text' && (
                            <div className="space-y-3">
                              <div className="space-y-1">
                                <label
                                  htmlFor="edit-clip-position"
                                  className="block text-[11px] font-medium text-slate-300"
                                >
                                  Posisi Teks
                                </label>
                                <select
                                  id="edit-clip-position"
                                  value={selectedClip.textPosition ?? 'bottom'}
                                  onChange={(e) => {
                                    commitEdl(
                                      updateClip(activeEdl, selectedClip.id, {
                                        textPosition: e.target.value as EdlTextPosition,
                                      })
                                    );
                                  }}
                                  className="w-full rounded-md border border-slate-700 bg-slate-900 px-2.5 py-1.5 text-xs text-slate-100"
                                >
                                  {EDL_TEXT_POSITIONS.map((pos) => (
                                    <option key={pos} value={pos}>
                                      {label(pos)}
                                    </option>
                                  ))}
                                </select>
                              </div>

                              {/* Gaya Teks (Tahap 2) */}
                              {(() => {
                                const ts = selectedClip.textStyle ?? DEFAULT_CLIP_TEXT_STYLE;
                                return (
                                  <div className="rounded border border-slate-800 bg-slate-900/50 p-2.5 space-y-2">
                                    <p className="text-[11px] font-semibold text-slate-200">
                                      Parameter Gaya Teks
                                    </p>
                                    <div className="grid grid-cols-2 gap-2">
                                      <div>
                                        <label
                                          htmlFor="edit-text-fontsize"
                                          className="block text-[11px] text-slate-300 mb-0.5"
                                        >
                                          Ukuran Font (px)
                                        </label>
                                        <input
                                          id="edit-text-fontsize"
                                          type="number"
                                          min={10}
                                          max={72}
                                          value={ts.fontSize}
                                          onChange={(e) => {
                                            const v = Number.parseInt(e.target.value, 10);
                                            if (Number.isInteger(v) && v >= 10 && v <= 72) {
                                              patchSelectedClipTextStyle(selectedClip, {
                                                fontSize: v,
                                              });
                                            }
                                          }}
                                          className="w-full rounded border border-slate-700 bg-slate-950 px-2 py-1 font-mono text-xs text-slate-100"
                                        />
                                      </div>

                                      <div>
                                        <label
                                          htmlFor="edit-text-weight"
                                          className="block text-[11px] text-slate-300 mb-0.5"
                                        >
                                          Ketebalan Huruf
                                        </label>
                                        <select
                                          id="edit-text-weight"
                                          value={ts.fontWeight}
                                          onChange={(e) =>
                                            patchSelectedClipTextStyle(selectedClip, {
                                              fontWeight: e.target.value as EdlFontWeight,
                                            })
                                          }
                                          className="w-full rounded border border-slate-700 bg-slate-950 px-2 py-1 text-xs text-slate-100"
                                        >
                                          {EDL_FONT_WEIGHTS.map((fw) => (
                                            <option key={fw} value={fw}>
                                              {label(fw)}
                                            </option>
                                          ))}
                                        </select>
                                      </div>

                                      <div>
                                        <label
                                          htmlFor="edit-text-color"
                                          className="block text-[11px] text-slate-300 mb-0.5"
                                        >
                                          Warna Teks
                                        </label>
                                        <input
                                          id="edit-text-color"
                                          type="color"
                                          value={ts.textColor}
                                          onChange={(e) =>
                                            patchSelectedClipTextStyle(selectedClip, {
                                              textColor: e.target.value,
                                            })
                                          }
                                          className="h-8 w-full rounded border border-slate-700 bg-slate-950 p-0.5"
                                        />
                                      </div>

                                      <div>
                                        <label
                                          htmlFor="edit-text-bgcolor"
                                          className="block text-[11px] text-slate-300 mb-0.5"
                                        >
                                          Warna Latar Kotak
                                        </label>
                                        <input
                                          id="edit-text-bgcolor"
                                          type="color"
                                          value={ts.bgColor}
                                          onChange={(e) =>
                                            patchSelectedClipTextStyle(selectedClip, {
                                              bgColor: e.target.value,
                                            })
                                          }
                                          className="h-8 w-full rounded border border-slate-700 bg-slate-950 p-0.5"
                                        />
                                      </div>
                                    </div>

                                    <div className="grid grid-cols-2 gap-2 items-center pt-1">
                                      <div>
                                        <label
                                          htmlFor="edit-text-bgopacity"
                                          className="block text-[11px] text-slate-300"
                                        >
                                          Opasitas Latar ({Math.round(ts.bgOpacity * 100)}%)
                                        </label>
                                        <input
                                          id="edit-text-bgopacity"
                                          type="range"
                                          min={0}
                                          max={1}
                                          step={0.05}
                                          value={ts.bgOpacity}
                                          onChange={(e) =>
                                            patchSelectedClipTextStyle(selectedClip, {
                                              bgOpacity: Number.parseFloat(e.target.value) || 0,
                                            })
                                          }
                                          className="w-full accent-sky-400"
                                        />
                                      </div>

                                      <label
                                        htmlFor="edit-text-outline"
                                        className="inline-flex items-center gap-1.5 text-[11px] text-slate-200 cursor-pointer pt-3"
                                      >
                                        <input
                                          id="edit-text-outline"
                                          type="checkbox"
                                          checked={ts.outline}
                                          onChange={(e) =>
                                            patchSelectedClipTextStyle(selectedClip, {
                                              outline: e.target.checked,
                                            })
                                          }
                                          className="h-3.5 w-3.5 accent-sky-400"
                                        />
                                        <span>Garis Tepi (Outline)</span>
                                      </label>
                                    </div>
                                  </div>
                                );
                              })()}
                            </div>
                          )}

                          {selectedClip.track === 'voice' && (
                            <div className="pt-1">
                              <button
                                type="button"
                                disabled={
                                  !selectedClip.text?.trim() ||
                                  ttsBatchGenerating ||
                                  ttsGeneratingClipId === selectedClip.id
                                }
                                onClick={() => void handleGenerateClipTts(selectedClip)}
                                className="inline-flex items-center gap-1.5 rounded-md border border-emerald-500/40 bg-emerald-500/15 px-3 py-1.5 text-xs font-medium text-emerald-200 hover:bg-emerald-500/25 disabled:opacity-50"
                              >
                                {ttsGeneratingClipId === selectedClip.id ? (
                                  <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
                                ) : (
                                  <Mic className="h-3.5 w-3.5" aria-hidden="true" />
                                )}
                                <span>Buat Suara TTS Klip Ini</span>
                              </button>
                            </div>
                          )}
                        </div>
                      )}

                      {/* Motion & Grading Warna untuk klip visual (video / image) */}
                      {(selectedClip.track === 'video' || selectedClip.track === 'image') && (
                        <div className="space-y-2.5 rounded border border-slate-800 bg-slate-900/50 p-2.5">
                          <p className="text-[11px] font-semibold text-slate-200 flex items-center gap-1.5">
                            <Palette className="h-3.5 w-3.5 text-sky-400" aria-hidden="true" />
                            <span>Motion Kamera &amp; Grading Warna</span>
                          </p>
                          {(() => {
                            const mot = selectedClip.motion ?? DEFAULT_CLIP_MOTION;
                            const cg = selectedClip.colorGrading ?? DEFAULT_CLIP_COLOR_GRADING;
                            return (
                              <>
                                <div className="grid grid-cols-2 gap-2">
                                  <div>
                                    <label
                                      htmlFor="edit-clip-motion"
                                      className="block text-[11px] text-slate-300 mb-0.5"
                                    >
                                      Gerak Kamera / Zoom
                                    </label>
                                    <select
                                      id="edit-clip-motion"
                                      value={mot.preset}
                                      onChange={(e) =>
                                        patchSelectedClipMotion(selectedClip, {
                                          preset: e.target.value as EdlMotionPreset,
                                        })
                                      }
                                      className="w-full rounded border border-slate-700 bg-slate-950 px-2 py-1 text-xs text-slate-100"
                                    >
                                      {EDL_MOTION_PRESETS.map((mp) => (
                                        <option key={mp} value={mp}>
                                          {label(mp)}
                                        </option>
                                      ))}
                                    </select>
                                  </div>

                                  <div>
                                    <label
                                      htmlFor="edit-clip-motion-intensity"
                                      className="block text-[11px] text-slate-300 mb-0.5"
                                    >
                                      Intensitas Motion ({Math.round(mot.intensity * 100)}%)
                                    </label>
                                    <input
                                      id="edit-clip-motion-intensity"
                                      type="range"
                                      min={0}
                                      max={1}
                                      step={0.05}
                                      value={mot.intensity}
                                      onChange={(e) =>
                                        patchSelectedClipMotion(selectedClip, {
                                          intensity: Number.parseFloat(e.target.value) || 0,
                                        })
                                      }
                                      className="w-full accent-sky-400"
                                    />
                                  </div>
                                </div>

                                <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 pt-1">
                                  <div>
                                    <label
                                      htmlFor="edit-clip-color-preset"
                                      className="block text-[11px] text-slate-300 mb-0.5"
                                    >
                                      Preset Warna
                                    </label>
                                    <select
                                      id="edit-clip-color-preset"
                                      value={cg.preset}
                                      onChange={(e) => {
                                        const nextPreset = e.target.value as EdlColorPreset;
                                        const vals = COLOR_PRESET_VALUES[nextPreset];
                                        patchSelectedClipColorGrading(selectedClip, {
                                          preset: nextPreset,
                                          brightness: vals.brightness,
                                          contrast: vals.contrast,
                                          saturation: vals.saturation,
                                        });
                                      }}
                                      className="w-full rounded border border-slate-700 bg-slate-950 px-2 py-1 text-xs text-slate-100"
                                    >
                                      {EDL_COLOR_PRESETS.map((cp) => (
                                        <option key={cp} value={cp}>
                                          {label(cp)}
                                        </option>
                                      ))}
                                    </select>
                                  </div>

                                  <div>
                                    <label
                                      htmlFor="edit-clip-brightness"
                                      className="block text-[11px] text-slate-300 mb-0.5"
                                    >
                                      Kecerahan ({cg.brightness}%)
                                    </label>
                                    <input
                                      id="edit-clip-brightness"
                                      type="range"
                                      min={50}
                                      max={150}
                                      step={2}
                                      value={cg.brightness}
                                      onChange={(e) =>
                                        patchSelectedClipColorGrading(selectedClip, {
                                          brightness: Number.parseFloat(e.target.value) || 100,
                                        })
                                      }
                                      className="w-full accent-sky-400"
                                    />
                                  </div>

                                  <div>
                                    <label
                                      htmlFor="edit-clip-contrast"
                                      className="block text-[11px] text-slate-300 mb-0.5"
                                    >
                                      Kontras ({cg.contrast}%)
                                    </label>
                                    <input
                                      id="edit-clip-contrast"
                                      type="range"
                                      min={50}
                                      max={150}
                                      step={2}
                                      value={cg.contrast}
                                      onChange={(e) =>
                                        patchSelectedClipColorGrading(selectedClip, {
                                          contrast: Number.parseFloat(e.target.value) || 100,
                                        })
                                      }
                                      className="w-full accent-sky-400"
                                    />
                                  </div>

                                  <div>
                                    <label
                                      htmlFor="edit-clip-saturation"
                                      className="block text-[11px] text-slate-300 mb-0.5"
                                    >
                                      Saturasi ({cg.saturation}%)
                                    </label>
                                    <input
                                      id="edit-clip-saturation"
                                      type="range"
                                      min={0}
                                      max={200}
                                      step={5}
                                      value={cg.saturation}
                                      onChange={(e) =>
                                        patchSelectedClipColorGrading(selectedClip, {
                                          saturation: Number.parseFloat(e.target.value) || 100,
                                        })
                                      }
                                      className="w-full accent-sky-400"
                                    />
                                  </div>
                                </div>
                              </>
                            );
                          })()}
                        </div>
                      )}

                      {/* Audio Klip untuk voice / music / sfx / video */}
                      {(selectedClip.track === 'voice' ||
                        selectedClip.track === 'music' ||
                        selectedClip.track === 'sfx' ||
                        selectedClip.track === 'video') && (
                        <div className="space-y-2 rounded border border-slate-800 bg-slate-900/50 p-2.5">
                          <p className="text-[11px] font-semibold text-slate-200">
                            Level Audio Klip &amp; Fade
                          </p>
                          {(() => {
                            const aud = selectedClip.audio ?? DEFAULT_CLIP_AUDIO;
                            return (
                              <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 items-center">
                                <div>
                                  <label
                                    htmlFor="edit-clip-volume"
                                    className="block text-[11px] text-slate-300 mb-0.5"
                                  >
                                    Volume Klip ({Math.round(aud.volume * 100)}%)
                                  </label>
                                  <input
                                    id="edit-clip-volume"
                                    type="range"
                                    min={0}
                                    max={1.5}
                                    step={0.05}
                                    value={aud.volume}
                                    onChange={(e) =>
                                      patchSelectedClipAudio(selectedClip, {
                                        volume: Number.parseFloat(e.target.value) || 0,
                                      })
                                    }
                                    className="w-full accent-sky-400"
                                  />
                                </div>

                                <div>
                                  <label
                                    htmlFor="edit-clip-fadein"
                                    className="block text-[11px] text-slate-300 mb-0.5"
                                  >
                                    Fade In (s)
                                  </label>
                                  <input
                                    id="edit-clip-fadein"
                                    type="number"
                                    min={0}
                                    max={10}
                                    step={0.2}
                                    value={aud.fadeInSec}
                                    onChange={(e) => {
                                      const v = Number.parseFloat(e.target.value);
                                      if (Number.isFinite(v) && v >= 0 && v <= 10) {
                                        patchSelectedClipAudio(selectedClip, { fadeInSec: v });
                                      }
                                    }}
                                    className="w-full rounded border border-slate-700 bg-slate-950 px-2 py-1 font-mono text-xs text-slate-100"
                                  />
                                </div>

                                <div>
                                  <label
                                    htmlFor="edit-clip-fadeout"
                                    className="block text-[11px] text-slate-300 mb-0.5"
                                  >
                                    Fade Out (s)
                                  </label>
                                  <input
                                    id="edit-clip-fadeout"
                                    type="number"
                                    min={0}
                                    max={10}
                                    step={0.2}
                                    value={aud.fadeOutSec}
                                    onChange={(e) => {
                                      const v = Number.parseFloat(e.target.value);
                                      if (Number.isFinite(v) && v >= 0 && v <= 10) {
                                        patchSelectedClipAudio(selectedClip, { fadeOutSec: v });
                                      }
                                    }}
                                    className="w-full rounded border border-slate-700 bg-slate-950 px-2 py-1 font-mono text-xs text-slate-100"
                                  />
                                </div>

                                <label
                                  htmlFor="edit-clip-muted"
                                  className="inline-flex items-center gap-1.5 text-[11px] text-slate-200 cursor-pointer pt-3"
                                >
                                  <input
                                    id="edit-clip-muted"
                                    type="checkbox"
                                    checked={aud.muted}
                                    onChange={(e) =>
                                      patchSelectedClipAudio(selectedClip, {
                                        muted: e.target.checked,
                                      })
                                    }
                                    className="h-3.5 w-3.5 accent-rose-400"
                                  />
                                  <span>Bisukan Klip</span>
                                </label>
                              </div>
                            );
                          })()}
                        </div>
                      )}
                    </div>
                  )}
                </div>

                {/* Form Tambah Klip Baru */}
                <form
                  onSubmit={handleAddClip}
                  className="rounded-lg border border-slate-800 bg-slate-950/60 p-4 space-y-3 text-xs"
                >
                  <h3 className="text-sm font-semibold text-slate-100 flex items-center gap-1.5">
                    <Plus className="h-4 w-4 text-sky-400" aria-hidden="true" />
                    <span>Tambah Klip Baru ke Timeline</span>
                  </h3>

                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
                    <div className="space-y-1">
                      <label htmlFor="new-clip-track" className="block text-[11px] text-slate-300">
                        Track
                      </label>
                      <select
                        id="new-clip-track"
                        value={newTrack}
                        onChange={(e) => setNewTrack(e.target.value as EdlTrack)}
                        className="w-full rounded-md border border-slate-700 bg-slate-900 px-2.5 py-1.5 text-slate-100"
                      >
                        {TRACK_ORDER.map((tr) => (
                          <option key={tr} value={tr}>
                            {label(tr)}
                          </option>
                        ))}
                      </select>
                    </div>

                    <div className="space-y-1">
                      <label htmlFor="new-clip-start" className="block text-[11px] text-slate-300">
                        Mulai (detik)
                      </label>
                      <input
                        id="new-clip-start"
                        type="number"
                        min={0}
                        step={0.5}
                        value={newStartSec}
                        onChange={(e) => setNewStartSec(e.target.value)}
                        className="w-full rounded-md border border-slate-700 bg-slate-900 px-2.5 py-1.5 font-mono tabular-nums text-slate-100"
                      />
                    </div>

                    <div className="space-y-1">
                      <label
                        htmlFor="new-clip-duration"
                        className="block text-[11px] text-slate-300"
                      >
                        Durasi (detik)
                      </label>
                      <input
                        id="new-clip-duration"
                        type="number"
                        min={0.1}
                        step={0.1}
                        value={newDurationSec}
                        onChange={(e) => setNewDurationSec(e.target.value)}
                        className="w-full rounded-md border border-slate-700 bg-slate-900 px-2.5 py-1.5 font-mono tabular-nums text-slate-100"
                      />
                    </div>
                  </div>

                  <div className="space-y-1">
                    <label htmlFor="new-clip-label" className="block text-[11px] text-slate-300">
                      Label Klip
                    </label>
                    <input
                      id="new-clip-label"
                      type="text"
                      value={newLabel}
                      onChange={(e) => setNewLabel(e.target.value)}
                      placeholder="Mis. B-roll ruang kerja atau Musik latar tenang"
                      className="w-full rounded-md border border-slate-700 bg-slate-900 px-2.5 py-1.5 text-slate-100"
                    />
                  </div>

                  {newTrack === 'text' || newTrack === 'voice' ? (
                    <div className="grid gap-2.5 sm:grid-cols-3">
                      <div className={newTrack === 'text' ? 'sm:col-span-2 space-y-1' : 'sm:col-span-3 space-y-1'}>
                        <label htmlFor="new-clip-text" className="block text-[11px] text-slate-300">
                          {newTrack === 'text' ? 'Isi Teks Layar' : 'Isi Narasi Voice'}
                        </label>
                        <input
                          id="new-clip-text"
                          type="text"
                          value={newTextContent}
                          onChange={(e) => setNewTextContent(e.target.value)}
                          placeholder={
                            newTrack === 'text' ? 'Teks overlay yang tampil' : 'Teks narasi segmen'
                          }
                          className="w-full rounded-md border border-slate-700 bg-slate-900 px-2.5 py-1.5 text-slate-100"
                        />
                      </div>
                      {newTrack === 'text' && (
                        <div className="space-y-1">
                          <label
                            htmlFor="new-clip-position"
                            className="block text-[11px] text-slate-300"
                          >
                            Posisi Teks
                          </label>
                          <select
                            id="new-clip-position"
                            value={newTextPosition}
                            onChange={(e) => setNewTextPosition(e.target.value as EdlTextPosition)}
                            className="w-full rounded-md border border-slate-700 bg-slate-900 px-2.5 py-1.5 text-slate-100"
                          >
                            {EDL_TEXT_POSITIONS.map((pos) => (
                              <option key={pos} value={pos}>
                                {label(pos)}
                              </option>
                            ))}
                          </select>
                        </div>
                      )}
                    </div>
                  ) : (
                    <div className="space-y-1">
                      <label
                        htmlFor="new-clip-assetsource"
                        className="block text-[11px] text-slate-300"
                      >
                        Deskripsi Kebutuhan Aset (assetSource)
                      </label>
                      <input
                        id="new-clip-assetsource"
                        type="text"
                        value={newAssetSource}
                        onChange={(e) => setNewAssetSource(e.target.value)}
                        placeholder="Mis. Footage stok B-roll kota malam atau SFX transisi whoosh"
                        className="w-full rounded-md border border-slate-700 bg-slate-900 px-2.5 py-1.5 text-slate-100"
                      />
                    </div>
                  )}

                  <button
                    type="submit"
                    className="inline-flex items-center gap-1.5 rounded-lg bg-sky-500 px-3.5 py-2 text-xs font-semibold text-slate-950 hover:bg-sky-400 whitespace-nowrap"
                  >
                    <Plus className="h-3.5 w-3.5" aria-hidden="true" />
                    <span>Tambah Klip</span>
                  </button>
                </form>
              </div>
            </div>
          </Card>

          {/* 6. Subtitle SRT & ASS */}
          <Card
            title="5. Subtitle (SRT & ASS)"
            description="Subtitle dihasilkan dari estimasi timestamp per kalimat pada klip voice (bila tersedia) atau fallback ke waktu section naskah pada track teks EDL."
            headerAction={
              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  disabled={subtitleCues.length === 0}
                  onClick={() => handleDownloadSubtitle('srt')}
                  className="inline-flex items-center gap-1.5 rounded-md bg-sky-500 px-3 py-1.5 text-xs font-semibold text-slate-950 hover:bg-sky-400 disabled:opacity-50 whitespace-nowrap"
                >
                  <Download className="h-3.5 w-3.5" aria-hidden="true" />
                  <span>Unduh Subtitle (.srt)</span>
                </button>
                <button
                  type="button"
                  disabled={subtitleCues.length === 0}
                  onClick={() => handleDownloadSubtitle('ass')}
                  className="inline-flex items-center gap-1.5 rounded-md border border-slate-700 bg-slate-900 px-3 py-1.5 text-xs font-medium text-slate-200 hover:bg-slate-800 disabled:opacity-50 whitespace-nowrap"
                >
                  <Captions className="h-3.5 w-3.5" aria-hidden="true" />
                  <span>Unduh (.ass)</span>
                </button>
              </div>
            }
          >
            {subtitleCues.length === 0 ? (
              <p className="text-xs text-slate-400">
                Subtitle belum tersedia karena belum ada klip teks layar pada timeline EDL.
              </p>
            ) : (
              <div className="space-y-2.5 text-xs">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="text-slate-300">
                    Total segmen subtitle: <strong className="text-slate-100">{subtitleCues.length}</strong>
                  </span>
                  <div className="inline-flex rounded-md border border-slate-800 bg-slate-950 p-0.5">
                    <button
                      type="button"
                      onClick={() => setSubtitleFormatTab('srt')}
                      className={`rounded px-2.5 py-1 text-[11px] font-medium ${
                        subtitleFormatTab === 'srt'
                          ? 'bg-sky-500/20 text-sky-200'
                          : 'text-slate-400 hover:text-slate-200'
                      }`}
                    >
                      Pratinjau SRT
                    </button>
                    <button
                      type="button"
                      onClick={() => setSubtitleFormatTab('ass')}
                      className={`rounded px-2.5 py-1 text-[11px] font-medium ${
                        subtitleFormatTab === 'ass'
                          ? 'bg-sky-500/20 text-sky-200'
                          : 'text-slate-400 hover:text-slate-200'
                      }`}
                    >
                      Pratinjau ASS
                    </button>
                  </div>
                </div>
                <pre className="max-h-48 overflow-auto rounded-lg border border-slate-800 bg-slate-950 p-3 font-mono text-[11px] leading-relaxed text-slate-200">
                  {subtitleFormatTab === 'srt' ? srtContent : assContent}
                </pre>
              </div>
            )}
          </Card>

          {/* 6. Render Video Browser (FFmpeg WASM) & Quality Control Otomatis */}
          <Card
            title="6. Render Video Browser (FFmpeg WASM) & Quality Control Otomatis"
            description="FFmpeg WASM hanya dimuat saat Anda memulai render (lazy-load). Output MP4 (H.264/AAC) divalidasi dan diperiksa otomatis oleh Quality Control sebelum siap diunduh."
            headerAction={
              <div className="flex flex-wrap items-center gap-2">
                {isRendering ? (
                  <button
                    type="button"
                    onClick={handleCancelRender}
                    className="inline-flex items-center gap-1.5 rounded-md border border-rose-500/50 bg-rose-950/60 px-3 py-1.5 text-xs font-semibold text-rose-200 hover:bg-rose-900/70 whitespace-nowrap"
                  >
                    <Square className="h-3.5 w-3.5" aria-hidden="true" />
                    <span>Batalkan Render</span>
                  </button>
                ) : (
                  <button
                    type="button"
                    disabled={activeEdl.totalDurationSec <= 0}
                    onClick={() => void handleStartRender()}
                    className="inline-flex items-center gap-1.5 rounded-md bg-emerald-500 px-3.5 py-1.5 text-xs font-semibold text-slate-950 hover:bg-emerald-400 disabled:opacity-50 whitespace-nowrap"
                  >
                    <Video className="h-3.5 w-3.5" aria-hidden="true" />
                    <span>Render Video (MP4)</span>
                  </button>
                )}
              </div>
            }
          >
            <div className="space-y-4 text-xs">
              {/* Pilihan Format & Resolusi Target */}
              <div className="grid gap-3 sm:grid-cols-3 rounded-lg border border-slate-800 bg-slate-950/70 p-3">
                <div className="space-y-1">
                  <label
                    htmlFor="render-aspect-ratio"
                    className="block text-[11px] font-medium text-slate-300"
                  >
                    Format Aspek Video
                  </label>
                  <select
                    id="render-aspect-ratio"
                    value={activeAspectRatio}
                    disabled={isRendering}
                    onChange={(e) => handleAspectRatioChange(e.target.value as EdlAspectRatio)}
                    className="w-full rounded-md border border-slate-700 bg-slate-900 px-2.5 py-1.5 text-xs text-slate-100 disabled:opacity-60"
                  >
                    {EDL_ASPECT_RATIOS.map((ratio) => (
                      <option key={ratio} value={ratio}>
                        {label(ratio)}
                      </option>
                    ))}
                  </select>
                </div>

                <div className="space-y-1">
                  <label
                    htmlFor="render-resolution-tier"
                    className="block text-[11px] font-medium text-slate-300"
                  >
                    Resolusi Target
                  </label>
                  <select
                    id="render-resolution-tier"
                    value={renderTier}
                    disabled={isRendering}
                    onChange={(e) => setRenderTier(e.target.value as EdlRenderResolutionTier)}
                    className="w-full rounded-md border border-slate-700 bg-slate-900 px-2.5 py-1.5 text-xs text-slate-100 disabled:opacity-60"
                  >
                    {EDL_RENDER_TIERS.map((tierOpt) => (
                      <option key={tierOpt} value={tierOpt}>
                        {tierOpt === '720p' ? 'HD 720p (Cepat di Browser)' : 'Full HD 1080p'}
                      </option>
                    ))}
                  </select>
                </div>

                <div className="space-y-1">
                  <p className="text-[11px] font-medium text-slate-300">Spesifikasi Output Target</p>
                  <p className="rounded-md border border-slate-800 bg-slate-900/70 px-2.5 py-1.5 font-mono text-[11px] text-sky-300 tabular-nums">
                    {renderTargetSpec.width}x{renderTargetSpec.height} · H.264/AAC · {renderTargetSpec.fps}fps
                  </p>
                </div>
              </div>

              {/* Konfirmasi Gerbang QA Final (Label AI & Kebijakan Konten) */}
              <div className="space-y-2 rounded-lg border border-slate-800 bg-slate-950/70 p-3">
                <p className="text-[11px] font-semibold text-slate-200">Konfirmasi Gerbang QA Final</p>
                <div className="grid gap-2 sm:grid-cols-2">
                  <label htmlFor="ai-label-confirm-checkbox" className="flex items-center gap-2 text-xs text-slate-300 cursor-pointer">
                    <input
                      id="ai-label-confirm-checkbox"
                      type="checkbox"
                      checked={Boolean(activeEdl.aiLabelConfirmed)}
                      onChange={(e) => handleToggleAiLabel(e.target.checked)}
                      disabled={isRendering}
                      className="rounded border-slate-700 bg-slate-900 text-sky-500 focus:ring-sky-500"
                    />
                    <span>Label Konten Sintetis / AI</span>
                  </label>
                  <label htmlFor="content-policy-confirm-checkbox" className="flex items-center gap-2 text-xs text-slate-300 cursor-pointer">
                    <input
                      id="content-policy-confirm-checkbox"
                      type="checkbox"
                      checked={Boolean(activeEdl.contentPolicyConfirmed)}
                      onChange={(e) => handleToggleContentPolicy(e.target.checked)}
                      disabled={isRendering}
                      className="rounded border-slate-700 bg-slate-900 text-sky-500 focus:ring-sky-500"
                    />
                    <span>Kepatuhan Kebijakan Konten AI YouTube</span>
                  </label>
                </div>
              </div>

              {/* Progres Render Jujur */}
              {isRendering && (
                <div
                  role="status"
                  aria-live="polite"
                  className="rounded-lg border border-sky-500/40 bg-sky-950/30 p-3 space-y-2"
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="inline-flex items-center gap-1.5 font-medium text-sky-200">
                      <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
                      <span>{renderProgress.step || 'Merender video...'}</span>
                    </span>
                    <span className="font-mono font-semibold tabular-nums text-sky-300">
                      {renderProgress.percent}%
                    </span>
                  </div>
                  <div className="h-2 w-full overflow-hidden rounded-full bg-slate-800">
                    <div
                      className="h-full bg-sky-400 transition-all duration-200"
                      style={{ width: `${Math.min(100, Math.max(0, renderProgress.percent))}%` }}
                    />
                  </div>
                </div>
              )}

              {/* Error Jujur saat FFmpeg gagal atau output tidak valid */}
              {renderError && (
                <Banner
                  tone="danger"
                  title="Render Video Gagal / Tidak Lolos Validasi"
                  message={renderError}
                  onDismiss={() => setRenderError(null)}
                />
              )}

              {/* Peringatan bila EDL diubah setelah render */}
              {renderedVideo && renderStale && (
                <Banner
                  tone="warning"
                  title="EDL Berubah Setelah Render Terakhir"
                  message="Timeline EDL telah diperbarui. Jalankan ulang 'Render Video (MP4)' agar file video hasil render dan laporan QC mencerminkan perubahan terbaru."
                />
              )}

              {/* Pratinjau File Video Hasil Render Nyata */}
              {renderedVideo && (
                <div className="rounded-lg border border-emerald-500/30 bg-slate-950/80 p-3 space-y-2.5">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <p className="font-semibold text-emerald-200 inline-flex items-center gap-1.5">
                      <CheckCircle2 className="h-4 w-4 text-emerald-400" aria-hidden="true" />
                      <span>Output Video Tervalidasi ({renderedVideo.fileName})</span>
                    </p>
                    <span className="font-mono text-[11px] text-slate-300 tabular-nums">
                      {renderedVideo.probe.videoStream.width}x{renderedVideo.probe.videoStream.height} ·{' '}
                      {renderedVideo.probe.durationSec.toFixed(1)}s ·{' '}
                      {formatBytes(renderedVideo.blob.size)} ·{' '}
                      {renderedVideo.probe.videoStream.codecName || 'h264'}/
                      {renderedVideo.probe.audioStream.codecName || 'aac'}
                    </span>
                  </div>
                  <video
                    controls
                    src={renderedVideo.objectUrl}
                    aria-label="Pemutar hasil render MP4"
                    className="max-h-72 w-full rounded border border-slate-800 bg-black"
                  />
                </div>
              )}

              {/* Laporan Quality Control Otomatis */}
              {qcReport ? (
                <div
                  data-testid="qc-report-panel"
                  className="rounded-lg border border-slate-800 bg-slate-950/70 p-3.5 space-y-3"
                >
                  <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-800 pb-2.5">
                    <div className="flex items-center gap-2">
                      {qcReport.verdict === 'PASS' ? (
                        <ShieldCheck className="h-4 w-4 text-emerald-400" aria-hidden="true" />
                      ) : qcReport.verdict === 'PASS WITH WARNINGS' ? (
                        <AlertTriangle className="h-4 w-4 text-amber-400" aria-hidden="true" />
                      ) : (
                        <ShieldAlert className="h-4 w-4 text-rose-400" aria-hidden="true" />
                      )}
                      <h3 className="font-semibold text-slate-100">
                        Verdict Quality Control Otomatis
                      </h3>
                    </div>
                    <span
                      data-testid="qc-verdict-badge"
                      className={`inline-flex items-center rounded-full border px-2.5 py-0.5 text-[11px] font-semibold ${
                        qcReport.verdict === 'PASS'
                          ? 'border-emerald-500/40 bg-emerald-500/15 text-emerald-200'
                          : qcReport.verdict === 'PASS WITH WARNINGS'
                          ? 'border-amber-500/40 bg-amber-500/15 text-amber-200'
                          : 'border-rose-500/40 bg-rose-500/15 text-rose-200'
                      }`}
                    >
                      {qcReport.verdict}
                    </span>
                  </div>

                  <p className="text-slate-200">{qcReport.summary}</p>

                  <div className="grid gap-2 sm:grid-cols-4 text-[11px]">
                    <div className="rounded border border-slate-800 bg-slate-900/60 p-2">
                      <p className="text-slate-400">Resolusi</p>
                      <p className="font-mono text-slate-100 tabular-nums">
                        {qcReport.metrics.width}x{qcReport.metrics.height} (target{' '}
                        {qcReport.metrics.targetWidth}x{qcReport.metrics.targetHeight})
                      </p>
                    </div>
                    <div className="rounded border border-slate-800 bg-slate-900/60 p-2">
                      <p className="text-slate-400">Durasi vs EDL</p>
                      <p className="font-mono text-slate-100 tabular-nums">
                        {qcReport.metrics.durationSec.toFixed(2)}s /{' '}
                        {qcReport.metrics.edlDurationSec.toFixed(2)}s (±
                        {qcReport.metrics.durationDeltaSec.toFixed(2)}s)
                      </p>
                    </div>
                    <div className="rounded border border-slate-800 bg-slate-900/60 p-2">
                      <p className="text-slate-400">Audio Stream &amp; Level</p>
                      <p className="font-mono text-slate-100 tabular-nums">
                        {qcReport.metrics.hasAudioStream
                          ? qcReport.metrics.meanVolumeDb !== null
                            ? `Ada (mean ${qcReport.metrics.meanVolumeDb.toFixed(1)} dB)`
                            : 'Ada (level belum terukur)'
                          : 'Tidak ada audio'}
                      </p>
                    </div>
                    <div className="rounded border border-slate-800 bg-slate-900/60 p-2">
                      <p className="text-slate-400">Subtitle Tersinkron</p>
                      <p className="font-mono text-slate-100 tabular-nums">
                        {qcReport.metrics.subtitleCount} segmen
                      </p>
                    </div>
                  </div>

                  {qcReport.findings.length === 0 ? (
                    <p className="text-[11px] text-emerald-300">
                      Tidak ditemukan temuan masalah pada resolusi, durasi, audio, maupun sinkronisasi subtitle.
                    </p>
                  ) : (
                    <ul className="space-y-2">
                      {qcReport.findings.map((finding) => (
                        <li
                          key={finding.id}
                          className="rounded border border-slate-800 bg-slate-900/70 p-2.5 flex flex-wrap items-start justify-between gap-2"
                        >
                          <div className="space-y-1 min-w-0 flex-1">
                            <div className="flex flex-wrap items-center gap-1.5">
                              <StatusBadge value={finding.severity} kind="severity" />
                              <span className="rounded border border-slate-700 bg-slate-950 px-1.5 py-0.5 text-[10px] font-medium text-slate-300">
                                {label(finding.category)}
                              </span>
                              <span className="font-mono text-[11px] tabular-nums text-sky-300">
                                @{finding.timecode}
                              </span>
                              <span
                                className={`text-[10px] font-medium px-1.5 py-0.5 rounded ${
                                  finding.autoFixable
                                    ? 'bg-emerald-500/15 text-emerald-200'
                                    : 'bg-slate-800 text-slate-400'
                                }`}
                              >
                                {finding.autoFixable ? 'Bisa Auto-Fix' : 'Perlu Manual'}
                              </span>
                            </div>
                            <p className="font-medium text-slate-100">{finding.title}</p>
                            <p className="text-[11px] text-slate-400">{finding.detail}</p>
                          </div>
                          {finding.autoFixable && (
                            <button
                              type="button"
                              onClick={() => handleApplyQcAutoFix(finding)}
                              className="inline-flex items-center gap-1 rounded border border-emerald-500/40 bg-emerald-500/15 px-2.5 py-1 text-[11px] font-medium text-emerald-200 hover:bg-emerald-500/25 shrink-0"
                            >
                              <Wrench className="h-3 w-3" aria-hidden="true" />
                              <span>Auto-Fix</span>
                            </button>
                          )}
                        </li>
                      ))}
                    </ul>
                  )}
                </div>
              ) : (
                <div className="rounded-lg border border-slate-800 bg-slate-950/50 px-3 py-2.5 text-[11px] text-slate-400 flex items-center gap-2">
                  <AlertCircle className="h-4 w-4 text-slate-500 shrink-0" aria-hidden="true" />
                  <span>
                    Status Quality Control: belum tersedia. Klik <strong>Render Video (MP4)</strong> untuk merender di browser lalu memverifikasi resolusi, durasi, audio, dan sinkronisasi subtitle.
                  </span>
                </div>
              )}
            </div>
          </Card>

          {/* 7. Export Center */}
          <Card
            title="7. Export Center"
            description="Unduh paket produksi akhir: video MP4 tervalidasi, file subtitle SRT/ASS, dan EDL JSON. Setiap format menampilkan status ketersediaan yang jujur."
          >
            {hasMockTtsInEdl(activeEdl) && (
              <div
                role="status"
                className="mb-3 flex items-start gap-2 rounded-lg border border-amber-500/40 bg-amber-950/40 px-3 py-2 text-xs text-amber-100"
              >
                <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-amber-300" aria-hidden="true" />
                <span>
                  <strong>Catatan Audio [SIMULASI MOCK]:</strong> Paket ekspor ini memakai audio narasi mock (bukan suara narasi asli). Valid untuk pengujian pipeline; ganti dengan suara asli/OpenRouter sebelum publikasi.
                </span>
              </div>
            )}
            <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4 text-xs">
              {/* MP4 Video */}
              <div className="rounded-lg border border-slate-800 bg-slate-950/70 p-3 flex flex-col justify-between gap-3">
                <div className="space-y-1">
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-semibold text-slate-100 inline-flex items-center gap-1.5">
                      <Film className="h-3.5 w-3.5 text-sky-400" aria-hidden="true" />
                      <span>Video MP4 (H.264/AAC)</span>
                    </span>
                    {renderedVideo ? (
                      <CheckCircle2 className="h-3.5 w-3.5 text-emerald-400" aria-hidden="true" />
                    ) : (
                      <XCircle className="h-3.5 w-3.5 text-slate-500" aria-hidden="true" />
                    )}
                  </div>
                  <p className="text-[11px] text-slate-400">
                    {renderedVideo
                      ? `Tersedia: ${renderedVideo.target.width}x${renderedVideo.target.height} (${formatBytes(
                          renderedVideo.blob.size
                        )})${hasMockTtsInEdl(activeEdl) ? ' · Audio: [SIMULASI MOCK] (bukan suara asli)' : ''}${renderStale ? ' · EDL berubah, disarankan render ulang' : ''}`
                      : renderError
                      ? 'belum tersedia (render terakhir gagal/ditolak validasi)'
                      : 'belum tersedia — jalankan Render Video (MP4) di atas'}
                  </p>
                </div>
                <button
                  type="button"
                  disabled={!renderedVideo || qcReport?.verdict === 'REJECT'}
                  onClick={handleDownloadRenderedVideo}
                  className="inline-flex items-center justify-center gap-1.5 rounded-md bg-emerald-500 px-3 py-1.5 text-xs font-semibold text-slate-950 hover:bg-emerald-400 disabled:opacity-45"
                >
                  <Download className="h-3.5 w-3.5" aria-hidden="true" />
                  <span>Unduh Video (.mp4)</span>
                </button>
              </div>

              {/* SRT */}
              <div className="rounded-lg border border-slate-800 bg-slate-950/70 p-3 flex flex-col justify-between gap-3">
                <div className="space-y-1">
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-semibold text-slate-100 inline-flex items-center gap-1.5">
                      <Captions className="h-3.5 w-3.5 text-sky-400" aria-hidden="true" />
                      <span>Subtitle (.srt)</span>
                    </span>
                    {subtitleCues.length > 0 ? (
                      <CheckCircle2 className="h-3.5 w-3.5 text-emerald-400" aria-hidden="true" />
                    ) : (
                      <XCircle className="h-3.5 w-3.5 text-slate-500" aria-hidden="true" />
                    )}
                  </div>
                  <p className="text-[11px] text-slate-400">
                    {subtitleCues.length > 0
                      ? `Tersedia: ${subtitleCues.length} segmen teks`
                      : 'belum tersedia — belum ada klip teks layar pada EDL'}
                  </p>
                </div>
                <button
                  type="button"
                  disabled={subtitleCues.length === 0}
                  onClick={() => handleDownloadSubtitle('srt')}
                  className="inline-flex items-center justify-center gap-1.5 rounded-md bg-sky-500 px-3 py-1.5 text-xs font-semibold text-slate-950 hover:bg-sky-400 disabled:opacity-45"
                >
                  <Download className="h-3.5 w-3.5" aria-hidden="true" />
                  <span>Ekspor (.srt)</span>
                </button>
              </div>

              {/* ASS */}
              <div className="rounded-lg border border-slate-800 bg-slate-950/70 p-3 flex flex-col justify-between gap-3">
                <div className="space-y-1">
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-semibold text-slate-100 inline-flex items-center gap-1.5">
                      <Captions className="h-3.5 w-3.5 text-indigo-400" aria-hidden="true" />
                      <span>Subtitle (.ass)</span>
                    </span>
                    {subtitleCues.length > 0 ? (
                      <CheckCircle2 className="h-3.5 w-3.5 text-emerald-400" aria-hidden="true" />
                    ) : (
                      <XCircle className="h-3.5 w-3.5 text-slate-500" aria-hidden="true" />
                    )}
                  </div>
                  <p className="text-[11px] text-slate-400">
                    {subtitleCues.length > 0
                      ? `Tersedia: ${subtitleCues.length} segmen (${label(activeAspectRatio)})`
                      : 'belum tersedia — belum ada klip teks layar pada EDL'}
                  </p>
                </div>
                <button
                  type="button"
                  disabled={subtitleCues.length === 0}
                  onClick={() => handleDownloadSubtitle('ass')}
                  className="inline-flex items-center justify-center gap-1.5 rounded-md border border-slate-700 bg-slate-900 px-3 py-1.5 text-xs font-medium text-slate-100 hover:bg-slate-800 disabled:opacity-45"
                >
                  <Download className="h-3.5 w-3.5" aria-hidden="true" />
                  <span>Ekspor (.ass)</span>
                </button>
              </div>

              {/* EDL JSON */}
              <div className="rounded-lg border border-slate-800 bg-slate-950/70 p-3 flex flex-col justify-between gap-3">
                <div className="space-y-1">
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-semibold text-slate-100 inline-flex items-center gap-1.5">
                      <FileJson className="h-3.5 w-3.5 text-amber-400" aria-hidden="true" />
                      <span>EDL Proyek (.json)</span>
                    </span>
                    <CheckCircle2 className="h-3.5 w-3.5 text-emerald-400" aria-hidden="true" />
                  </div>
                  <p className="text-[11px] text-slate-400">
                    Tersedia: {activeEdl.clips.length} klip · {activeEdl.totalDurationSec.toFixed(1)}s (tervalidasi Zod)
                  </p>
                </div>
                <button
                  type="button"
                  onClick={handleDownloadEdlJson}
                  className="inline-flex items-center justify-center gap-1.5 rounded-md border border-slate-700 bg-slate-900 px-3 py-1.5 text-xs font-medium text-slate-100 hover:bg-slate-800"
                >
                  <Download className="h-3.5 w-3.5" aria-hidden="true" />
                  <span>Unduh EDL (.json)</span>
                </button>
              </div>
            </div>

            {qcReport?.verdict === 'REJECT' && finalQaBlock.reasons.length > 0 && (
              <div
                role="alert"
                className="mt-3 rounded-lg border border-rose-500/40 bg-rose-950/60 px-3.5 py-2.5 text-xs text-rose-100 space-y-1"
              >
                <p className="font-semibold flex items-center gap-1.5">
                  <ShieldAlert className="h-4 w-4 text-rose-300 shrink-0" aria-hidden="true" />
                  <span>Gerbang QA Final Memblokir Publikasi &amp; Export MP4</span>
                </p>
                <ul className="list-disc pl-5 text-[11px] text-rose-200">
                  {finalQaBlock.reasons.map((reason, idx) => (
                    <li key={idx}>{reason}</li>
                  ))}
                </ul>
              </div>
            )}
          </Card>

          {/* 8. Metadata Upload (Langkah 12 — Teks Salin-Tempel Manual) */}
          {uploadMetadata && (
            <Card
              title="8. Metadata Upload YouTube Studio (Langkah 12 — Salin Manual)"
              description="Teks judul, deskripsi, tag, dan chapter otomatis dari timestamp kalimat TTS. Upload ke YouTube/TikTok dilakukan manual (tanpa API otomatis)."
              headerAction={
                <button
                  type="button"
                  onClick={() =>
                    void handleCopyMetadataBlock('Semua Metadata Upload', uploadMetadata.copyPasteBlock)
                  }
                  className="inline-flex items-center gap-1.5 rounded-md bg-sky-500 px-3 py-1.5 text-xs font-semibold text-slate-950 hover:bg-sky-400 whitespace-nowrap"
                >
                  <Copy className="h-3.5 w-3.5" aria-hidden="true" />
                  <span>Salin Semua Teks</span>
                </button>
              }
            >
              <div className="space-y-3 text-xs">
                {uploadMetadata.hasMockTtsAudio && (
                  <div
                    role="status"
                    className="flex items-start gap-2 rounded-lg border border-amber-500/40 bg-amber-950/40 px-3 py-2 text-xs text-amber-100"
                  >
                    <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-amber-300" aria-hidden="true" />
                    <span>
                      <strong>Audio [SIMULASI MOCK]:</strong> Klip voice pada EDL ini memakai audio placeholder sunyi mock — bukan suara narasi asli.
                    </span>
                  </div>
                )}
                {copiedMetadataMsg && (
                  <p className="text-emerald-300 font-medium">{copiedMetadataMsg}</p>
                )}
                <div className="grid gap-3 md:grid-cols-2">
                  <div className="rounded-lg border border-slate-800 bg-slate-950/70 p-3 space-y-1">
                    <div className="flex items-center justify-between">
                      <span className="font-semibold text-slate-200 flex items-center gap-1.5">
                        <FileText className="h-3.5 w-3.5 text-sky-400" aria-hidden="true" />
                        <span>Judul &amp; Tag</span>
                      </span>
                      <button
                        type="button"
                        onClick={() => void handleCopyMetadataBlock('Tag', uploadMetadata.tagsText)}
                        className="text-[11px] text-sky-300 hover:underline"
                      >
                        Salin Tag
                      </button>
                    </div>
                    <p className="text-slate-100 font-medium">{uploadMetadata.title}</p>
                    <p className="text-[11px] text-slate-400">
                      Tag: {uploadMetadata.tagsText || '(Kosong)'}
                    </p>
                    <p className="text-[10px] text-slate-500">
                      Sumber Chapter:{' '}
                      {uploadMetadata.usedTtsSentenceTimestamps || uploadMetadata.hasMockTtsAudio
                        ? TTS_TIMESTAMP_ESTIMATE_LABEL
                        : 'Fallback waktu section/klip EDL'}
                    </p>
                  </div>

                  <div className="rounded-lg border border-slate-800 bg-slate-950/70 p-3 space-y-1">
                    <div className="flex items-center justify-between">
                      <span className="font-semibold text-slate-200">Chapters ({uploadMetadata.chapters.length})</span>
                      <button
                        type="button"
                        onClick={() =>
                          void handleCopyMetadataBlock('Chapters', uploadMetadata.chaptersText)
                        }
                        className="text-[11px] text-sky-300 hover:underline"
                      >
                        Salin Chapters
                      </button>
                    </div>
                    <pre className="max-h-28 overflow-auto font-mono text-[11px] text-slate-300 whitespace-pre-wrap">
                      {uploadMetadata.chaptersText || '(Belum ada chapter)'}
                    </pre>
                  </div>
                </div>

                <div className="rounded-lg border border-slate-800 bg-slate-950/70 p-3 space-y-1">
                  <div className="flex items-center justify-between">
                    <span className="font-semibold text-slate-200">Deskripsi Lengkap Siap Tempel</span>
                    <button
                      type="button"
                      onClick={() =>
                        void handleCopyMetadataBlock('Deskripsi', uploadMetadata.description)
                      }
                      className="text-[11px] text-sky-300 hover:underline"
                    >
                      Salin Deskripsi
                    </button>
                  </div>
                  <pre className="max-h-36 overflow-auto font-mono text-[11px] text-slate-200 whitespace-pre-wrap">
                    {uploadMetadata.description}
                  </pre>
                </div>
              </div>
            </Card>
          )}

          {/* 9. Shorts QA Stub (Langkah 13) */}
          {shortsQaReport && (
            <Card
              title="9. Shorts QA Stub (Langkah 13)"
              description="Pemeriksaan cepat kesiapan format Shorts: durasi <= 60 detik, rasio vertikal 9:16, hook di 30 detik pertama, dan subtitle terbaca."
              headerAction={
                <span
                  className={`inline-flex items-center rounded-full border px-2.5 py-0.5 text-[11px] font-semibold uppercase ${
                    shortsQaReport.status === 'pass'
                      ? 'border-emerald-500/40 bg-emerald-500/15 text-emerald-200'
                      : 'border-rose-500/40 bg-rose-500/15 text-rose-200'
                  }`}
                >
                  {shortsQaReport.status}
                </span>
              }
            >
              <div className="grid gap-2.5 sm:grid-cols-2 lg:grid-cols-4 text-xs">
                {shortsQaReport.items.map((item) => (
                  <div
                    key={item.id}
                    className={`rounded-lg border p-3 space-y-1 ${
                      item.status === 'pass'
                        ? 'border-emerald-500/30 bg-emerald-950/20'
                        : 'border-rose-500/40 bg-rose-950/30'
                    }`}
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-semibold text-slate-100">{item.label}</span>
                      <span
                        className={`font-mono text-[10px] font-bold uppercase ${
                          item.status === 'pass' ? 'text-emerald-300' : 'text-rose-300'
                        }`}
                      >
                        {item.status}
                      </span>
                    </div>
                    <p className="text-[11px] text-slate-300">{item.detail}</p>
                  </div>
                ))}
              </div>
            </Card>
          )}

          {/* Ringkasan Status Workflow v2 */}
          <WorkflowV2Status steps={workflowV2Steps} />
        </>
      ) : (
        <Card
          title="Belum Ada EDL Aktif"
          description="Pilih paket riwayat di atas lalu klik 'Impor Paket ke EDL', atau klik 'Buat EDL Kosong' untuk mulai merakit timeline."
        >
          <p className="text-xs text-slate-400">
            Status proyek EDL: belum tersedia. Setelah EDL dibuat, Anda dapat mengelola kebutuhan aset per shot di IndexedDB, mengedit timeline multitrack, dan memutar pratinjau komposisi di browser.
          </p>
        </Card>
      )}
    </div>
  );
};
