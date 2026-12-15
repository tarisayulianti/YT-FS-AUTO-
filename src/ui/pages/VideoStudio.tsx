import React, { useEffect, useMemo, useState } from 'react';
import { Calculator, CheckCircle2, Clapperboard, Image as ImageIcon, Loader2, Play, ShieldAlert, Sparkles, XCircle } from 'lucide-react';
import { PIPELINE_STEP_IDS } from '../../../shared/constants';
import {
  isShortFormPlatform,
  type OrchestratorOutput,
  type PackagingOutput,
  type ScriptwriterOutput,
  type VisualOutput,
} from '../../../shared/agentSchemas';
import {
  evaluateNicheValidation,
  resolveNicheLabel,
} from '../../../shared/nicheValidationConfig';
import { buildAnalyticsSummary } from '../../../shared/analyticsLoop';
import { defaultAspectRatioForPlatform, type EdlProject } from '../../../shared/edl';
import { evaluateShortsQa } from '../../../shared/shortsQa';
import { generateUploadMetadata } from '../../../shared/uploadMetadata';
import type {
  PipelineStepId,
  Platform,
  RunInput,
  VoiceSource,
} from '../../../shared/schemas';
import {
  ResearchResultSchema,
  type ResearchContext,
} from '../../../shared/researchContext';
import {
  buildResearchCacheEntry,
  validateResearchCache,
  type ResearchCacheEntry,
} from '../../../shared/researchCache';
import {
  clearResearchCache,
  loadResearchCache,
  saveResearchCache,
} from '../../state/researchCache';
import {
  clampTitleToPackagingLimit,
  generateDraftTitleThumbnailOptions,
  hasFinalTitleThumbnailEvidence,
  isDraftTitleThumbnailStale,
  prepareFinalTitleThumbnailReview,
  titleThumbnailViolations,
  toDraftTitleThumbnailBrief,
  type DraftTitleThumbnail,
  type ThumbnailConceptDraft,
} from '../../../shared/titleThumbnail';
import { estimateCalls } from '../../agents/dependencies';
import { isPipelineLocked } from '../../agents/pipeline';
import { label } from '../../config/labels';
import { PROFILE_OPTIONS } from '../../config/presets';
import { checkPipelineConfigsAgainstServerPolicy, ensureProviderStatus, getCachedProviderStatus, subscribeProviderStatusCache } from '../../state/modelPolicyGuard';
import { DEFAULT_TTS_CONFIG } from '../../state/defaults';
import {
  resolveVoiceSource,
  validateElevenLabsVoiceChoice,
  voiceSourceFallbackNote,
} from '../../../shared/voiceSource';
import { usePipeline } from '../../state/pipelineContext';
import { currentProfileLabel, firstChannelProfileId, useStore } from '../../state/store';
import {
  filterByActiveProfile,
  formatProfileLabel,
} from '../../../shared/profileLabel';
import {
  ACTORS_CHANGED_EVENT,
  ACTORS_STORAGE_KEY,
  loadActorsWithStatus,
} from '../../state/actors';
import { MAX_SELECTED_ACTORS } from '../../../shared/production';
import {
  CONTENT_MODE_OPTIONS,
  resolveContentMode,
  type ContentMode,
} from '../../../shared/contentMode';
import {
  CONTENT_PACKAGE_STORAGE_KEY,
  readStoredContentPackageId,
  resolveContentPackage,
} from '../../../shared/contentPackages';
import { listAssetsForProject, toAssetMeta, type MediaAssetMeta } from '../../state/assetManager';
import {
  KEYFRAME_ASSET_PROJECT_ID,
  keyframeAssetClipId,
} from '../../../shared/keyframeRequest';
import { KEYFRAME_CHANGED_EVENT } from '../../state/keyframeEvents';
import { loadKeyframesForPlan } from '../../state/keyframeGenerator';
import {
  buildDreaminaPackageEntries,
  createStoredZip,
  dreaminaPackageFilename,
  dreaminaPackageReadiness,
} from '../../../shared/dreaminaPackage';
import {
  DREAMINA_UNLIMITED_PROMO,
  isDreaminaPromoActive,
} from '../../../shared/dreaminaConfig';
import { loadTimelineState } from '../../state/timelineEngine';
import {
  ActiveChannelSummary,
  resolveVisualStyleSummaryLabel,
} from '../components/ActiveChannelSummary';
import { Card } from '../components/Card';
import { SelectField } from '../components/FormFields';
import { HistoryPanel } from '../components/HistoryPanel';
import { StatusBadge } from '../components/StatusBadge';
import { StepList } from '../components/StepList';
import { WorkflowV2Status } from '../components/WorkflowV2Status';
import { Tabs, type TabItem } from '../components/Tabs';
import { Tooltip } from '../components/Tooltip';
import { AgentOutput } from '../renderers/AgentOutput';
import { SAMPLE_SCRIPT_SCENE, SAMPLE_TOPIC } from '../sampleExamples';
import { mapPipelineToWorkflowV2, deriveWorkflowAssetPresence } from '../../../shared/workflowV2';

/** Pilihan aktor tersimpan di localStorage supaya tidak hilang saat pindah tab/halaman. */
export const SELECTED_ACTORS_STORAGE_KEY = 'faceless_studio_selected_actors_v1';

function loadSelectedActorIds(): string[] {
  if (typeof window === 'undefined' || !window.localStorage) return [];
  try {
    const raw = window.localStorage.getItem(SELECTED_ACTORS_STORAGE_KEY);
    if (!raw) return [];
    const parsed: unknown = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed.filter((id): id is string => typeof id === 'string');
  } catch {
    return [];
  }
}

export const VideoStudio: React.FC = () => {
  const { state, dispatch } = useStore();
  const {
    isBusy,
    pipelineError,
    startPipeline,
    resumePipeline,
    retryPipelineStep,
    skipPipelineStep,
    cancelPipeline,
    dismissPipelineError,
  } = usePipeline();

  const isRefVisualActive =
    state.profile.visualStyle.mode === 'reference' ||
    (state.profile.visualStyle.mode === 'template' &&
      state.profile.visualStyle.template === 'Berdasarkan referensi kreator');

  const profileLabel = currentProfileLabel(state);
  const firstProfileId = firstChannelProfileId(state);
  const visibleStyleProfiles = filterByActiveProfile(
    state.styleProfiles,
    (sp) => sp.profileLabel,
    state.activeChannelProfileId,
    firstProfileId
  );
  const scopedAnalyticsEntries = filterByActiveProfile(
    state.analyticsEntries ?? [],
    (entry) => entry.profileLabel,
    state.activeChannelProfileId,
    firstProfileId
  );
  const defaultStyleId =
    isRefVisualActive &&
    state.profile.visualStyle.defaultStyleProfileId &&
    visibleStyleProfiles.some((sp) => sp.id === state.profile.visualStyle.defaultStyleProfileId)
      ? state.profile.visualStyle.defaultStyleProfileId
      : '';

  const [topic, setTopic] = useState(state.draftRunInput?.topic ?? '');
  const [targetPlatform, setTargetPlatform] = useState<Platform>(
    state.draftRunInput?.targetPlatform ?? state.profile.platform ?? 'youtube_shorts'
  );
  const [includeResearch, setIncludeResearch] = useState<boolean>(
    state.draftRunInput?.includeResearch ?? false
  );

  // Sumber suara episode ini (per episode, bukan global). null = belum pilih
  // eksplisit → pakai default otomatis (ElevenLabs bila kunci ada, bila
  // tidak suara video generate). Status kunci dibaca dari cache status
  // provider (boolean saja, nilai kunci tidak pernah sampai ke browser).
  const [voiceSourceChoice, setVoiceSourceChoice] = useState<VoiceSource | null>(
    () => state.draftRunInput?.voiceSource ?? null
  );
  const [elevenLabsKeyConfigured, setElevenLabsKeyConfigured] = useState<boolean | null>(
    () => getCachedProviderStatus()?.elevenLabs?.keyConfigured ?? null
  );
  useEffect(() => {
    const refreshKeyStatus = () => {
      setElevenLabsKeyConfigured(
        getCachedProviderStatus()?.elevenLabs?.keyConfigured ?? null
      );
    };
    refreshKeyStatus();
    return subscribeProviderStatusCache(refreshKeyStatus);
  }, []);
  // Voice ID hanya berlaku sebagai Voice ID ElevenLabs bila provider TTS
  // memang ElevenLabs; suara OpenRouter (mis. Zephyr/alloy) bukan Voice ID.
  const ttsCfgForVoice = state.ttsConfig ?? DEFAULT_TTS_CONFIG;
  const elevenLabsVoiceIdForResolve =
    ttsCfgForVoice.providerId === 'elevenlabs' ? ttsCfgForVoice.voice : '';
  const effectiveVoiceSource = resolveVoiceSource(voiceSourceChoice, {
    elevenLabsKeyConfigured,
    elevenLabsVoiceId: elevenLabsVoiceIdForResolve,
  });
  const voiceAutoNote =
    voiceSourceChoice !== null
      ? null
      : effectiveVoiceSource === 'elevenlabs'
        ? 'Otomatis memakai suara ElevenLabs: kunci terdeteksi di server dan Voice ID terisi.'
        : elevenLabsKeyConfigured === true
          ? 'Otomatis ke suara video generate: Voice ID ElevenLabs masih kosong di Pengaturan Model.'
          : voiceSourceFallbackNote({
              elevenLabsKeyConfigured,
              elevenLabsVoiceId: elevenLabsVoiceIdForResolve,
            });
  const [contentMode, setContentMode] = useState<ContentMode>(() =>
    resolveContentMode({
      explicit: state.draftRunInput?.contentMode,
      profile: state.profile,
    })
  );
  const [styleProfileId, setStyleProfileId] = useState<string>(
    state.draftRunInput?.styleProfileId ?? defaultStyleId
  );

  // Paket konten aktif (langkah 1 Persiapan): dibaca dari localStorage yang
  // sama dengan halaman Paket Konten, disegarkan bila berubah di tab lain.
  const [activePackageId, setActivePackageId] = useState<string>(() =>
    readStoredContentPackageId()
  );
  useEffect(() => {
    const refreshPackage = () => setActivePackageId(readStoredContentPackageId());
    const onStorage = (e: StorageEvent) => {
      if (e.key === CONTENT_PACKAGE_STORAGE_KEY) refreshPackage();
    };
    window.addEventListener('storage', onStorage);
    window.addEventListener('focus', refreshPackage);
    return () => {
      window.removeEventListener('storage', onStorage);
      window.removeEventListener('focus', refreshPackage);
    };
  }, []);
  const activePackage =
    resolveContentPackage(activePackageId) ?? resolveContentPackage('shorts-drama')!;
  const packageAspectMismatch =
    activePackage.aspectRatio !== defaultAspectRatioForPlatform(targetPlatform);

  const [actorLoad, setActorLoad] = useState(() => loadActorsWithStatus());
  const savedActors = actorLoad.actors;
  useEffect(() => {
    const reloadActors = () => setActorLoad(loadActorsWithStatus());
    const onStorage = (e: StorageEvent) => {
      if (e.key === ACTORS_STORAGE_KEY) reloadActors();
    };
    window.addEventListener(ACTORS_CHANGED_EVENT, reloadActors);
    window.addEventListener('storage', onStorage);
    return () => {
      window.removeEventListener(ACTORS_CHANGED_EVENT, reloadActors);
      window.removeEventListener('storage', onStorage);
    };
  }, []);
  const [selectedActorIds, setSelectedActorIds] = useState<string[]>(() =>
    loadSelectedActorIds()
  );
  // Simpan pilihan aktor setiap berubah; pangkas ID aktor yang sudah dihapus.
  useEffect(() => {
    if (typeof window === 'undefined' || !window.localStorage) return;
    try {
      window.localStorage.setItem(
        SELECTED_ACTORS_STORAGE_KEY,
        JSON.stringify(selectedActorIds)
      );
    } catch {
      // localStorage penuh/tidak tersedia: pilihan tetap hidup selama sesi ini.
    }
  }, [selectedActorIds]);
  useEffect(() => {
    setSelectedActorIds((prev) => {
      const kept = prev.filter((id) => savedActors.some((a) => a.id === id));
      return kept.length === prev.length ? prev : kept;
    });
  }, [savedActors]);
  const [selectedStep, setSelectedStep] = useState<PipelineStepId>('scriptwriter');
  const [formError, setFormError] = useState<string | null>(null);
  const [dreaminaDownloadBusy, setDreaminaDownloadBusy] = useState(false);
  const [dreaminaDownloadMsg, setDreaminaDownloadMsg] = useState<string | null>(null);

  // Tahap 3 (Langkah 4 & 10): Draft & Final Judul + Konsep Thumbnail
  const [draftPackage, setDraftPackage] = useState<DraftTitleThumbnail | null>(null);
  // Hasil riset utuh dari halaman Ide (bila ada) untuk diteruskan ke Penulis.
  const [researchContext, setResearchContext] = useState<ResearchContext | null>(null);
  const [researchCache, setResearchCache] = useState<ResearchCacheEntry | null>(() =>
    loadResearchCache(state.activeChannelProfileId, firstChannelProfileId(state))
  );
  useEffect(() => {
    setResearchCache(loadResearchCache(state.activeChannelProfileId, firstProfileId));
    // Draft/konteks riset profil sebelumnya tidak bocor.
    setDraftPackage(null);
    setResearchContext(null);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [state.activeChannelProfileId]);
  const [draftTitleText, setDraftTitleText] = useState('');
  const [draftThumbText, setDraftThumbText] = useState('');
  const [draftThumbVisual, setDraftThumbVisual] = useState('');
  const [draftThumbColors, setDraftThumbColors] = useState('');

  const [finalTitleInput, setFinalTitleInput] = useState('');
  const [finalThumbText, setFinalThumbText] = useState('');
  const [finalThumbVisual, setFinalThumbVisual] = useState('');
  const [finalThumbColors, setFinalThumbColors] = useState('');
  const [finalTitleSavedMsg, setFinalTitleSavedMsg] = useState<string | null>(null);

  const prevProfilePlatformRef = React.useRef<Platform>(
    state.profile.platform ?? 'youtube_shorts'
  );
  const prevProfileContentModeRef = React.useRef<ContentMode>(state.profile.contentMode);
  const prevDefaultStyleIdRef = React.useRef<string>(defaultStyleId);

  // Sinkronkan default Platform & Gaya Visual bila Profil Setup Channel diperbarui dari luar
  useEffect(() => {
    const nextPlatform = state.profile.platform ?? 'youtube_shorts';
    if (prevProfilePlatformRef.current !== nextPlatform) {
      prevProfilePlatformRef.current = nextPlatform;
      if (!state.draftRunInput) {
        setTargetPlatform(nextPlatform);
      }
    }
  }, [state.profile.platform, state.draftRunInput]);

  useEffect(() => {
    const nextMode = state.profile.contentMode;
    if (prevProfileContentModeRef.current !== nextMode) {
      prevProfileContentModeRef.current = nextMode;
      if (!state.draftRunInput) {
        setContentMode(nextMode);
      }
    }
  }, [state.profile.contentMode, state.draftRunInput]);

  useEffect(() => {
    if (prevDefaultStyleIdRef.current !== defaultStyleId) {
      prevDefaultStyleIdRef.current = defaultStyleId;
      if (!state.draftRunInput) {
        setStyleProfileId(defaultStyleId);
      }
    }
  }, [defaultStyleId, state.draftRunInput]);

  // Sinkronkan draft input jika datang dari halaman Ide atau tombol Duplikasi
  useEffect(() => {
    if (state.draftRunInput) {
      setTopic(state.draftRunInput.topic);
      setTargetPlatform(state.draftRunInput.targetPlatform);
      setIncludeResearch(state.draftRunInput.includeResearch);
      setVoiceSourceChoice(state.draftRunInput.voiceSource ?? null);
      setContentMode(
        resolveContentMode({
          explicit: state.draftRunInput.contentMode,
          profile: state.profile,
        })
      );
      const draftStyleId = state.draftRunInput.styleProfileId;
      const validDraftStyleId =
        draftStyleId && visibleStyleProfiles.some((sp) => sp.id === draftStyleId)
          ? draftStyleId
          : defaultStyleId;
      setStyleProfileId(validDraftStyleId);
      setResearchContext(state.draftRunInput.researchContext ?? null);
      // Draft judul lama milik topik/konteks sebelumnya: buang, jangan basi diam-diam.
      setDraftPackage(null);
      dispatch({ type: 'SET_DRAFT_RUN_INPUT', input: null });
    }
  }, [state.draftRunInput, defaultStyleId, visibleStyleProfiles, dispatch]);

  const effectiveStyleProfileId =
    styleProfileId && visibleStyleProfiles.some((sp) => sp.id === styleProfileId)
      ? styleProfileId
      : '';

  useEffect(() => {
    if (styleProfileId && effectiveStyleProfileId !== styleProfileId) {
      setStyleProfileId('');
    }
  }, [styleProfileId, effectiveStyleProfileId]);

  const callEst = useMemo(
    () => estimateCalls({ includeResearch }, state.modelConfigs),
    [includeResearch, state.modelConfigs]
  );

  const activeRun = state.activeRun;

  const researchCacheValidity = validateResearchCache(
    researchCache,
    state.profile,
    targetPlatform,
    profileLabel,
    firstProfileId
  );
  const cachedResearchContext: ResearchContext | null =
    researchCache && researchCacheValidity.valid
      ? { source: 'pipeline', result: researchCache.result }
      : null;

  // Simpan hasil Periset pipeline sebagai cache seri begitu langkahnya selesai.
  useEffect(() => {
    const output = activeRun?.steps.researcher.result?.output;
    if (!activeRun || !output) return;
    const parsed = ResearchResultSchema.safeParse(output);
    if (!parsed.success) return;
    const entry = buildResearchCacheEntry({
      profile: state.profile,
      targetPlatform: activeRun.input.targetPlatform,
      result: parsed.data,
      sourceTopic: activeRun.input.topic,
      savedAt: researchCache?.savedAt,
      profileLabel: activeRun.input.profileLabel ?? profileLabel,
    });
    if (
      researchCache &&
      researchCache.seriesKey === entry.seriesKey &&
      JSON.stringify(researchCache.result) === JSON.stringify(entry.result)
    ) {
      return;
    }
    const fresh = { ...entry, savedAt: new Date().toISOString() };
    saveResearchCache(fresh);
    setResearchCache(fresh);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [activeRun?.steps.researcher.result, state.profile]);

  // Otomatis pindah tab ke langkah pertama yang memiliki hasil jika tab terpilih belum punya hasil
  useEffect(() => {
    if (!activeRun) return;
    if (activeRun.steps[selectedStep]?.result) return;
    const doneSteps = [...PIPELINE_STEP_IDS].reverse().find(
      (id) => Boolean(activeRun.steps[id]?.result)
    );
    if (doneSteps) {
      setSelectedStep(doneSteps);
    }
  }, [activeRun, selectedStep]);

  const handleCancelPipeline = () => {
    cancelPipeline();
  };

  const analyticsSummary = useMemo(
    () => buildAnalyticsSummary(scopedAnalyticsEntries),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [state.analyticsEntries, state.activeChannelProfileId]
  );

  const effectiveStyleProfile = visibleStyleProfiles.find(
    (sp) => sp.id === effectiveStyleProfileId
  );

  const buildDraftParams = () => ({
    topic: topic.trim() || state.profile.niche,
    platform: targetPlatform,
    profile: state.profile,
    styleProfile: effectiveStyleProfile,
    researchResult: researchContext?.result ?? cachedResearchContext?.result,
    selectedResearchIdeaTitle: researchContext?.selectedIdeaTitle,
    includeResearch,
    analyticsSummary,
    profileLabel,
  });

  // Draft basi bila topik/platform/profil/gaya/riset berubah sejak dibuat.
  const draftStale = draftPackage
    ? isDraftTitleThumbnailStale(draftPackage, buildDraftParams())
    : false;

  const handleGenerateDraftOptions = () => {
    setFormError(null);
    const seedTopic = topic.trim() || state.profile.niche;
    if (!seedTopic) {
      setFormError('Isi topik video terlebih dahulu untuk membuat draft judul & thumbnail.');
      return;
    }
    const isMock = state.modelConfigs.some((c) => c.providerId === 'mock');
    const generated = generateDraftTitleThumbnailOptions(buildDraftParams());
    const modifiedOptions = generated.options.map((opt) => ({
      ...opt,
      title: isMock && !opt.title.startsWith('[SIMULASI MOCK]') ? clampTitleToPackagingLimit(`[SIMULASI MOCK] ${opt.title}`) : opt.title,
    }));
    const modifiedPackage = { ...generated, options: modifiedOptions };
    const first = modifiedPackage.options[0];
    setDraftPackage(modifiedPackage);
    setDraftTitleText(first.title);
    setDraftThumbText(first.thumbnail.mainText);
    setDraftThumbVisual(first.thumbnail.visualElements);
    setDraftThumbColors(first.thumbnail.colors);
  };

  const handleSelectDraftOption = (idx: number) => {
    if (!draftPackage) return;
    const chosen = draftPackage.options[idx];
    if (!chosen) return;
    setDraftPackage({ ...draftPackage, selectedIndex: idx });
    setDraftTitleText(chosen.title);
    setDraftThumbText(chosen.thumbnail.mainText);
    setDraftThumbVisual(chosen.thumbnail.visualElements);
    setDraftThumbColors(chosen.thumbnail.colors);
  };

  const handleStartPipeline = async (e: React.FormEvent) => {
    e.preventDefault();
    setFormError(null);
    dismissPipelineError();

    if (!topic.trim()) {
      setFormError('Masukkan topik atau judul ide video terlebih dahulu.');
      return;
    }
    if (isBusy || isPipelineLocked()) {
      setFormError('Masih ada proses pipeline yang sedang berjalan.');
      return;
    }

    const requiredAgents: PipelineStepId[] = includeResearch
      ? ['researcher', 'scriptwriter', 'visual', 'packaging', 'compliance', 'orchestrator']
      : ['scriptwriter', 'visual', 'packaging', 'compliance', 'orchestrator'];
    const policyCheck = await checkPipelineConfigsAgainstServerPolicy(
      state.modelConfigs,
      requiredAgents
    );
    if (!policyCheck.ok) {
      setFormError(policyCheck.message);
      return;
    }

    // Sumber suara episode ini: bila efektif ElevenLabs, kunci + Voice ID +
    // model wajib sudah valid SEBELUM pipeline jalan (tolak jujur, jangan
    // gagal di tengah saat suara dibuat di Rakit Video). Status kunci yang
    // belum bisa diperiksa (null) tidak memblokir pipeline — suara baru
    // dibuat di Rakit Video, dan di sana status dicek ulang sebelum generate.
    const startVoiceSource = resolveVoiceSource(voiceSourceChoice, {
      elevenLabsKeyConfigured:
        getCachedProviderStatus()?.elevenLabs?.keyConfigured ?? elevenLabsKeyConfigured,
      elevenLabsVoiceId: elevenLabsVoiceIdForResolve,
    });
    if (startVoiceSource === 'elevenlabs') {
      const startKeyKnown =
        getCachedProviderStatus()?.elevenLabs?.keyConfigured ?? elevenLabsKeyConfigured;
      if (ttsCfgForVoice.providerId !== 'elevenlabs') {
        setFormError(
          `Episode ini memakai suara ElevenLabs, tapi provider TTS di Pengaturan Model masih ${label(ttsCfgForVoice.providerId)}. Ubah provider TTS ke ElevenLabs di Pengaturan Model, atau pilih suara dari video generate.`
        );
        return;
      }
      if (startKeyKnown === false) {
        setFormError(
          'Kunci ElevenLabs belum terdeteksi di server (ELEVENLABS_API_KEY belum diatur). Atur kunci di Secrets server, atau pilih suara dari video generate.'
        );
        return;
      }
      if (startKeyKnown === true) {
        const voiceCheck = validateElevenLabsVoiceChoice({
          elevenLabsKeyConfigured: true,
          voiceId: ttsCfgForVoice.voice,
          model: ttsCfgForVoice.model,
        });
        if (!voiceCheck.ok) {
          setFormError(voiceCheck.message);
          return;
        }
      }
    }

    // Draft editan user wajib menaati aturan Packaging yang sama.
    if (draftPackage && !draftStale) {
      const draftViolations = titleThumbnailViolations(
        draftTitleText,
        draftThumbText
      );
      if (draftViolations.length > 0) {
        setFormError(`Draft judul/thumbnail belum valid: ${draftViolations.join(' ')}`);
        return;
      }
    }
    // Draft basi tidak diteruskan diam-diam ke Penulis.
    const draftBrief = draftPackage && !draftStale
      ? toDraftTitleThumbnailBrief({
          ...draftPackage,
          customTitle: draftTitleText.trim() || undefined,
          customThumbnail:
            draftThumbText.trim() && draftThumbVisual.trim() && draftThumbColors.trim()
              ? {
                  mainText: draftThumbText.trim(),
                  visualElements: draftThumbVisual.trim(),
                  colors: draftThumbColors.trim(),
                }
              : undefined,
        })
      : undefined;

    const input: RunInput = {
      topic: topic.trim(),
      targetPlatform,
      includeResearch,
      contentMode,
      contentPackageId: activePackage.id,
      profileLabel,
      voiceSource: startVoiceSource,
      styleProfileId: effectiveStyleProfileId || undefined,
      actors: savedActors
        .filter((actor) => selectedActorIds.includes(actor.id))
        .slice(0, MAX_SELECTED_ACTORS),
      ...(draftBrief ? { draftTitleThumbnail: draftBrief } : {}),
      ...(researchContext
        ? { researchContext }
        : !includeResearch && cachedResearchContext
          ? { researchContext: cachedResearchContext }
          : {}),
    };

    setFinalTitleSavedMsg(null);
    setSelectedStep(includeResearch ? 'researcher' : 'scriptwriter');
    await startPipeline(input);
  };

  const handleResume = async () => {
    if (!activeRun || isBusy || isPipelineLocked()) return;
    setFormError(null);
    dismissPipelineError();
    const remainingAgents: PipelineStepId[] = PIPELINE_STEP_IDS.filter((stepId) => {
      const st = activeRun.steps[stepId].status;
      return st !== 'done' && st !== 'skipped';
    });
    const policyCheck = await checkPipelineConfigsAgainstServerPolicy(
      state.modelConfigs,
      remainingAgents
    );
    if (!policyCheck.ok) {
      setFormError(policyCheck.message);
      return;
    }
    await resumePipeline(activeRun);
  };

  const handleRetryStep = async (stepId: PipelineStepId) => {
    if (!activeRun || isBusy || isPipelineLocked()) return;
    setFormError(null);
    dismissPipelineError();
    const policyCheck = await checkPipelineConfigsAgainstServerPolicy(
      state.modelConfigs,
      [stepId]
    );
    if (!policyCheck.ok) {
      setFormError(policyCheck.message);
      return;
    }
    setSelectedStep(stepId);
    await retryPipelineStep(activeRun, stepId);
  };

  const handleSkipStep = async (stepId: PipelineStepId) => {
    if (!activeRun || isBusy || isPipelineLocked()) return;
    setFormError(null);
    dismissPipelineError();
    await skipPipelineStep(activeRun, stepId);
  };

  const displayedError = formError ?? pipelineError;

  const historyEntryForActive = activeRun
    ? state.history.find((h) => h.id === activeRun.id)
    : undefined;

  const latestVerdict = activeRun?.complianceRounds[activeRun.complianceRounds.length - 1];

  // Status Workflow v2 harus SAMA dengan halaman Rakit Video bila datanya sama.
  // EDL + aset dibaca dari sumber persist yang sama (timeline state di
  // localStorage + IndexedDB), Shorts QA + metadata diturunkan dari EDL/run
  // yang sama. Render video & verdict QC hanya ada di memori Rakit Video,
  // jadi halaman ini sengaja mengoper undefined (status Pending jujur
  // "belum dicek di halaman ini", bukan diam-diam berbeda).
  const [studioEdl, setStudioEdl] = useState<EdlProject | null>(() => {
    const savedTimeline = loadTimelineState();
    if (savedTimeline.activeProjectId && savedTimeline.projects[savedTimeline.activeProjectId]) {
      return savedTimeline.projects[savedTimeline.activeProjectId];
    }
    return null;
  });

  useEffect(() => {
    const refreshStudioEdl = () => {
      const savedTimeline = loadTimelineState();
      setStudioEdl(
        savedTimeline.activeProjectId
          ? savedTimeline.projects[savedTimeline.activeProjectId] ?? null
          : null
      );
    };
    refreshStudioEdl();
    window.addEventListener('focus', refreshStudioEdl);
    return () => window.removeEventListener('focus', refreshStudioEdl);
  }, [activeRun?.id]);

  const [studioAssets, setStudioAssets] = useState<MediaAssetMeta[]>([]);

  useEffect(() => {
    let cancelled = false;
    if (!studioEdl?.projectId || typeof indexedDB === 'undefined') {
      setStudioAssets([]);
      return;
    }
    void listAssetsForProject(studioEdl.projectId)
      .then((records) => {
        if (!cancelled) setStudioAssets(records.map(toAssetMeta));
      })
      .catch(() => {
        if (!cancelled) setStudioAssets([]);
      });
    return () => {
      cancelled = true;
    };
  }, [studioEdl?.projectId]);

  const studioScript = activeRun?.steps.scriptwriter.result?.output as
    | ScriptwriterOutput
    | undefined;
  const studioPackaging = activeRun?.steps.packaging.result?.output as
    | PackagingOutput
    | undefined;
  const studioVisual = activeRun?.steps.visual.result?.output as
    | VisualOutput
    | undefined;

  // Kemajuan gambar kunci: hitung dari aset IndexedDB `keyframe-library`
  // untuk rencana produksi aktif — bukan hardcode. Gambar kunci dibuat
  // per shot rencana produksi (productionPlan.shots), bukan per shotList.
  // Diperbarui saat rencana berubah dan setiap kali VisualView selesai
  // membuat satu gambar kunci.
  const keyframePlanTitle = studioVisual?.productionPlan?.title;
  const keyframePlanShots = studioVisual?.productionPlan?.shots ?? [];
  const keyframeTotalShots = keyframePlanShots.length;
  const [keyframeDoneShots, setKeyframeDoneShots] = useState<number[]>([]);
  useEffect(() => {
    if (!keyframePlanTitle || keyframeTotalShots === 0 || typeof indexedDB === 'undefined') {
      setKeyframeDoneShots([]);
      return;
    }
    let cancelled = false;
    const shotNos = keyframePlanShots.map((s) => s.shotNo);
    const refresh = () => {
      void listAssetsForProject(KEYFRAME_ASSET_PROJECT_ID)
        .then((assets) => {
          if (cancelled) return;
          const done: number[] = [];
          for (const asset of assets) {
            if (asset.kind !== 'image' || !asset.clipId) continue;
            for (const shotNo of shotNos) {
              if (asset.clipId === keyframeAssetClipId(keyframePlanTitle, shotNo) && !done.includes(shotNo)) {
                done.push(shotNo);
              }
            }
          }
          setKeyframeDoneShots(done);
        })
        .catch(() => {
          if (!cancelled) setKeyframeDoneShots([]);
        });
    };
    refresh();
    window.addEventListener(KEYFRAME_CHANGED_EVENT, refresh);
    return () => {
      cancelled = true;
      window.removeEventListener(KEYFRAME_CHANGED_EVENT, refresh);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [keyframePlanTitle, keyframeTotalShots]);

  // Dokumen naskah: adegan bernomor dari rencana produksi Sutradara bila ada
  // (lokasi/emosi/durasi/dialog per adegan), kalau belum ada pakai bagian
  // naskah Penulis. Tidak ada adegan yang dikarang: tanpa run, daftar kosong.
  const docScenes = useMemo(() => {
    const plan = studioVisual?.productionPlan;
    if (plan && plan.shots.length > 0) {
      const actorName = new Map(plan.actors.map((a) => [a.id, a.characterName]));
      let cursor = 0;
      return plan.shots.map((shot) => {
        const scene = {
          no: shot.shotNo,
          title: shot.action,
          startSec: cursor,
          durationSec: shot.durationSec,
          location: shot.location,
          emotion: shot.emotion,
          dialogues: shot.dialogue.map((line) => ({
            speaker: actorName.get(line.actorId) ?? line.actorId,
            emotion: line.emotion,
            text: line.text,
          })),
          narration: undefined as string | undefined,
        };
        cursor += shot.durationSec;
        return scene;
      });
    }
    if (studioScript?.script?.length) {
      let cursor = 0;
      return studioScript.script.map((seg, idx) => {
        const scene = {
          no: idx + 1,
          title: seg.section,
          startSec: cursor,
          durationSec: seg.durationSec,
          location: undefined as string | undefined,
          emotion: seg.dialogue?.[0]?.emotion,
          dialogues: (seg.dialogue ?? []).map((line) => ({
            speaker: line.actorId,
            emotion: line.emotion,
            text: line.text,
          })),
          narration: seg.dialogue?.length ? undefined : seg.narration,
        };
        cursor += seg.durationSec;
        return scene;
      });
    }
    return [] as Array<{
      no: number;
      title: string;
      startSec: number;
      durationSec: number;
      location?: string;
      emotion?: string;
      dialogues: Array<{ speaker: string; emotion?: string; text: string }>;
      narration?: string;
    }>;
  }, [studioVisual, studioScript]);

  const docTotalSec = docScenes.reduce((sum, s) => sum + s.durationSec, 0);
  const episodeTitle =
    studioPackaging?.titles?.[historyEntryForActive?.selection.titleIndex ?? 0] ??
    draftPackage?.options[draftPackage.selectedIndex]?.title ??
    activeRun?.input.topic ??
    (topic.trim() || state.profile.niche);
  const docCastNames = (() => {
    const planActors = studioVisual?.productionPlan?.actors ?? [];
    if (planActors.length > 0) return planActors.map((a) => a.characterName);
    return savedActors
      .filter((a) => selectedActorIds.includes(a.id))
      .map((a) => a.characterName);
  })();
  // Gerbang Kepatuhan: hanya verdict 'pass' dari langkah Kepatuhan yang SELESAI
  // (bukan sisa putaran lama setelah langkah di-reset) yang membuka unduhan.
  const dreaminaCompliance = {
    verdict:
      activeRun?.steps.compliance.status === 'done' ? latestVerdict?.verdict ?? null : null,
    skipped: activeRun?.steps.compliance.status === 'skipped',
  };
  const dreaminaPromoActive = isDreaminaPromoActive(DREAMINA_UNLIMITED_PROMO);
  const dreaminaReadiness = dreaminaPackageReadiness({
    title: episodeTitle,
    script: studioScript,
    visual: studioVisual,
    packaging: studioPackaging,
    compliance: dreaminaCompliance,
  });
  const handleDownloadDreaminaPackage = async () => {
    if (!dreaminaReadiness.ready || dreaminaDownloadBusy) return;
    setDreaminaDownloadBusy(true);
    setDreaminaDownloadMsg(null);
    try {
      const planTitle = studioVisual?.productionPlan?.title;
      const storedKeyframes = planTitle
        ? await loadKeyframesForPlan(planTitle)
        : new Map();
      const keyframes = await Promise.all(
        [...storedKeyframes.entries()].map(async ([shotNo, asset]) => {
          const ext =
            asset.mimeType === 'image/jpeg'
              ? 'jpg'
              : asset.mimeType === 'image/webp'
                ? 'webp'
                : 'png';
          return {
            shotNo,
            filename: `adegan-${String(shotNo).padStart(2, '0')}.${ext}`,
            bytes: new Uint8Array(await asset.blob.arrayBuffer()),
          };
        })
      );
      const entries = buildDreaminaPackageEntries({
        title: episodeTitle,
        script: studioScript,
        visual: studioVisual,
        packaging: studioPackaging,
        keyframes,
        compliance: dreaminaCompliance,
      });
      const zip = createStoredZip(entries);
      const blob = new Blob([zip.buffer as ArrayBuffer], {
        type: 'application/zip',
      });
      const url = URL.createObjectURL(blob);
      const anchor = document.createElement('a');
      anchor.href = url;
      anchor.download = dreaminaPackageFilename(episodeTitle);
      document.body.appendChild(anchor);
      anchor.click();
      anchor.remove();
      // Jangan dicabut seketika: sebagian browser membatalkan unduhan yang belum dimulai.
      window.setTimeout(() => URL.revokeObjectURL(url), 60_000);
      setDreaminaDownloadMsg(
        `Paket Dreamina diunduh: naskah, prompt per adegan, packaging, dan ${keyframes.length} gambar kunci.`
      );
    } catch (err) {
      setDreaminaDownloadMsg(
        err instanceof Error
          ? `Gagal membuat paket Dreamina: ${err.message}`
          : 'Gagal membuat paket Dreamina.'
      );
    } finally {
      setDreaminaDownloadBusy(false);
    }
  };
  const docChecklist = [
    {
      ok: docScenes.length > 0,
      title: 'Naskahnya sudah enak dibaca',
      note:
        docScenes.length > 0
          ? `${docScenes.length} adegan, ±${docTotalSec} detik, konflik langsung di adegan 1.`
          : 'Belum ada naskah — jalankan pipeline dulu.',
    },
    {
      ok: docCastNames.length > 0,
      title: 'Yang main sudah benar',
      note:
        docCastNames.length > 0
          ? docCastNames.join(', ')
          : 'Belum pilih aktor — boleh kosong, video tetap jalan tanpa wajah aktor.',
    },
    {
      ok: Boolean(studioScript?.hooks?.[0]),
      title: 'Pembuka 3 detik pertama sudah nendang',
      note: studioScript?.hooks?.[0]
        ? `Hook: “${studioScript.hooks[0].slice(0, 80)}”`
        : 'Belum ada hook — hook dibuat Penulis Naskah saat pipeline jalan.',
    },
    {
      ok: (studioVisual?.shotList?.length ?? 0) > 0,
      title: 'Daftar adegan visual sudah ada',
      note:
        (studioVisual?.shotList?.length ?? 0) > 0
          ? `${studioVisual!.shotList.length} shot — gambar kunci dibuat per adegan di tab Visual.`
          : 'Belum ada daftar adegan visual — dibuat Pengarah Visual saat pipeline jalan.',
    },
    {
      ok: hasFinalTitleThumbnailEvidence(historyEntryForActive),
      title: 'Judul final sudah disimpan',
      note: hasFinalTitleThumbnailEvidence(historyEntryForActive)
        ? 'Judul & thumbnail final tersimpan di riwayat.'
        : 'Belum disimpan — isi dan simpan di kartu Judul & thumbnail final di bawah.',
    },
  ];

  const studioShortsQa = useMemo(() => {
    if (!studioEdl) return null;
    return evaluateShortsQa({
      durationSec: studioEdl.totalDurationSec,
      aspectRatio: studioEdl.outputAspectRatio ?? defaultAspectRatioForPlatform(studioEdl.targetPlatform),
      edl: studioEdl,
      script: studioScript,
    });
  }, [studioEdl, studioScript]);

  const studioMetadata = useMemo(() => {
    if (!studioEdl) return null;
    const activeTitle =
      studioPackaging?.titles?.[historyEntryForActive?.selection.titleIndex ?? 0] ??
      studioEdl.title;
    return generateUploadMetadata({
      title: activeTitle,
      platform: studioEdl.targetPlatform,
      edl: studioEdl,
      script: studioScript,
      packaging: studioPackaging,
      voiceSource: activeRun?.input.voiceSource,
    });
  }, [studioEdl, studioPackaging, historyEntryForActive, studioScript]);

  const nicheValidation = useMemo(
    () =>
      evaluateNicheValidation(scopedAnalyticsEntries, state.nicheThresholds, {
        niche: resolveNicheLabel(state.profile),
        platform: state.profile.platform,
      }),
    [state.analyticsEntries, state.profile, state.activeChannelProfileId, state.nicheThresholds]
  );
  const orchestratorOutput = activeRun?.steps.orchestrator.result?.output as
    | OrchestratorOutput
    | undefined;

  const studioAssetPresence = useMemo(
    () => deriveWorkflowAssetPresence(studioEdl, studioAssets),
    [studioEdl, studioAssets]
  );

  const finalReviewData = useMemo(() => {
    if (!activeRun) return null;
    return prepareFinalTitleThumbnailReview({
      draft: activeRun.input.draftTitleThumbnail ?? draftPackage,
      visualOutput: activeRun.steps.visual.result?.output as VisualOutput | undefined,
      packagingOutput: activeRun.steps.packaging.result?.output as PackagingOutput | undefined,
      historyEntry: historyEntryForActive,
    });
  }, [activeRun, draftPackage, historyEntryForActive]);

  useEffect(() => {
    if (!finalReviewData) return;
    setFinalTitleInput(finalReviewData.currentHistoryTitle || finalReviewData.draftTitle || '');
    const thumb = finalReviewData.suggestedThumbnails[0] ?? finalReviewData.draftThumbnail;
    if (thumb) {
      setFinalThumbText(thumb.mainText);
      setFinalThumbVisual(thumb.visualElements);
      setFinalThumbColors(thumb.colors);
    }
  }, [activeRun?.id, finalReviewData?.currentHistoryTitle, finalReviewData?.draftTitle]);

  const handleSaveFinalTitleToHistory = (e: React.FormEvent) => {
    e.preventDefault();
    if (!historyEntryForActive || !finalTitleInput.trim()) return;
    const finalViolations = titleThumbnailViolations(
      finalTitleInput,
      finalThumbText.trim() ? finalThumbText : undefined
    );
    if (finalViolations.length > 0) {
      setFinalTitleSavedMsg(null);
      setFormError(`Judul/thumbnail final belum valid: ${finalViolations.join(' ')}`);
      return;
    }
    const thumbnailConcept: ThumbnailConceptDraft | undefined =
      finalThumbText.trim() && finalThumbVisual.trim() && finalThumbColors.trim()
        ? {
            mainText: finalThumbText.trim(),
            visualElements: finalThumbVisual.trim(),
            colors: finalThumbColors.trim(),
          }
        : undefined;
    dispatch({
      type: 'UPDATE_HISTORY_FINAL_TITLE',
      id: historyEntryForActive.id,
      title: finalTitleInput.trim(),
      thumbnailConcept,
    });
    setFinalTitleSavedMsg(`Judul final "${finalTitleInput.trim()}" diperbarui pada riwayat.`);
  };

  const availableTabs: TabItem[] = activeRun
    ? PIPELINE_STEP_IDS.filter((id) => Boolean(activeRun.steps[id].result)).map((id) => ({
        id,
        label: label(id),
        badgeText: activeRun.steps[id].result?.isMock ? 'Mock' : undefined,
      }))
    : [];

  const selectedResult = activeRun?.steps[selectedStep]?.result;

  // Panduan 4 langkah: satu tujuan per langkah, status jujur + alasan.
  const visualStepDone = activeRun?.steps.visual.status === 'done';
  const orchestratorDone = Boolean(activeRun?.steps.orchestrator.result);
  const studioSteps = [
    {
      id: 'studio-langkah-1-aktor',
      no: 1,
      title: 'Pilih aktor',
      done: selectedActorIds.length > 0,
      failed: false,
      ready: false,
      running: false,
      note:
        savedActors.length === 0
          ? 'Belum ada aktor — tambah dulu di menu Aktor.'
          : selectedActorIds.length > 0
            ? `${selectedActorIds.length} aktor dipilih — wajah dipakai di gambar kunci.`
            : 'Belum pilih — boleh kosong, video tetap jalan tanpa wajah aktor.',
    },
    {
      id: 'studio-langkah-2-pipeline',
      no: 2,
      title: 'Jalankan pipeline',
      done: activeRun?.status === 'completed',
      failed: activeRun?.status === 'blocked',
      ready: false,
      running: activeRun?.status === 'running' || isBusy,
      note:
        activeRun?.status === 'blocked'
          ? 'Diblokir — baca alasannya di kartu progres di bawah.'
          : activeRun?.status === 'completed'
            ? 'Paket selesai — lihat rencana produksi di bawah.'
            : activeRun?.status === 'paused'
              ? 'Dijeda karena ada langkah gagal — ulangi atau lewati langkahnya.'
              : activeRun?.status === 'running' || isBusy
                ? 'Sedang berjalan — tunggu sampai selesai.'
                : 'Isi topik di bawah lalu tekan tombol utama.',
    },
    {
      id: 'studio-langkah-3-rencana',
      no: 3,
      title: 'Lihat rencana produksi',
      done: orchestratorDone,
      failed: false,
      ready: visualStepDone && !orchestratorDone,
      running: false,
      note: orchestratorDone
        ? 'Rencana produksi & hasil tiap langkah sudah bisa dibaca.'
        : visualStepDone
          ? 'Daftar adegan sudah ada — buka tab Visual.'
          : 'Selesai setelah pipeline jalan.',
    },
    {
      id: 'studio-langkah-4-gambar',
      no: 4,
      title: 'Buat gambar kunci',
      done: keyframeTotalShots > 0 && keyframeDoneShots.length >= keyframeTotalShots,
      failed: false,
      ready: visualStepDone && !(keyframeTotalShots > 0 && keyframeDoneShots.length >= keyframeTotalShots),
      running: false,
      note: !visualStepDone
        ? 'Selesai setelah daftar adegan ada.'
        : keyframeTotalShots === 0
          ? 'Siap — buka tab Visual di hasil, lalu buat gambar per adegan.'
          : keyframeDoneShots.length >= keyframeTotalShots
            ? `Semua ${keyframeTotalShots} gambar kunci sudah dibuat.`
            : `${keyframeDoneShots.length}/${keyframeTotalShots} gambar kunci dibuat — buka tab Visual untuk lanjut.`,
    },
  ];
  const nextStudioStep = studioSteps.find((s) => !s.done) ?? null;
  const scrollToStudioStep = (id: string) => {
    document.getElementById(id)?.scrollIntoView({ behavior: 'smooth', block: 'start' });
  };

  return (
    <div data-testid="studio-dokumen" className="space-y-6">
      {/* Header dokumen rencana: beda total dengan editor video */}
      <div className="rounded-xl border border-amber-500/40 bg-amber-950/40 px-4 py-3">
        <p className="text-[11px] font-bold tracking-widest text-amber-300">📄 DOKUMEN RENCANA</p>
        <h2 className="mt-1 text-lg font-semibold text-slate-100">Rencana Video — susun rencana dulu</h2>
        <p className="mt-1 text-xs leading-relaxed text-slate-300">
          Ini bukan editor video. Ini dokumen rencana — edit video ada di Rakit Video.
          Di sini kamu susun rencana: naskah, daftar adegan, dan checklist.
        </p>
        <button
          type="button"
          onClick={() => dispatch({ type: 'SET_SCREEN', screen: 'assembly' })}
          className="mt-2 rounded-lg border border-slate-600 bg-slate-900 px-3 py-1.5 text-xs font-semibold text-slate-100 hover:bg-slate-800"
        >
          Buka Rakit Video (Editor Video) →
        </button>
      </div>
      {/* Panduan langkah 1–4: satu tombol utama per halaman, status jujur */}
      <nav aria-label="Langkah Rencana Video" className="grid gap-2 sm:grid-cols-2 lg:grid-cols-4">
        {studioSteps.map((step) => {
          const badge = step.failed
            ? 'Gagal'
            : step.done
              ? 'Selesai'
              : step.running
                ? 'Berjalan'
                : step.ready
                  ? 'Siap'
                  : 'Belum';
          return (
            <button
              key={step.id}
              type="button"
              onClick={() => scrollToStudioStep(step.id)}
              data-testid={`studio-langkah-${step.no}`}
              className={`rounded-xl border p-3 text-left transition-colors ${
                step.failed
                  ? 'border-rose-500/50 bg-rose-500/10 hover:bg-rose-500/20'
                  : step.done
                    ? 'border-emerald-500/40 bg-emerald-500/10 hover:bg-emerald-500/20'
                    : 'border-slate-800 bg-slate-900/90 hover:bg-slate-800/70'
              }`}
            >
              <span className="flex items-center justify-between gap-2">
                <span className="text-xs font-semibold text-slate-100">
                  Langkah {step.no} · {step.title}
                </span>
                <span
                  className={`shrink-0 rounded-full px-2 py-0.5 text-[10px] font-semibold ${
                    step.failed
                      ? 'bg-rose-500/20 text-rose-200'
                      : step.done
                        ? 'bg-emerald-500/20 text-emerald-200'
                        : 'bg-slate-700/60 text-slate-300'
                  }`}
                >
                  {badge}
                </span>
              </span>
              <span className="mt-1 block text-[11px] leading-relaxed text-slate-400">
                {step.note}
              </span>
            </button>
          );
        })}
      </nav>
      {nextStudioStep && (
        <p className="text-xs text-slate-300">
          Langkah berikutnya:{' '}
          <button
            type="button"
            onClick={() => scrollToStudioStep(nextStudioStep.id)}
            className="font-semibold text-sky-300 underline underline-offset-2"
          >
            Langkah {nextStudioStep.no} · {nextStudioStep.title}
          </button>
        </p>
      )}

      <div className="grid gap-6 lg:grid-cols-12">
      {/* Kolom Kiri/Utama: Form, StepList, Output */}
      <div className="space-y-6 lg:col-span-8 min-w-0">
        <form onSubmit={handleStartPipeline} className="space-y-6">
          <Card
            id="studio-langkah-1-aktor"
            title="1. Pilih aktor"
            description="Pilih siapa yang tampil di video. Boleh kosong — video tetap jalan tanpa wajah aktor."
          >
          <fieldset className="rounded-xl border border-slate-800 bg-slate-950/70 p-3 text-xs text-slate-200">
            <legend className="px-1 font-semibold text-slate-100">Aktor untuk Sutradara & Editor AI (maks {MAX_SELECTED_ACTORS})</legend>
            {actorLoad.warning && (
              <p role="alert" className="mb-2 rounded-lg border border-amber-500/40 bg-amber-950/50 px-3 py-2 text-amber-100">
                {actorLoad.warning}
              </p>
            )}
            {savedActors.length === 0 ? (
              <p className="text-slate-400">Belum ada aktor tersimpan. Tambahkan dulu di menu Aktor.</p>
            ) : (
              <>
                <div className="flex flex-wrap gap-2">
                  {savedActors.map((actor) => {
                    const checked = selectedActorIds.includes(actor.id);
                    const limitReached = !checked && selectedActorIds.length >= MAX_SELECTED_ACTORS;
                    return (
                      <label key={actor.id} className={`flex items-center gap-2 rounded-lg border border-slate-700 px-3 py-2 ${limitReached ? 'opacity-50' : ''}`}>
                        <input
                          type="checkbox"
                          checked={checked}
                          disabled={isBusy || limitReached}
                          onChange={(e) => setSelectedActorIds((prev) => {
                            if (!e.target.checked) return prev.filter((id) => id !== actor.id);
                            if (prev.includes(actor.id) || prev.length >= MAX_SELECTED_ACTORS) return prev;
                            return [...prev, actor.id];
                          })}
                          className="h-4 w-4 accent-sky-400"
                        />
                        <span>
                          {actor.characterName}
                          <span className="block text-[10px] text-slate-400">
                            {formatProfileLabel(actor.profileLabel)}
                          </span>
                        </span>
                      </label>
                    );
                  })}
                </div>
                <p className="mt-2 text-[11px] text-slate-400">
                  Terpilih {selectedActorIds.length}/{MAX_SELECTED_ACTORS}. Foto dipakai kalau model visual mendukung
                  gambar; kalau tidak, foto tetap tersimpan untuk gambar kunci.
                </p>
              </>
            )}
          </fieldset>
          <button
            type="button"
            onClick={() => dispatch({ type: 'SET_SCREEN', screen: 'actors' })}
            className="mt-3 rounded-lg border border-slate-600 bg-slate-900 px-3 py-1.5 text-xs font-semibold text-slate-100 hover:bg-slate-800"
          >
            Buka Perpustakaan Aktor →
          </button>
          </Card>

          <Card
            id="studio-langkah-2-pipeline"
            title="2. Tulis topik & jalankan pipeline"
            description="AI menulis naskah, menyusun daftar adegan, lalu memeriksa semuanya sebelum paket selesai."
            tooltip="Anda dapat menyertakan Periset di awal atau langsung mulai dari topik matang."
          >
            <div className="space-y-4">
              <ActiveChannelSummary currentPlatformOverride={targetPlatform} />
              <div className="rounded-xl border border-sky-500/30 bg-sky-950/30 px-3 py-2.5 text-xs text-slate-200">
                <p>
                  <strong>Paket aktif: {activePackage.title}</strong> — target durasi{' '}
                  {activePackage.targetDuration} · format {activePackage.aspectRatio}. Durasi
                  paket ini dipakai sebagai durasi target run (menang atas durasi profil).
                </p>
                {packageAspectMismatch && (
                  <p className="mt-1 text-amber-200">
                    Catatan: paket ini format {activePackage.aspectRatio}, tapi platform{' '}
                    {label(targetPlatform)} format{' '}
                    {defaultAspectRatioForPlatform(targetPlatform)} — format akhir video
                    tetap ikut platform, hanya durasi paket yang dipakai.
                  </p>
                )}
                <button
                  type="button"
                  onClick={() => dispatch({ type: 'SET_SCREEN', screen: 'package' })}
                  className="mt-2 rounded-lg border border-sky-500/40 px-2 py-1 text-[11px] font-semibold text-sky-200 hover:bg-sky-500/20"
                >
                  Ganti paket →
                </button>
              </div>
              <div>
                <div className="flex items-center gap-1.5 mb-1.5">
                  <label htmlFor="studio-topic" className="text-xs font-medium text-slate-200">
                    Topik / Ide Video
                  </label>
                  <Tooltip
                    text="Jelaskan ide utama atau judul sementara video yang ingin diproduksi menjadi paket lengkap."
                    label="Panduan Topik Video"
                  />
                </div>
                <textarea
                  id="studio-topic"
                  rows={2}
                  value={topic}
                  onChange={(e) => setTopic(e.target.value)}
                  disabled={isBusy}
                  placeholder="Contoh: Mengapa jam atom jauh lebih akurat daripada rotasi Bumi"
                  className="w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-sm text-slate-100 placeholder:text-slate-500 focus:border-sky-500 focus-visible:outline-none"
                />
              </div>

              <div className="grid gap-4 sm:grid-cols-2">
                <SelectField
                  label="Platform Tujuan (Pilih Tepat 1)"
                  value={targetPlatform}
                  options={PROFILE_OPTIONS.platforms}
                  onChange={(v) => setTargetPlatform(v as Platform)}
                  tooltip="Setiap run hanya menargetkan satu platform agar struktur durasi, hook, dan caption optimal."
                />

                <SelectField
                  label="Profil Gaya Visual (Opsional)"
                  value={effectiveStyleProfileId}
                  options={[
                    {
                      value: '',
                      label: `Bawaan Setup (${resolveVisualStyleSummaryLabel(
                        state.profile,
                        visibleStyleProfiles
                      )})`,
                    },
                    ...visibleStyleProfiles.map((sp) => ({
                      value: sp.id,
                      label: sp.name,
                    })),
                  ]}
                  onChange={setStyleProfileId}
                  tooltip="Menyuntikkan ciri ritme, warna, dan tata letak abstrak dari Referensi Gaya ke Penulis Naskah, Visual, Packaging, dan Kepatuhan."
                />
              </div>

            <fieldset className="rounded-xl border border-slate-800 bg-slate-950/70 p-3 text-xs text-slate-200">
              <legend className="px-1 font-semibold text-slate-100">Mode Konten (Pilih 1)</legend>
              <div role="radiogroup" aria-label="Mode Konten" className="grid gap-2 sm:grid-cols-3">
                {CONTENT_MODE_OPTIONS.map((option, idx) => {
                  const selected = contentMode === option.value;
                  return (
                    <button
                      key={option.value}
                      type="button"
                      role="radio"
                      aria-checked={selected}
                      tabIndex={selected ? 0 : -1}
                      disabled={isBusy}
                      onClick={() => setContentMode(option.value)}
                      onKeyDown={(e) => {
                        const opts = CONTENT_MODE_OPTIONS;
                        let nextIdx: number | null = null;
                        if (e.key === 'ArrowRight' || e.key === 'ArrowDown') {
                          nextIdx = (idx + 1) % opts.length;
                        } else if (e.key === 'ArrowLeft' || e.key === 'ArrowUp') {
                          nextIdx = (idx - 1 + opts.length) % opts.length;
                        }
                        if (nextIdx === null) return;
                        e.preventDefault();
                        setContentMode(opts[nextIdx].value);
                        const group = e.currentTarget.closest('[role="radiogroup"]');
                        group
                          ?.querySelectorAll<HTMLButtonElement>('[role="radio"]')
                          [nextIdx]?.focus();
                      }}
                      className={`rounded-xl border p-3 text-left transition-all select-none focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky-400 disabled:opacity-50 ${
                        selected
                          ? 'border-sky-500 bg-sky-500/15 text-sky-100 shadow-sm'
                          : 'border-slate-800 bg-slate-950/80 text-slate-300 hover:border-slate-700 hover:text-white'
                      }`}
                    >
                      <span className="block text-xs font-semibold">{option.label}</span>
                      <span className="mt-1 block text-[11px] leading-relaxed opacity-80">
                        {option.description}
                      </span>
                    </button>
                  );
                })}
              </div>
              <p className="mt-2 text-[11px] text-slate-400">
                Mode ini pilihan Anda untuk run ini dan menang atas aktor/kata kunci topik.
              </p>
            </fieldset>

            <label className="flex items-start gap-2.5 rounded-xl border border-slate-800 bg-slate-950/70 p-3 text-xs text-slate-200">
              <input
                type="checkbox"
                checked={includeResearch}
                onChange={(e) => setIncludeResearch(e.target.checked)}
                disabled={isBusy}
                className="mt-0.5 h-4 w-4 accent-sky-400"
              />
              <span>
                <strong>Sertakan Periset di awal pipeline</strong> — aktifkan jika topik masih mentah dan perlu peta sudut pembahasan sebelum naskah ditulis.
              </span>
            </label>

            <fieldset className="rounded-xl border border-slate-800 bg-slate-950/70 p-3 text-xs text-slate-200">
              <legend className="px-1 font-semibold text-slate-100">Sumber suara episode ini (Pilih 1)</legend>
              <div className="space-y-2">
                <label className="flex items-start gap-2.5 rounded-lg border border-slate-800 px-3 py-2">
                  <input
                    type="radio"
                    id="studio-voice-video"
                    aria-label="Pakai suara dari video generate"
                    name="studio-voice-source"
                    checked={effectiveVoiceSource === 'video'}
                    onChange={() => setVoiceSourceChoice('video')}
                    disabled={isBusy}
                    className="mt-0.5 h-4 w-4 accent-sky-400"
                  />
                  <span>
                    <strong>Pakai suara dari video generate</strong> — suara ikut video hasil
                    generate (image-to-video). Tidak butuh kunci ElevenLabs. Catatan:
                    eksekutor image-to-video belum ada, jadi suara ini baru terwujud saat
                    video di-generate.
                  </span>
                </label>
                <label className="flex items-start gap-2.5 rounded-lg border border-slate-800 px-3 py-2">
                  <input
                    type="radio"
                    id="studio-voice-elevenlabs"
                    aria-label="Pakai suara ElevenLabs"
                    name="studio-voice-source"
                    checked={effectiveVoiceSource === 'elevenlabs'}
                    onChange={() => setVoiceSourceChoice('elevenlabs')}
                    disabled={isBusy}
                    className="mt-0.5 h-4 w-4 accent-sky-400"
                  />
                  <span>
                    <strong>Pakai suara ElevenLabs</strong> — narasi dibuat ElevenLabs (model +
                    Voice ID dari Pengaturan Model). Butuh ELEVENLABS_API_KEY di server.
                  </span>
                </label>
              </div>
              {voiceAutoNote && (
                <p className="mt-2 text-[11px] text-amber-200">{voiceAutoNote}</p>
              )}
              {voiceSourceChoice !== null && (
                <p className="mt-2 text-[11px] text-slate-400">
                  Pilihan ini tersimpan per episode ini saja, bukan setelan global.{' '}
                  <button
                    type="button"
                    disabled={isBusy}
                    onClick={() => setVoiceSourceChoice(null)}
                    className="font-semibold text-sky-300 underline underline-offset-2"
                  >
                    Kembali ke otomatis
                  </button>
                </p>
              )}
              {elevenLabsKeyConfigured === null && (
                <button
                  type="button"
                  disabled={isBusy}
                  onClick={() => void ensureProviderStatus(true)}
                  className="mt-2 rounded-lg border border-slate-600 bg-slate-900 px-2.5 py-1 text-[11px] font-semibold text-slate-100 hover:bg-slate-800"
                >
                  Periksa status kunci ElevenLabs
                </button>
              )}
            </fieldset>

            {researchCache && (
              <div className="rounded-xl border border-slate-800 bg-slate-950/70 px-3 py-2 text-[11px] text-slate-200">
                {researchCacheValidity.valid ? (
                  <>
                    <p>
                      Cache riset seri tersedia (dari topik “{researchCache.sourceTopic}”,{' '}
                      {new Date(researchCache.savedAt).toLocaleString('id-ID')}). Bila Periset
                      tidak dicentang, cache ini dipakai ulang dan hemat 2 panggilan search.
                    </p>
                    <div className="mt-2 flex flex-wrap gap-2">
                      <button
                        type="button"
                        disabled={isBusy}
                        onClick={() => setIncludeResearch(false)}
                        className="rounded-lg border border-emerald-500/40 px-2 py-1 text-emerald-100"
                      >
                        Pakai cache riset
                      </button>
                      <button
                        type="button"
                        disabled={isBusy}
                        onClick={() => setIncludeResearch(true)}
                        className="rounded-lg border border-amber-500/40 px-2 py-1 text-amber-100"
                      >
                        Riset ulang paksa
                      </button>
                      <button
                        type="button"
                        disabled={isBusy}
                        onClick={() => {
                          clearResearchCache(state.activeChannelProfileId);
                          setResearchCache(null);
                        }}
                        className="rounded-lg border border-slate-600 px-2 py-1 text-slate-300"
                      >
                        Hapus cache
                      </button>
                    </div>
                  </>
                ) : (
                  <p className="text-amber-100">{researchCacheValidity.reason}</p>
                )}
              </div>
            )}

            {researchContext && (
              <p className="rounded-xl border border-emerald-500/30 bg-emerald-950/30 px-3 py-2 text-[11px] text-emerald-100">
                {researchContext.selectedIdeaTitle &&
                topic.trim().toLowerCase() !==
                  researchContext.selectedIdeaTitle.trim().toLowerCase()
                  ? 'Topik sudah berubah dari ide riset terpilih: hasil riset tetap diteruskan sebagai konteks pilar/seri, tetapi ide lama tidak ditandai terpilih untuk topik baru ini.'
                  : 'Hasil riset dari halaman Ide ikut diteruskan utuh ke Penulis Naskah (sudut orisinal, bukti, pilar, dan seri ide terpilih), walau Periset pipeline tidak diulang.'}
              </p>
            )}

            {/* Langkah 4 Workflow v2: Draft Judul & Konsep Thumbnail (Sebelum Naskah) */}
            <div className="rounded-xl border border-slate-800 bg-slate-950/70 p-3.5 space-y-3 text-xs">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="space-y-0.5">
                  <p className="font-semibold text-slate-100 flex items-center gap-1.5">
                    <ImageIcon className="h-3.5 w-3.5 text-sky-400" aria-hidden="true" />
                    <span>Judul &amp; thumbnail awal (opsional)</span>
                  </p>
                  <p className="text-[11px] text-slate-400">
                    Hasilkan 4 opsi judul + konsep thumbnail sebelum naskah ditulis dan teruskan pilihan ke Penulis Naskah.
                  </p>
                </div>
                <button
                  type="button"
                  disabled={isBusy}
                  onClick={handleGenerateDraftOptions}
                  className="inline-flex items-center gap-1.5 rounded-lg border border-sky-500/40 bg-sky-500/15 px-3 py-1.5 text-xs font-semibold text-sky-200 hover:bg-sky-500/25 disabled:opacity-50"
                >
                  <Sparkles className="h-3.5 w-3.5" aria-hidden="true" />
                  <span>Buat 4 Opsi Draft Judul &amp; Thumbnail</span>
                </button>
              </div>

              {draftPackage && (
                <div className="space-y-3 pt-1">
                  {draftPackage.contextSummary && (
                    <p className="text-[11px] text-slate-400">{draftPackage.contextSummary}</p>
                  )}
                  {draftStale && (
                    <p
                      role="alert"
                      className="rounded-lg border border-amber-500/40 bg-amber-950/50 px-3 py-2 text-[11px] text-amber-100"
                    >
                      Draft ini <strong>basi</strong>: topik atau konteks (platform,
                      profil, gaya, riset) berubah sejak draft dibuat. Draft basi tidak
                      akan diteruskan ke Penulis Naskah — buat ulang opsi draft untuk
                      konteks saat ini.
                    </p>
                  )}
                  <div className="grid gap-2 sm:grid-cols-2">
                    {draftPackage.options.map((opt, idx) => {
                      const selected = draftPackage.selectedIndex === idx;
                      return (
                        <button
                          key={idx}
                          type="button"
                          onClick={() => handleSelectDraftOption(idx)}
                          className={`text-left rounded-lg border p-2.5 space-y-1 transition-colors ${
                            selected
                              ? 'border-sky-400 bg-sky-500/15 text-slate-100'
                              : 'border-slate-800 bg-slate-900/60 text-slate-300 hover:border-slate-700'
                          }`}
                        >
                          <p className="font-semibold text-[11px]">
                            Opsi #{idx + 1}: {opt.title}
                          </p>
                          <p className="text-[10px] text-amber-300 font-mono">
                            Overlay: {opt.thumbnail.mainText}
                          </p>
                          <p className="text-[10px] text-slate-400">{opt.thumbnail.visualElements}</p>
                        </button>
                      );
                    })}
                  </div>

                  <div className="grid gap-2.5 sm:grid-cols-2 rounded-lg border border-slate-800 bg-slate-900/50 p-2.5">
                    <div className="sm:col-span-2 space-y-1">
                      <label htmlFor="draft-selected-title" className="block text-[11px] font-medium text-slate-300">
                        Judul Draft Terpilih (maks 70 karakter, diteruskan ke Penulis & Packaging)
                      </label>
                      <input
                        id="draft-selected-title"
                        type="text"
                        maxLength={70}
                        value={draftTitleText}
                        onChange={(e) => setDraftTitleText(e.target.value)}
                        className="w-full rounded-md border border-slate-700 bg-slate-950 px-2.5 py-1.5 text-slate-100"
                      />
                    </div>
                    <div className="space-y-1">
                      <label htmlFor="draft-thumb-text" className="block text-[11px] text-slate-300">Teks Overlay Thumbnail (maks 4 kata/24 karakter)</label>
                      <input
                        id="draft-thumb-text"
                        type="text"
                        maxLength={24}
                        value={draftThumbText}
                        onChange={(e) => setDraftThumbText(e.target.value)}
                        className="w-full rounded-md border border-slate-700 bg-slate-950 px-2.5 py-1.5 text-slate-100"
                      />
                    </div>
                    <div className="space-y-1">
                      <label htmlFor="draft-thumb-colors" className="block text-[11px] text-slate-300">Palet Warna Thumbnail</label>
                      <input
                        id="draft-thumb-colors"
                        type="text"
                        value={draftThumbColors}
                        onChange={(e) => setDraftThumbColors(e.target.value)}
                        className="w-full rounded-md border border-slate-700 bg-slate-950 px-2.5 py-1.5 text-slate-100"
                      />
                    </div>
                    <div className="sm:col-span-2 space-y-1">
                      <label htmlFor="draft-thumb-visual" className="block text-[11px] text-slate-300">Komposisi Visual Thumbnail</label>
                      <input
                        id="draft-thumb-visual"
                        type="text"
                        value={draftThumbVisual}
                        onChange={(e) => setDraftThumbVisual(e.target.value)}
                        className="w-full rounded-md border border-slate-700 bg-slate-950 px-2.5 py-1.5 text-slate-100"
                      />
                    </div>
                  </div>
                </div>
              )}
            </div>

            {/* Perkiraan panggilan model — detail teknis, terlipat default */}
            <details data-testid="studio-detail-teknis" className="rounded-xl border border-slate-800 bg-slate-950/80 px-4 py-3 text-xs">
              <summary className="cursor-pointer font-medium text-slate-200 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky-400 rounded">
                Lihat detail teknis
              </summary>
              <div className="mt-2 space-y-1.5">
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <div className="flex items-center gap-2 text-slate-300">
                    <Calculator className="h-4 w-4 text-sky-400 shrink-0" aria-hidden="true" />
                    <span>Perkiraan Panggilan Model:</span>
                    <Tooltip
                      text="Menghitung panggilan standar (termasuk pencarian dua langkah jika aktif) serta skenario terburuk jika Kepatuhan memicu hingga 2 putaran revisi penuh."
                      label="Panduan Estimasi Panggilan"
                    />
                  </div>
                  <div className="flex flex-wrap items-center gap-3 font-mono tabular-nums">
                    <span className="text-sky-300 font-semibold">
                      Standar: {callEst.baselineCalls} panggilan
                    </span>
                    <span className="text-slate-400">·</span>
                    <span className="text-amber-300">
                      Skenario revisi (2 putaran, tanpa retry): {callEst.worstCaseCalls} panggilan
                    </span>
                  </div>
                </div>
                <p className="text-[11px] text-slate-400">
                  Estimasi ini adalah perkiraan panggilan baseline dan skenario revisi; tidak menghitung retry jaringan, fallback model, atau perbaikan JSON.
                </p>
              </div>
            </details>

            {displayedError && (
              <div
                role="alert"
                className="rounded-xl border border-rose-500/40 bg-rose-950/60 px-4 py-3 text-xs text-rose-200"
              >
                {displayedError}
              </div>
            )}

            <div className="flex flex-wrap items-center justify-end gap-2">
              {isBusy && (
                <button
                  type="button"
                  onClick={handleCancelPipeline}
                  className="inline-flex items-center gap-1.5 rounded-lg border border-rose-500/40 bg-rose-950/50 px-4 py-2.5 text-xs font-medium text-rose-200 hover:bg-rose-950/80"
                >
                  <XCircle className="h-4 w-4" aria-hidden="true" />
                  <span>Batalkan Pipeline</span>
                </button>
              )}
              <button
                type="submit"
                disabled={isBusy}
                className="inline-flex items-center gap-2 rounded-lg bg-sky-500 px-5 py-2.5 text-sm font-semibold text-slate-950 hover:bg-sky-400 disabled:opacity-60 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky-300 transition-colors"
              >
                {isBusy ? (
                  <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
                ) : (
                  <Play className="h-4 w-4" aria-hidden="true" />
                )}
                <span>
                  {isBusy ? 'Pipeline Sedang Berjalan...' : 'Mulai Buat Paket Video'}
                </span>
              </button>
            </div>
            </div>
          </Card>
        </form>

        {/* Progres Pipeline & Langkah */}
        {activeRun && (
          <Card
            title="3. Progres pipeline"
            description={`Topik: ${activeRun.input.topic} · Platform: ${label(activeRun.input.targetPlatform)}`}
            headerAction={
              <div className="flex flex-wrap items-center gap-2">
                <span className="rounded border border-slate-700 bg-slate-950 px-2.5 py-1 font-mono text-xs text-slate-300 tabular-nums">
                  Putaran Revisi: {activeRun.round}/2
                </span>
                <StatusBadge value={activeRun.status} kind="run" />
                {latestVerdict && <StatusBadge value={latestVerdict.verdict} kind="verdict" />}
              </div>
            }
          >
            <div className="space-y-4">
              {activeRun.status === 'blocked' && (
                <div
                  role="alert"
                  className="flex items-start gap-2.5 rounded-xl border border-rose-500/40 bg-rose-950/60 px-4 py-3 text-xs text-rose-100"
                >
                  <ShieldAlert className="mt-0.5 h-4 w-4 shrink-0 text-rose-300" aria-hidden="true" />
                  <p>
                    {orchestratorOutput?.decision === 'blocked' ? (
                      <>
                        <strong>Paket Diblokir Orkestrator:</strong>{' '}
                        {orchestratorOutput.blockers?.length
                          ? orchestratorOutput.blockers.join('; ')
                          : 'Keputusan Orkestrator blocked tanpa rincian penghambat.'}
                      </>
                    ) : (
                      <>
                        <strong>Paket Diblokir:</strong> Gerbang QA/Kepatuhan menolak paket ini.
                        Periksa temuan langkah terkait lalu perbaiki sebelum lanjut.
                      </>
                    )}
                  </p>
                </div>
              )}

              {activeRun.status === 'paused' && !isBusy && (
                <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-amber-500/40 bg-amber-950/50 px-4 py-3 text-xs text-amber-100">
                  <span>
                    Pipeline dijeda karena ada langkah gagal. Anda dapat menekan <strong>Ulangi</strong> atau <strong>Lewati</strong> pada langkah tersebut.
                  </span>
                  <button
                    type="button"
                    onClick={handleResume}
                    className="inline-flex items-center gap-1.5 rounded-md bg-amber-400 px-3 py-1.5 font-semibold text-slate-950 hover:bg-amber-300"
                  >
                    <Play className="h-3.5 w-3.5" aria-hidden="true" />
                    <span>Lanjutkan Pipeline</span>
                  </button>
                </div>
              )}

              <WorkflowV2Status
                steps={mapPipelineToWorkflowV2(activeRun, state.profile, Boolean(studioEdl), undefined, null, {
                  profileConfigured: state.profileConfigured,
                  hasFinalTitle: hasFinalTitleThumbnailEvidence(historyEntryForActive),
                  hasMetadata: Boolean(studioMetadata),
                  shortsQaStatus: studioShortsQa?.status ?? null,
                  isShortsTarget: isShortFormPlatform(
                    studioEdl?.targetPlatform ?? activeRun.input.targetPlatform
                  ),
                  nicheThresholds: state.nicheThresholds,
                  nicheValidationStatus: nicheValidation.status,
                  nicheValidationDetail: nicheValidation.detail,
                  analyticsCount: scopedAnalyticsEntries.length,
                  hasTtsAssets: studioAssetPresence.hasTtsAssets,
                  hasMediaAssets: studioAssetPresence.hasMediaAssets,
                })}
              />

              <StepList
                run={activeRun}
                isBusy={isBusy}
                onRetryStep={handleRetryStep}
                onSkipStep={handleSkipStep}
                onResumeRun={handleResume}
                selectedStep={selectedStep}
                onSelectStep={setSelectedStep}
              />
            </div>
          </Card>
        )}

        <div id="studio-langkah-3-rencana" className="space-y-6">
          {/* Dokumen naskah: judul episode di atas, kartu adegan, checklist, satu tombol besar ke Rakit Video */}
          <article data-testid="studio-naskah" className="rounded-xl border border-slate-800 bg-slate-950/60 p-4 sm:p-5">
            <p className="text-[11px] font-bold tracking-widest text-amber-300">📄 RENCANA VIDEO · DOKUMEN RENCANA</p>
            <h2 className="mt-1 text-xl font-bold text-slate-100">{episodeTitle}</h2>
            <p className="mt-1 text-xs text-slate-400">
              {label(targetPlatform)} ·{' '}
              {docScenes.length > 0
                ? `${docScenes.length} adegan, total ±${docTotalSec} detik`
                : 'Belum ada naskah'}
              {docCastNames.length > 0 ? ` · Yang main: ${docCastNames.join(', ')}` : ''}
            </p>
            <p className="mt-2 text-xs leading-relaxed text-slate-300">
              Ini dokumen rencana, bukan editor video. Edit video ada di Rakit Video.
            </p>

            <div className="mt-4 rounded-xl border border-emerald-500/40 bg-emerald-950/30 p-3.5">
              <h3 className="text-sm font-semibold text-slate-100">
                Bahan manual Dreamina website
              </h3>
              <p className="mt-1 text-xs leading-relaxed text-slate-300">
                App berhenti di naskah + gambar kunci. Unduh paket ZIP berisi naskah final,
                prompt Seedance per adegan, packaging, dan gambar kunci yang sudah ada.
                Generate videonya manual di website Dreamina: Seedance 2.0 Fast 720p.{' '}
                {dreaminaPromoActive && DREAMINA_UNLIMITED_PROMO
                  ? `Promo Tanpa batas tercatat sampai ${DREAMINA_UNLIMITED_PROMO.endsAtLabel}; cek ulang biayanya di website sebelum generate.`
                  : 'Cek ulang biaya/promo di website Dreamina sebelum generate.'}
                {' '}Paket hanya bisa diunduh setelah Kepatuhan lulus.
              </p>
              <button
                type="button"
                disabled={!dreaminaReadiness.ready || dreaminaDownloadBusy}
                onClick={() => void handleDownloadDreaminaPackage()}
                className="mt-3 w-full rounded-xl bg-emerald-500 px-5 py-3 text-sm font-bold text-slate-950 hover:bg-emerald-400 disabled:cursor-not-allowed disabled:bg-slate-700 disabled:text-slate-300 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-300"
              >
                {dreaminaDownloadBusy
                  ? 'Menyiapkan Paket Dreamina...'
                  : 'Download Paket Dreamina'}
              </button>
              <p className="mt-2 text-[11px] leading-relaxed text-slate-400">
                {dreaminaReadiness.ready
                  ? `Siap diunduh. Gambar kunci tersimpan: ${keyframeDoneShots.length}/${keyframeTotalShots || docScenes.length} adegan; yang belum ada akan ditulis jelas di dalam paket.`
                  : dreaminaReadiness.reason}
              </p>
              {dreaminaDownloadMsg && (
                <p className="mt-2 text-xs text-emerald-200">{dreaminaDownloadMsg}</p>
              )}
            </div>

            {docScenes.length === 0 ? (
              <div className="mt-4 space-y-3">
                <p className="rounded-lg border border-dashed border-slate-700 bg-slate-900/50 p-4 text-xs leading-relaxed text-slate-400">
                  Belum ada naskah untuk dibaca. Isi topik di atas lalu tekan “Mulai Buat Paket
                  Video” — naskah per adegan akan tampil di sini setelah pipeline selesai.
                </p>
                <div className="rounded-xl border border-amber-500/40 bg-amber-950/30 p-4 space-y-2">
                  <p>
                    <span className="rounded bg-amber-400 px-2 py-0.5 text-[11px] font-bold text-slate-950">CONTOH</span>{' '}
                    <span className="text-sm font-semibold text-slate-100">Naskah contoh — 1 adegan, bukan naskah nyata</span>
                  </p>
                  <p className="text-xs text-slate-300">
                    <b className="text-slate-100">{SAMPLE_SCRIPT_SCENE.title}</b>
                    {' · '}
                    {SAMPLE_SCRIPT_SCENE.location} · {SAMPLE_SCRIPT_SCENE.durationSec} detik · {SAMPLE_SCRIPT_SCENE.emotion}
                  </p>
                  <p className="text-xs italic leading-relaxed text-slate-300">{SAMPLE_SCRIPT_SCENE.narration}</p>
                  <ul className="space-y-1.5 text-xs text-slate-200">
                    {SAMPLE_SCRIPT_SCENE.dialogues.map((line) => (
                      <li key={line.speaker} className="rounded-lg border border-slate-800 bg-slate-950/60 px-3 py-2">
                        <b>{line.speaker}</b> <span className="text-slate-400">({line.emotion}):</span> “{line.text}”
                      </li>
                    ))}
                  </ul>
                  <button
                    type="button"
                    onClick={() => setTopic(SAMPLE_TOPIC)}
                    className="rounded-lg bg-amber-400 px-3 py-2 text-xs font-semibold text-slate-950 hover:bg-amber-300 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-amber-200"
                  >
                    Coba contoh ini
                  </button>
                  <p className="text-[11px] text-slate-400">
                    Tombol ini hanya mengisi kolom topik dengan “{SAMPLE_TOPIC}” — naskah asli tetap dibuat pipeline setelah tombol utama ditekan.
                  </p>
                </div>
              </div>
            ) : (
              <>
                <h3 className="mt-4 text-sm font-semibold text-slate-100">
                  Naskah per adegan <span className="font-normal text-slate-400">— {docScenes.length} adegan, total ±{docTotalSec} detik</span>
                </h3>
                <div className="mt-2 space-y-3">
                  {docScenes.map((scene) => (
                    <article
                      key={scene.no}
                      data-testid={`studio-adegan-${scene.no}`}
                      className="rounded-xl border border-slate-800 bg-slate-900/60 p-3.5"
                    >
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-sky-500 text-xs font-bold text-slate-950">
                          {scene.no}
                        </span>
                        <b className="text-sm text-slate-100">{scene.title}</b>
                        <span className="ml-auto font-mono text-[11px] tabular-nums text-slate-400">
                          {scene.startSec}–{scene.startSec + scene.durationSec} dtk
                        </span>
                      </div>
                      {scene.dialogues.length > 0 ? (
                        <div className="mt-2 space-y-1.5">
                          {scene.dialogues.map((line, idx) => (
                            <p key={idx} className="text-sm leading-relaxed text-slate-200">
                              <span className="font-semibold text-sky-300">{line.speaker}</span>
                              {line.emotion ? (
                                <span className="text-slate-400"> ({line.emotion})</span>
                              ) : null}
                              : “{line.text}”
                            </p>
                          ))}
                        </div>
                      ) : scene.narration ? (
                        <p className="mt-2 text-sm leading-relaxed text-slate-200">
                          <span className="font-semibold text-sky-300">Narasi</span>: {scene.narration}
                        </p>
                      ) : null}
                      <dl className="mt-2 grid gap-2 text-xs sm:grid-cols-3">
                        {scene.location && (
                          <div className="rounded-lg bg-slate-950/70 px-2.5 py-1.5">
                            <dt className="text-[10px] font-semibold uppercase tracking-wider text-slate-500">Lokasi</dt>
                            <dd className="mt-0.5 text-slate-200">{scene.location}</dd>
                          </div>
                        )}
                        {scene.emotion && (
                          <div className="rounded-lg bg-slate-950/70 px-2.5 py-1.5">
                            <dt className="text-[10px] font-semibold uppercase tracking-wider text-slate-500">Emosi</dt>
                            <dd className="mt-0.5 text-slate-200">{scene.emotion}</dd>
                          </div>
                        )}
                        <div className="rounded-lg bg-slate-950/70 px-2.5 py-1.5">
                          <dt className="text-[10px] font-semibold uppercase tracking-wider text-slate-500">Durasi</dt>
                          <dd className="mt-0.5 text-slate-200">{scene.durationSec} detik</dd>
                        </div>
                      </dl>
                    </article>
                  ))}
                </div>

                <div className="mt-4 rounded-xl border border-slate-800 bg-slate-900/60 p-3.5">
                  <h3 className="text-sm font-semibold text-slate-100">Rencana oke?</h3>
                  <ul className="mt-2 space-y-2">
                    {docChecklist.map((item) => (
                      <li key={item.title} className="flex items-start gap-2 text-xs">
                        <span
                          aria-hidden="true"
                          className={`mt-0.5 flex h-4 w-4 shrink-0 items-center justify-center rounded-full text-[10px] font-bold ${
                            item.ok ? 'bg-emerald-500/20 text-emerald-300' : 'bg-slate-700/60 text-slate-300'
                          }`}
                        >
                          {item.ok ? '✓' : '○'}
                        </span>
                        <div>
                          <b className="text-slate-100">{item.title}</b>
                          <small className="block text-slate-400">{item.note}</small>
                        </div>
                      </li>
                    ))}
                  </ul>
                </div>

                <button
                  type="button"
                  onClick={() => dispatch({ type: 'SET_SCREEN', screen: 'assembly' })}
                  className="mt-4 w-full rounded-xl bg-sky-500 px-5 py-3.5 text-base font-bold text-slate-950 hover:bg-sky-400 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky-300"
                >
                  Lanjut edit di Rakit Video →
                </button>
                <p className="mt-2 text-center text-[11px] text-slate-400">
                  Di Rakit Video kamu motong video, pasang subtitle dan musik, lalu export.
                </p>

                <details data-testid="studio-naskah-detail-teknis" className="mt-3 rounded-xl border border-slate-800 bg-slate-950/80 px-4 py-3 text-xs">
                  <summary className="cursor-pointer font-medium text-slate-200 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky-400 rounded">
                    Lihat detail teknis
                  </summary>
                  <div className="mt-2 space-y-1.5 text-slate-300">
                    <p>
                      Run: <span className="font-mono text-[11px]">{activeRun?.id ?? '—'}</span> · Status:{' '}
                      {activeRun ? label(activeRun.status) : '—'} · Putaran revisi: {activeRun?.round ?? '—'}/2
                    </p>
                    <p>Model dipakai (dari Pengaturan Model, bukan hardcoded):</p>
                    <ul className="list-disc pl-4">
                      {state.modelConfigs.map((cfg) => (
                        <li key={cfg.agentId}>
                          {label(cfg.agentId)}: {label(cfg.providerId)} ·{' '}
                          <span className="font-mono text-[11px] text-sky-300">{cfg.model || 'belum diatur'}</span>
                        </li>
                      ))}
                    </ul>
                  </div>
                </details>
              </>
            )}
          </article>

          {/* Judul & thumbnail final (setelah daftar adegan ada) */}
        {activeRun && activeRun.steps.visual.status === 'done' && finalReviewData && (
          <Card
            title="Judul & thumbnail final"
            description="Tinjau ulang judul & thumbnail terhadap daftar adegan, lalu simpan judul final ke riwayat."
          >
            <div className="space-y-4 text-xs">
              <div className="grid gap-3 sm:grid-cols-2">
                <div className="rounded-lg border border-slate-800 bg-slate-950/60 p-3 space-y-1.5">
                  <p className="font-semibold text-slate-200">Acuan Draft Awal</p>
                  <p className="text-slate-100">{finalReviewData.draftTitle || '(Belum pakai draft)'}</p>
                  {finalReviewData.draftThumbnail && (
                    <p className="text-[11px] text-slate-400">
                      Overlay: <strong className="text-amber-300">{finalReviewData.draftThumbnail.mainText}</strong> · {finalReviewData.draftThumbnail.colors}
                    </p>
                  )}
                </div>

                <div className="rounded-lg border border-slate-800 bg-slate-950/60 p-3 space-y-1.5">
                  <p className="font-semibold text-slate-200">
                    Shot List Visual Kunci ({finalReviewData.visualShotsSummary.length} shot)
                  </p>
                  <ul className="space-y-1 text-[11px] text-slate-300">
                    {finalReviewData.visualShotsSummary.slice(0, 3).map((shot) => (
                      <li key={shot.no} className="truncate">
                        #{shot.no} ({shot.durationSec}s): {shot.visual}
                      </li>
                    ))}
                  </ul>
                </div>
              </div>

              <form onSubmit={handleSaveFinalTitleToHistory} className="space-y-3">
                {finalReviewData.suggestedTitles.length > 0 && (
                  <div className="flex flex-wrap gap-1.5">
                    {finalReviewData.suggestedTitles.map((t, i) => (
                      <button
                        key={i}
                        type="button"
                        onClick={() => setFinalTitleInput(t)}
                        className="rounded border border-slate-700 bg-slate-900 px-2 py-1 text-[11px] text-slate-300 hover:border-sky-400 hover:text-sky-200"
                      >
                        Pakai: {t.slice(0, 48)}
                      </button>
                    ))}
                  </div>
                )}

                <div className="grid gap-2.5 sm:grid-cols-3">
                  <div className="sm:col-span-3 space-y-1">
                    <label htmlFor="final-title-input" className="block font-medium text-slate-200">
                      Judul Final (Memperbarui field judul pada Riwayat)
                    </label>
                    <input
                      id="final-title-input"
                      type="text"
                      maxLength={70}
                      value={finalTitleInput}
                      onChange={(e) => setFinalTitleInput(e.target.value)}
                      className="w-full rounded-md border border-slate-700 bg-slate-950 px-2.5 py-1.5 text-slate-100"
                    />
                  </div>
                  <div className="space-y-1">
                    <label htmlFor="final-thumb-text" className="block text-[11px] text-slate-300">Teks Overlay Final</label>
                    <input id="final-thumb-text" type="text" maxLength={24} value={finalThumbText} onChange={(e) => setFinalThumbText(e.target.value)} className="w-full rounded-md border border-slate-700 bg-slate-950 px-2.5 py-1.5 text-slate-100" />
                  </div>
                  <div className="space-y-1">
                    <label htmlFor="final-thumb-visual" className="block text-[11px] text-slate-300">Komposisi Visual Final</label>
                    <input id="final-thumb-visual" type="text" value={finalThumbVisual} onChange={(e) => setFinalThumbVisual(e.target.value)} className="w-full rounded-md border border-slate-700 bg-slate-950 px-2.5 py-1.5 text-slate-100" />
                  </div>
                  <div className="space-y-1">
                    <label htmlFor="final-thumb-colors" className="block text-[11px] text-slate-300">Warna Final</label>
                    <input id="final-thumb-colors" type="text" value={finalThumbColors} onChange={(e) => setFinalThumbColors(e.target.value)} className="w-full rounded-md border border-slate-700 bg-slate-950 px-2.5 py-1.5 text-slate-100" />
                  </div>
                </div>

                {finalTitleSavedMsg && (
                  <p className="inline-flex items-center gap-1.5 text-emerald-300">
                    <CheckCircle2 className="h-3.5 w-3.5" aria-hidden="true" />
                    <span>{finalTitleSavedMsg}</span>
                  </p>
                )}

                <div className="flex items-center justify-between gap-2">
                  <span className="text-[11px] text-slate-400">
                    {historyEntryForActive
                      ? 'Menyimpan judul final ke entri riwayat yang ada (tanpa field duplikat).'
                      : 'Tersedia setelah pipeline mencapai tahap selesai & tersimpan di riwayat.'}
                  </span>
                  <button
                    type="submit"
                    disabled={!historyEntryForActive || !finalTitleInput.trim()}
                    className="inline-flex items-center gap-1.5 rounded-lg bg-emerald-500 px-3.5 py-1.5 font-semibold text-slate-950 hover:bg-emerald-400 disabled:opacity-45"
                  >
                    <CheckCircle2 className="h-3.5 w-3.5" aria-hidden="true" />
                    <span>Simpan Judul Final ke Riwayat</span>
                  </button>
                </div>
              </form>
            </div>
          </Card>
        )}

        {/* Tab Hasil Agent */}
        {activeRun && availableTabs.length > 0 && (
          <Card
            id="studio-langkah-4-gambar"
            title="4. Rencana produksi & hasil paket"
            description="Naskah, daftar adegan, judul, dan hasil pemeriksaan. Buka tab Visual untuk melihat rencana produksi dan membuat gambar kunci per adegan."
            tooltip="Jika run sudah selesai dan tersimpan di riwayat, pilihan Hook dan Judul final akan ikut disimpan untuk Audit Konten."
          >
            <div className="space-y-4">
              <Tabs
                items={availableTabs}
                activeId={selectedStep}
                onChange={(id) => setSelectedStep(id as PipelineStepId)}
                ariaLabel="Hasil langkah pipeline"
              />

              {selectedResult ? (
                <AgentOutput
                  result={selectedResult}
                  selectedHookIndex={historyEntryForActive?.selection.hookIndex ?? 0}
                  onSelectHook={
                    historyEntryForActive
                      ? (hookIndex) =>
                          dispatch({
                            type: 'UPDATE_HISTORY_SELECTION',
                            id: historyEntryForActive.id,
                            selection: {
                              ...historyEntryForActive.selection,
                              hookIndex,
                            },
                          })
                      : undefined
                  }
                  selectedTitleIndex={historyEntryForActive?.selection.titleIndex ?? 0}
                  onSelectTitle={
                    historyEntryForActive
                      ? (titleIndex) =>
                          dispatch({
                            type: 'UPDATE_HISTORY_SELECTION',
                            id: historyEntryForActive.id,
                            selection: {
                              ...historyEntryForActive.selection,
                              titleIndex,
                            },
                          })
                      : undefined
                  }
                  targetPlatform={activeRun.input.targetPlatform}
                  targetDuration={state.profile.targetDuration}
                  complianceSkipped={activeRun.steps.compliance.status === 'skipped'}
                  latestVerdict={latestVerdict}
                  runStatus={activeRun.status}
                />
              ) : (
                <div className="rounded-xl border border-dashed border-slate-800 bg-slate-950/40 p-6 text-center text-xs text-slate-400">
                  Pilih salah satu langkah yang sudah selesai untuk melihat hasilnya.
                </div>
              )}
            </div>
          </Card>
        )}
        </div>

        {!activeRun && (
          <div className="rounded-xl border border-dashed border-slate-800 bg-slate-900/40 p-6 text-center text-xs text-slate-400 flex flex-col items-center gap-2">
            <Clapperboard className="h-6 w-6 text-slate-500" aria-hidden="true" />
            <p>
              Masukkan topik video di atas lalu tekan "Mulai Buat Paket Video" untuk menjalankan seluruh pipeline.
            </p>
          </div>
        )}
      </div>

      {/* Kolom Kanan: Riwayat Run */}
      <div className="lg:col-span-4 min-w-0">
        <details data-testid="studio-riwayat" className="rounded-xl border border-slate-800 bg-slate-900/40 px-3 py-2">
          <summary className="cursor-pointer text-xs font-medium text-slate-200 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky-400 rounded">
            Lihat riwayat paket
          </summary>
          <div className="mt-3">
            <Card>
              <HistoryPanel
                entries={state.history}
                activeRunId={activeRun?.id}
                disabled={isBusy}
                onOpenEntry={(entry) => {
                  dispatch({ type: 'SET_ACTIVE_RUN', run: structuredClone(entry.run) });
                  setSelectedStep('orchestrator');
                }}
                onDuplicateEntry={(entry) => {
                  setResearchContext(entry.input.researchContext ?? null);
                  setDraftPackage(null);
                  setTopic(entry.input.topic);
                  setTargetPlatform(entry.input.targetPlatform);
                  setIncludeResearch(entry.input.includeResearch);
                  setContentMode(
                    resolveContentMode({
                      explicit: entry.input.contentMode,
                      profile: entry.profileSnapshot,
                    })
                  );
                  setStyleProfileId(entry.input.styleProfileId ?? '');
                }}
                onDeleteEntry={(id) => dispatch({ type: 'DELETE_HISTORY', id })}
              />
            </Card>
          </div>
        </details>
      </div>
    </div>
    </div>
  );
};
