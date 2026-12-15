import React, { createContext, useCallback, useContext, useEffect, useReducer, useRef } from 'react';
import { HISTORY_MAX } from '../../shared/constants';
import type {
  AgentModelConfig,
  AgentResult,
  AuditHistoryEntry,
  ChannelProfile,
  ChannelWorkspace,
  UserProfilePreset,
  ExportFile,
  HistoryEntry,
  KnowledgeBlock,
  PipelineRun,
  PipelineStepId,
  ProductionModelConfig,
  RunInput,
  StepState,
  StyleProfile,
  StyleReference,
  TtsConfig,
} from '../../shared/schemas';
import type { VideoAnalyticsEntry } from '../../shared/analyticsLoop';
import type { AuditVideoItem } from '../../shared/agentInputs';
import {
  applyFinalTitleToHistoryEntry,
  type ThumbnailConceptDraft,
} from '../../shared/titleThumbnail';
import { isPipelineLocked } from '../agents/pipeline';
import { DEFAULT_KNOWLEDGE } from '../knowledge/blocks';
import {
  DEFAULT_MODEL_CONFIGS,
  DEFAULT_PRODUCTION_MODEL_CONFIGS,
  DEFAULT_TTS_CONFIG,
  MODEL_PRESETS,
  applyModelMigrations,
  mergeProductionModelConfigs,
  productionConfigsForPreset,
  ttsConfigForPreset,
  type ModelPresetId,
} from './defaults';
import {
  clearLocalData,
  load,
  mergeKnowledgeBlocks,
  mergeModelConfigs,
  mergeModelConfigsWithReport,
  save,
  STORAGE_KEY,
  type ClearLocalDataResult,
  type PersistedAppData,
  type RecoveryImportMeta,
} from './persistence';
import { ACTORS_STORAGE_KEY, notifyActorsChanged } from './actors';
import {
  activeProfileLabel,
  activeWorkspace,
  addChannelProfile,
  deleteChannelProfile,
  deleteUserPreset,
  duplicateChannelProfile,
  normalizeChannelProfiles,
  stripUntouchedSeedProfiles,
  EMPTY_CHANNEL_PROFILE,
  switchChannelProfile,
  syncActiveWorkspace,
  upsertUserPreset,
  type ChannelProfilesState,
} from '../../shared/channelProfiles';
import { MAX_CHANNEL_PROFILES, MAX_USER_PROFILE_PRESETS } from '../../shared/schemas';
import { nicheLabelOfProfile, type ProfileLabel } from '../../shared/profileLabel';
import {
  NICHE_VALIDATION_THRESHOLDS_CONFIG,
  type NicheValidationThresholds,
} from '../../shared/nicheValidationConfig';
import { getServerProfiles, putServerProfiles } from '../api/client';
import {
  decideProfileSync,
  profilesPayloadKey,
  profilesPayloadOf,
  type ProfileSyncStatus,
} from './profileSync';
import type { ServerProfilesPayload } from '../../shared/schemas';

export type ScreenId =
  | 'package'
  | 'setup'
  | 'style'
  | 'ideas'
  | 'studio'
  | 'assembly'
  | 'actors'
  | 'audit'
  | 'analytics'
  | 'knowledge'
  | 'models';

/** Urutan tab sesuai sidebar (dipakai validasi hash + urutan nomor). */
export const SCREEN_IDS: readonly ScreenId[] = [
  'package',
  'setup',
  'style',
  'ideas',
  'studio',
  'actors',
  'assembly',
  'audit',
  'analytics',
  'knowledge',
  'models',
];

/**
 * Hash URL per tab, mis. `#/tab/studio`. Hash dipakai supaya reload balik
 * ke tab terakhir tanpa mengubah routing server dan tanpa reload halaman
 * saat pindah tab; tombol kembali/maju browser tetap jalan lewat
 * `hashchange`. Hash yang tidak dikenal diabaikan (tab tidak berubah).
 */
export const SCREEN_HASH_PREFIX = '#/tab/';

export function hashForScreen(screen: ScreenId): string {
  return `${SCREEN_HASH_PREFIX}${screen}`;
}

export function screenFromHash(hash: string | null | undefined): ScreenId | null {
  if (!hash || !hash.startsWith(SCREEN_HASH_PREFIX)) return null;
  const id = hash.slice(SCREEN_HASH_PREFIX.length).split(/[?#]/)[0];
  return (SCREEN_IDS as readonly string[]).includes(id) ? (id as ScreenId) : null;
}

export interface AppState
  extends Omit<
    PersistedAppData,
    'channelProfiles' | 'activeChannelProfileId' | 'userProfilePresets'
  > {
  channelProfiles: ChannelWorkspace[];
  activeChannelProfileId: string;
  userProfilePresets: UserProfilePreset[];
  currentScreen: ScreenId;
  draftRunInput: RunInput | null;
  storageWarning?: string;
  storageConflict?: boolean;
  /** Status sinkron profil channel ke server (bukan data lain). */
  profileSyncStatus: ProfileSyncStatus;
}

export function normalizeInterruptedRun(run: PipelineRun | null | undefined): PipelineRun | null {
  if (!run) return null;
  if (run.status !== 'running') return run;

  const updatedSteps = { ...run.steps };
  (Object.keys(updatedSteps) as PipelineStepId[]).forEach((stepId) => {
    if (updatedSteps[stepId].status === 'running') {
      updatedSteps[stepId] = {
        ...updatedSteps[stepId],
        status: 'failed',
        error:
          'Eksekusi langkah terputus saat tab ditutup atau dimuat ulang. Klik Lanjutkan untuk meneruskan dari langkah ini.',
      };
    }
  });

  return {
    ...run,
    steps: updatedSteps,
    status: 'interrupted',
  };
}

function profilesStateOf(state: AppState): ChannelProfilesState {
  return {
    channelProfiles: state.channelProfiles,
    activeChannelProfileId: state.activeChannelProfileId,
  };
}

/** Label profil aktif untuk menstempel data baru. */
export function currentProfileLabel(state: AppState): ProfileLabel {
  return activeProfileLabel({ ...profilesStateOf(state), profile: state.profile });
}

/**
 * Satu sumber status profil aktif — dipakai banner (AppShell), kartu profil
 * (ActiveChannelSummary), dan header niche (Header) supaya ketiganya tidak
 * pernah beda suara. Profil + status tersimpan dibaca dari workspace
 * channel AKTIF, bukan dari cerminan `state.profile` yang bisa lebih lama
 * (mis. data tersimpan lama). Bila daftar workspace kosong (seharusnya tak
 * terjadi setelah normalisasi), jatuh ke cerminan state.
 */
export interface ActiveProfileStatus {
  profile: ChannelProfile;
  hasProfile: boolean;
  configured: boolean;
  nicheLabel: string;
  profileName: string;
}

export function activeProfileStatus(
  state: Pick<
    AppState,
    'channelProfiles' | 'activeChannelProfileId' | 'profile' | 'profileConfigured'
  >
): ActiveProfileStatus {
  const workspace =
    state.channelProfiles.length > 0 ? activeWorkspace(state) : undefined;
  const profile = workspace?.profile ?? state.profile;
  const configured = workspace?.configured ?? state.profileConfigured;
  return {
    profile,
    hasProfile: Boolean(workspace),
    configured,
    nicheLabel: workspace ? nicheLabelOfProfile(profile) : 'Belum diatur',
    profileName: workspace?.name ?? 'Belum ada profil',
  };
}

export function firstChannelProfileId(state: AppState): string {
  return state.channelProfiles[0]?.id ?? state.activeChannelProfileId;
}

function withSwitchedProfile(
  state: AppState,
  next: ChannelProfilesState
): AppState {
  const workspace = activeWorkspace(next);
  return {
    ...state,
    channelProfiles: next.channelProfiles,
    activeChannelProfileId: next.activeChannelProfileId,
    profile: workspace ? structuredClone(workspace.profile) : structuredClone(EMPTY_CHANNEL_PROFILE),
    profileConfigured: workspace?.configured ?? false,
    // Draft run milik profil sebelumnya tidak bocor ke profil baru.
    draftRunInput: null,
    changesSinceExport: state.changesSinceExport + 1,
  };
}

export function buildDefaultState(): AppState {
  return {
    currentScreen: 'setup',
    draftRunInput: null,
    profile: structuredClone(EMPTY_CHANNEL_PROFILE),
    profileConfigured: false,
    channelProfiles: [],
    activeChannelProfileId: '',
    userProfilePresets: [],
    styleProfiles: [],
    styleReferences: [],
    modelConfigs: applyModelMigrations(structuredClone(DEFAULT_MODEL_CONFIGS), undefined).configs,
    modelMigrationVersion: applyModelMigrations([], undefined).version,
    ttsConfig: structuredClone(DEFAULT_TTS_CONFIG),
    productionModelConfigs: structuredClone(DEFAULT_PRODUCTION_MODEL_CONFIGS),
    nicheThresholds: structuredClone(NICHE_VALIDATION_THRESHOLDS_CONFIG),
    knowledge: structuredClone(DEFAULT_KNOWLEDGE),
    deletedKnowledgeBlockIds: [],
    history: [],
    analyticsEntries: [],
    activeRun: null,
    lastIdeas: undefined,
    lastAudit: undefined,
    lastAnalysis: undefined,
    lastExportedAt: undefined,
    changesSinceExport: 0,
    storageWarning: undefined,
    storageConflict: false,
    profileSyncStatus: 'memuat',
  };
}

export function buildInitialState(): AppState {
  const loaded = load();
  const saved = loaded.data;
  const mergedModels = mergeModelConfigsWithReport(saved?.modelConfigs, DEFAULT_MODEL_CONFIGS);
  // Migrasi satu kali pilihan user: v1 3 agent ke Claude (login),
  // v2 Periset + Analis Performa ke Gemini Flash-Lite, sisanya utuh.
  const modelMigration = applyModelMigrations(
    mergedModels.configs,
    saved?.modelMigrationVersion
  );

  if (
    (mergedModels.warnings.length > 0 || modelMigration.applied) &&
    typeof window !== 'undefined' &&
    window.localStorage
  ) {
    try {
      const raw = window.localStorage.getItem(STORAGE_KEY);
      const parsed = raw ? (JSON.parse(raw) as unknown) : null;
      if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
        (parsed as Record<string, unknown>).modelConfigs = modelMigration.configs;
        (parsed as Record<string, unknown>).modelMigrationVersion = modelMigration.version;
        window.localStorage.setItem(STORAGE_KEY, JSON.stringify(parsed));
      }
    } catch {
      // Abaikan error penyimpanan saat menyimpan hasil migrasi
    }
  }

  const warningParts: string[] = [];
  if (loaded.warning) warningParts.push(loaded.warning);
  if (mergedModels.warnings.length > 0) {
    warningParts.push(mergedModels.warnings.join(' '));
  }

  const savedActiveWorkspace = saved?.channelProfiles?.find(
    (w) => w.id === saved?.activeChannelProfileId
  ) ?? saved?.channelProfiles?.[0];
  const rawProfile =
    savedActiveWorkspace?.profile ?? saved?.profile ?? structuredClone(EMPTY_CHANNEL_PROFILE);
  const rawConfigured =
    savedActiveWorkspace?.configured ?? saved?.profileConfigured ?? false;
  // Migrasi satu kali: profil bawaan Sains yang belum pernah disimpan
  // user dihapus; install baru mulai tanpa profil.
  const stripped = stripUntouchedSeedProfiles({
    profile: rawProfile,
    profileConfigured: rawConfigured,
    channelProfiles: saved?.channelProfiles,
    activeChannelProfileId: saved?.activeChannelProfileId,
  });
  const initialProfile = stripped.profile;
  const initialConfigured = stripped.profileConfigured;
  const profiles = {
    channelProfiles: stripped.channelProfiles,
    activeChannelProfileId: stripped.activeChannelProfileId,
  };
  if (stripped.removed && typeof window !== 'undefined' && window.localStorage) {
    try {
      const raw = window.localStorage.getItem(STORAGE_KEY);
      const parsed = raw ? (JSON.parse(raw) as unknown) : null;
      if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
        const rec = parsed as Record<string, unknown>;
        rec.profile = initialProfile;
        rec.profileConfigured = initialConfigured;
        rec.channelProfiles = profiles.channelProfiles;
        rec.activeChannelProfileId = profiles.activeChannelProfileId;
        window.localStorage.setItem(STORAGE_KEY, JSON.stringify(rec));
      }
    } catch { /* abaikan */ }
  }
  // Hash URL (mis. #/tab/models) menang atas tab awal bawaan supaya reload
  // balik ke tab terakhir; hash tak dikenal diabaikan.
  const hashScreen =
    typeof window !== 'undefined' && window.location
      ? screenFromHash(window.location.hash)
      : null;
  return {
    currentScreen: hashScreen ?? (initialConfigured ? 'studio' : 'setup'),
    draftRunInput: null,
    profile: initialProfile,
    profileConfigured: initialConfigured,
    channelProfiles: profiles.channelProfiles,
    activeChannelProfileId: profiles.activeChannelProfileId,
    userProfilePresets: saved?.userProfilePresets ?? [],
    styleProfiles: saved?.styleProfiles ?? [],
    styleReferences: saved?.styleReferences ?? [],
    modelConfigs: modelMigration.configs,
    modelMigrationVersion: modelMigration.version,
    ttsConfig: saved?.ttsConfig ?? structuredClone(DEFAULT_TTS_CONFIG),
    productionModelConfigs: mergeProductionModelConfigs(saved?.productionModelConfigs),
    nicheThresholds:
      saved?.nicheThresholds ?? structuredClone(NICHE_VALIDATION_THRESHOLDS_CONFIG),
    knowledge: mergeKnowledgeBlocks(
      saved?.knowledge,
      DEFAULT_KNOWLEDGE,
      saved?.deletedKnowledgeBlockIds ?? []
    ),
    deletedKnowledgeBlockIds: saved?.deletedKnowledgeBlockIds ?? [],
    history: saved?.history ?? [],
    analyticsEntries: saved?.analyticsEntries ?? [],
    activeRun: normalizeInterruptedRun(saved?.activeRun),
    lastIdeas: saved?.lastIdeas,
    lastAudit: saved?.lastAudit,
    auditHistory: saved?.auditHistory,
    lastAnalysis: saved?.lastAnalysis,
    lastExportedAt: saved?.lastExportedAt,
    changesSinceExport: saved?.changesSinceExport ?? 0,
    storageWarning: warningParts.length > 0 ? warningParts.join(' ') : undefined,
    storageConflict: false,
    profileSyncStatus: 'memuat',
  };
}

export type AppAction =
  | { type: 'SET_SCREEN'; screen: ScreenId }
  | { type: 'SET_PROFILE'; profile: ChannelProfile }
  | { type: 'ADD_CHANNEL_PROFILE'; workspace: ChannelWorkspace }
  | { type: 'DUPLICATE_CHANNEL_PROFILE'; id: string; newId: string }
  | { type: 'SWITCH_CHANNEL_PROFILE'; id: string }
  | { type: 'DELETE_CHANNEL_PROFILE'; id: string }
  | { type: 'RENAME_CHANNEL_PROFILE'; id: string; name: string }
  | { type: 'SAVE_USER_PROFILE_PRESET'; preset: UserProfilePreset }
  | { type: 'DELETE_USER_PROFILE_PRESET'; id: string }
  | { type: 'SET_DRAFT_RUN_INPUT'; input: RunInput | null }
  | { type: 'ADD_STYLE_REFERENCE'; reference: StyleReference }
  | { type: 'UPDATE_STYLE_REFERENCE'; id: string; patch: Partial<StyleReference> }
  | { type: 'REMOVE_STYLE_REFERENCE'; id: string }
  | { type: 'UPSERT_STYLE_PROFILE'; profile: StyleProfile }
  | { type: 'DELETE_STYLE_PROFILE'; id: string }
  | { type: 'UPDATE_MODEL_CONFIG'; agentId: AgentModelConfig['agentId']; patch: Partial<AgentModelConfig> }
  | { type: 'SET_MODEL_CONFIGS'; configs: AgentModelConfig[] }
  | {
      type: 'SET_ALL_MODEL_CONFIGS';
      configs: AgentModelConfig[];
      ttsConfig: TtsConfig;
      productionModelConfigs: ProductionModelConfig[];
    }
  | { type: 'APPLY_ALL_MOCK_PRESET' }
  | { type: 'APPLY_MODEL_PRESET'; preset: ModelPresetId }
  | { type: 'UPDATE_PRODUCTION_MODEL_CONFIG'; slotId: ProductionModelConfig['slotId']; patch: Partial<ProductionModelConfig> }
  | { type: 'UPDATE_TTS_CONFIG'; patch: Partial<TtsConfig> }
  | { type: 'UPDATE_NICHE_THRESHOLDS'; patch: Partial<NicheValidationThresholds> }
  | { type: 'UPDATE_KNOWLEDGE_BLOCK'; id: string; patch: Partial<KnowledgeBlock> }
  | { type: 'ADD_KNOWLEDGE_BLOCK'; block: KnowledgeBlock }
  | { type: 'DELETE_KNOWLEDGE_BLOCK'; id: string }
  | { type: 'SET_ACTIVE_RUN'; run: PipelineRun | null }
  | { type: 'UPDATE_ACTIVE_RUN_STEP'; stepId: PipelineStepId; state: StepState }
  | { type: 'UPSERT_HISTORY'; entry: HistoryEntry }
  | { type: 'DELETE_HISTORY'; id: string }
  | { type: 'UPDATE_HISTORY_SELECTION'; id: string; selection: { titleIndex: number; hookIndex: number } }
  | {
      type: 'UPDATE_HISTORY_FINAL_TITLE';
      id: string;
      title: string;
      selectionIndex?: number;
      thumbnailConcept?: ThumbnailConceptDraft;
    }
  | { type: 'ADD_ANALYTICS_ENTRY'; entry: VideoAnalyticsEntry }
  | { type: 'DELETE_ANALYTICS_ENTRY'; id: string }
  | { type: 'SET_LAST_IDEAS'; result: AgentResult }
  | { type: 'SET_LAST_AUDIT'; result: AgentResult; videos?: AuditVideoItem[] }
  | { type: 'SET_LAST_ANALYSIS'; result: AgentResult }
  | { type: 'MARK_EXPORTED'; exportedAt: string }
  | { type: 'IMPORT_ALL'; file: ExportFile }
  | {
      type: 'IMPORT_RECOVERY';
      partialData: RecoveryImportMeta['partialData'];
      keptSections: RecoveryImportMeta['keptSections'];
    }
  | { type: 'CLEAR_LOCAL_DATA' }
  | { type: 'RELOAD_FROM_STORAGE'; loaded: AppState }
  | { type: 'RESOLVE_STORAGE_CONFLICT_OVERWRITE' }
  | { type: 'SET_STORAGE_WARNING'; warning?: string; conflict?: boolean }
  | { type: 'APPLY_SERVER_PROFILES'; payload: ServerProfilesPayload }
  | { type: 'SET_PROFILE_SYNC_STATUS'; status: ProfileSyncStatus };

const NON_MUTATING_ACTIONS = new Set<AppAction['type']>([
  'SET_SCREEN',
  'SET_DRAFT_RUN_INPUT',
  'SET_STORAGE_WARNING',
  'CLEAR_LOCAL_DATA',
  'RELOAD_FROM_STORAGE',
  'RESOLVE_STORAGE_CONFLICT_OVERWRITE',
  'APPLY_SERVER_PROFILES',
  'SET_PROFILE_SYNC_STATUS',
]);

export function appReducer(state: AppState, action: AppAction): AppState {
  switch (action.type) {
    case 'SET_SCREEN':
      return { ...state, currentScreen: action.screen };

    case 'SET_PROFILE': {
      const hasWorkspace = state.channelProfiles.some(
        (w) => w.id === state.activeChannelProfileId
      );
      return {
        ...state,
        profile: action.profile,
        profileConfigured: true,
        channelProfiles: hasWorkspace
          ? syncActiveWorkspace(profilesStateOf(state), action.profile, true)
          : [{
              id: 'profile-1',
              name: nicheLabelOfProfile(action.profile),
              profile: structuredClone(action.profile),
              configured: true,
            }],
        activeChannelProfileId: hasWorkspace ? state.activeChannelProfileId : 'profile-1',
        changesSinceExport: state.changesSinceExport + 1,
      };
    }

    case 'ADD_CHANNEL_PROFILE': {
      if (state.channelProfiles.length >= MAX_CHANNEL_PROFILES) return state;
      const synced = {
        channelProfiles: syncActiveWorkspace(
          profilesStateOf(state),
          state.profile,
          state.profileConfigured
        ),
        activeChannelProfileId: state.activeChannelProfileId,
      };
      const next = addChannelProfile(synced, action.workspace);
      return next === synced ? state : withSwitchedProfile(state, next);
    }

    case 'DUPLICATE_CHANNEL_PROFILE': {
      if (state.channelProfiles.length >= MAX_CHANNEL_PROFILES) return state;
      const synced = {
        channelProfiles: syncActiveWorkspace(
          profilesStateOf(state),
          state.profile,
          state.profileConfigured
        ),
        activeChannelProfileId: state.activeChannelProfileId,
      };
      const next = duplicateChannelProfile(synced, action.id, action.newId);
      return next.channelProfiles.length === synced.channelProfiles.length
        ? state
        : withSwitchedProfile(state, next);
    }

    case 'SWITCH_CHANNEL_PROFILE': {
      if (action.id === state.activeChannelProfileId) return state;
      const synced = {
        channelProfiles: syncActiveWorkspace(
          profilesStateOf(state),
          state.profile,
          state.profileConfigured
        ),
        activeChannelProfileId: state.activeChannelProfileId,
      };
      const next = switchChannelProfile(synced, action.id);
      return next.activeChannelProfileId === state.activeChannelProfileId
        ? state
        : withSwitchedProfile(state, next);
    }

    case 'DELETE_CHANNEL_PROFILE': {
      const synced = {
        channelProfiles: syncActiveWorkspace(
          profilesStateOf(state),
          state.profile,
          state.profileConfigured
        ),
        activeChannelProfileId: state.activeChannelProfileId,
      };
      const next = deleteChannelProfile(synced, action.id);
      if (next.channelProfiles.length === synced.channelProfiles.length) return state;
      if (action.id === state.activeChannelProfileId) {
        return withSwitchedProfile(state, next);
      }
      return {
        ...state,
        channelProfiles: next.channelProfiles,
        changesSinceExport: state.changesSinceExport + 1,
      };
    }

    case 'RENAME_CHANNEL_PROFILE': {
      const name = action.name.trim().slice(0, 200);
      if (!name) return state;
      return {
        ...state,
        channelProfiles: state.channelProfiles.map((w) =>
          w.id === action.id ? { ...w, name } : w
        ),
        changesSinceExport: state.changesSinceExport + 1,
      };
    }

    case 'SAVE_USER_PROFILE_PRESET': {
      const exists = state.userProfilePresets.some((p) => p.id === action.preset.id);
      if (!exists && state.userProfilePresets.length >= MAX_USER_PROFILE_PRESETS) {
        return state;
      }
      return {
        ...state,
        userProfilePresets: upsertUserPreset(state.userProfilePresets, action.preset),
        changesSinceExport: state.changesSinceExport + 1,
      };
    }

    case 'DELETE_USER_PROFILE_PRESET':
      return {
        ...state,
        userProfilePresets: deleteUserPreset(state.userProfilePresets, action.id),
        changesSinceExport: state.changesSinceExport + 1,
      };

    case 'SET_DRAFT_RUN_INPUT':
      return {
        ...state,
        draftRunInput: action.input
          ? {
              ...action.input,
              profileLabel: action.input.profileLabel ?? currentProfileLabel(state),
            }
          : null,
      };

    case 'ADD_STYLE_REFERENCE':
      return {
        ...state,
        styleReferences: [
          {
            ...action.reference,
            profileLabel: action.reference.profileLabel ?? currentProfileLabel(state),
          },
          ...state.styleReferences,
        ],
        changesSinceExport: state.changesSinceExport + 1,
      };

    case 'UPDATE_STYLE_REFERENCE':
      return {
        ...state,
        styleReferences: state.styleReferences.map((r) =>
          r.id === action.id ? { ...r, ...action.patch } : r
        ),
        changesSinceExport: state.changesSinceExport + 1,
      };

    case 'REMOVE_STYLE_REFERENCE':
      return {
        ...state,
        styleReferences: state.styleReferences.filter((r) => r.id !== action.id),
        changesSinceExport: state.changesSinceExport + 1,
      };

    case 'UPSERT_STYLE_PROFILE': {
      const existing = state.styleProfiles.find((p) => p.id === action.profile.id);
      const stamped = {
        ...action.profile,
        profileLabel:
          action.profile.profileLabel ??
          existing?.profileLabel ??
          currentProfileLabel(state),
      };
      return {
        ...state,
        styleProfiles: existing
          ? state.styleProfiles.map((p) => (p.id === stamped.id ? stamped : p))
          : [stamped, ...state.styleProfiles],
        changesSinceExport: state.changesSinceExport + 1,
      };
    }

    case 'DELETE_STYLE_PROFILE':
      return {
        ...state,
        styleProfiles: state.styleProfiles.filter((p) => p.id !== action.id),
        changesSinceExport: state.changesSinceExport + 1,
      };

    case 'UPDATE_MODEL_CONFIG':
      return {
        ...state,
        modelConfigs: state.modelConfigs.map((c) =>
          c.agentId === action.agentId ? { ...c, ...action.patch } : c
        ),
        changesSinceExport: state.changesSinceExport + 1,
      };

    case 'SET_MODEL_CONFIGS':
      return {
        ...state,
        modelConfigs: action.configs,
        changesSinceExport: state.changesSinceExport + 1,
      };

    case 'SET_ALL_MODEL_CONFIGS':
      return {
        ...state,
        modelConfigs: action.configs,
        ttsConfig: action.ttsConfig,
        productionModelConfigs: action.productionModelConfigs,
        changesSinceExport: state.changesSinceExport + 1,
      };

    case 'APPLY_ALL_MOCK_PRESET':
      return {
        ...state,
        // Base URL Kustom tersimpan dipertahankan agar kembali ke Custom tidak kosong.
        modelConfigs: MODEL_PRESETS.all_mock().map((c) => ({
          ...c,
          customBaseUrl:
            state.modelConfigs.find((prev) => prev.agentId === c.agentId)?.customBaseUrl ?? '',
        })),
        ttsConfig: ttsConfigForPreset(state.ttsConfig ?? DEFAULT_TTS_CONFIG, 'all_mock'),
        productionModelConfigs: productionConfigsForPreset(
          state.productionModelConfigs,
          'all_mock'
        ),
        changesSinceExport: state.changesSinceExport + 1,
      };

    case 'APPLY_MODEL_PRESET':
      return {
        ...state,
        modelConfigs: MODEL_PRESETS[action.preset]().map((c) => ({
          ...c,
          customBaseUrl:
            state.modelConfigs.find((prev) => prev.agentId === c.agentId)?.customBaseUrl ?? '',
        })),
        ttsConfig: ttsConfigForPreset(state.ttsConfig ?? DEFAULT_TTS_CONFIG, action.preset),
        productionModelConfigs: productionConfigsForPreset(
          state.productionModelConfigs,
          action.preset
        ),
        changesSinceExport: state.changesSinceExport + 1,
      };

    case 'UPDATE_PRODUCTION_MODEL_CONFIG':
      return {
        ...state,
        productionModelConfigs: mergeProductionModelConfigs(state.productionModelConfigs).map(
          (c) => (c.slotId === action.slotId ? { ...c, ...action.patch, slotId: c.slotId } : c)
        ),
        changesSinceExport: state.changesSinceExport + 1,
      };

    case 'UPDATE_TTS_CONFIG':
      return {
        ...state,
        ttsConfig: {
          ...(state.ttsConfig ?? DEFAULT_TTS_CONFIG),
          ...action.patch,
        },
        changesSinceExport: state.changesSinceExport + 1,
      };

    case 'UPDATE_NICHE_THRESHOLDS':
      return {
        ...state,
        nicheThresholds: {
          ...(state.nicheThresholds ?? NICHE_VALIDATION_THRESHOLDS_CONFIG),
          ...action.patch,
        },
        changesSinceExport: state.changesSinceExport + 1,
      };

    case 'UPDATE_KNOWLEDGE_BLOCK':
      return {
        ...state,
        knowledge: state.knowledge.map((b) =>
          b.id === action.id ? { ...b, ...action.patch } : b
        ),
        changesSinceExport: state.changesSinceExport + 1,
      };

    case 'ADD_KNOWLEDGE_BLOCK': {
      if (state.knowledge.some((b) => b.id === action.block.id)) return state;
      return {
        ...state,
        knowledge: [...state.knowledge, action.block],
        deletedKnowledgeBlockIds: (state.deletedKnowledgeBlockIds ?? []).filter(
          (id) => id !== action.block.id
        ),
        changesSinceExport: state.changesSinceExport + 1,
      };
    }

    case 'DELETE_KNOWLEDGE_BLOCK': {
      if (!state.knowledge.some((b) => b.id === action.id)) return state;
      const isDefault = DEFAULT_KNOWLEDGE.some((b) => b.id === action.id);
      const deleted = state.deletedKnowledgeBlockIds ?? [];
      return {
        ...state,
        knowledge: state.knowledge.filter((b) => b.id !== action.id),
        deletedKnowledgeBlockIds:
          isDefault && !deleted.includes(action.id)
            ? [...deleted, action.id]
            : deleted,
        changesSinceExport: state.changesSinceExport + 1,
      };
    }

    case 'SET_ACTIVE_RUN':
      return { ...state, activeRun: action.run };

    case 'UPDATE_ACTIVE_RUN_STEP': {
      if (!state.activeRun) return state;
      return {
        ...state,
        activeRun: {
          ...state.activeRun,
          steps: {
            ...state.activeRun.steps,
            [action.stepId]: action.state,
          },
        },
      };
    }

    case 'UPSERT_HISTORY': {
      const existing = state.history.find((h) => h.id === action.entry.id);
      // Entri baru dicatat milik profil aktif; entri lama yang diperbarui
      // mempertahankan label asalnya (termasuk tanpa label).
      const label =
        action.entry.profileLabel ??
        action.entry.input.profileLabel ??
        existing?.profileLabel ??
        (existing ? undefined : currentProfileLabel(state));
      const entry: HistoryEntry = {
        ...action.entry,
        ...(label ? { profileLabel: label } : {}),
        input: {
          ...action.entry.input,
          ...(label ? { profileLabel: label } : {}),
        },
      };
      const filtered = state.history.filter((h) => h.id !== entry.id);
      const nextHistory = [entry, ...filtered].slice(0, HISTORY_MAX);
      return {
        ...state,
        history: nextHistory,
        changesSinceExport: state.changesSinceExport + 1,
      };
    }

    case 'DELETE_HISTORY':
      return {
        ...state,
        history: state.history.filter((h) => h.id !== action.id),
        activeRun: state.activeRun?.id === action.id ? null : state.activeRun,
        changesSinceExport: state.changesSinceExport + 1,
      };

    case 'UPDATE_HISTORY_SELECTION':
      return {
        ...state,
        history: state.history.map((h) =>
          h.id === action.id ? { ...h, selection: action.selection } : h
        ),
        changesSinceExport: state.changesSinceExport + 1,
      };

    case 'UPDATE_HISTORY_FINAL_TITLE': {
      let updatedRun: PipelineRun | null = state.activeRun;
      const nextHistory = state.history.map((h) => {
        if (h.id !== action.id) return h;
        const nextEntry = applyFinalTitleToHistoryEntry(h, {
          title: action.title,
          selectionIndex: action.selectionIndex,
          thumbnailConcept: action.thumbnailConcept,
        });
        if (updatedRun && updatedRun.id === h.id) {
          updatedRun = nextEntry.run;
        }
        return nextEntry;
      });
      return {
        ...state,
        history: nextHistory,
        activeRun: updatedRun,
        changesSinceExport: state.changesSinceExport + 1,
      };
    }

    case 'ADD_ANALYTICS_ENTRY': {
      const existing = (state.analyticsEntries ?? []).find(
        (e) => e.id === action.entry.id
      );
      const entry: VideoAnalyticsEntry = {
        ...action.entry,
        niche:
          action.entry.niche ??
          existing?.niche ??
          nicheLabelOfProfile(state.profile),
        profileLabel:
          action.entry.profileLabel ??
          existing?.profileLabel ??
          (existing ? undefined : currentProfileLabel(state)),
      };
      const filtered = (state.analyticsEntries ?? []).filter((e) => e.id !== entry.id);
      return {
        ...state,
        analyticsEntries: [entry, ...filtered].slice(0, 50),
        changesSinceExport: state.changesSinceExport + 1,
      };
    }

    case 'DELETE_ANALYTICS_ENTRY':
      return {
        ...state,
        analyticsEntries: (state.analyticsEntries ?? []).filter((e) => e.id !== action.id),
        changesSinceExport: state.changesSinceExport + 1,
      };

    case 'SET_LAST_IDEAS':
      return {
        ...state,
        lastIdeas: {
          ...action.result,
          profileLabel: action.result.profileLabel ?? currentProfileLabel(state),
        },
        changesSinceExport: state.changesSinceExport + 1,
      };

    case 'SET_LAST_AUDIT': {
      // Hasil audit baru TIDAK menimpa hasil lama tanpa jejak: entri
      // terbaru masuk riwayat (maks 10) lengkap dengan daftar video yang
      // diaudit + tanggalnya; lastAudit tetap menunjuk hasil terbaru.
      const stampedResult = {
        ...action.result,
        profileLabel: action.result.profileLabel ?? currentProfileLabel(state),
      };
      const entry: AuditHistoryEntry | null =
        action.videos && action.videos.length > 0
          ? {
              id: `audit-${new Date().toISOString()}-${(state.auditHistory?.length ?? 0) + 1}`,
              createdAt: new Date().toISOString(),
              profileLabel: stampedResult.profileLabel,
              videos: action.videos,
              result: stampedResult,
            }
          : null;
      return {
        ...state,
        lastAudit: stampedResult,
        ...(entry
          ? { auditHistory: [entry, ...(state.auditHistory ?? [])].slice(0, 10) }
          : {}),
        changesSinceExport: state.changesSinceExport + 1,
      };
    }

    case 'SET_LAST_ANALYSIS':
      return {
        ...state,
        lastAnalysis: {
          ...action.result,
          profileLabel: action.result.profileLabel ?? currentProfileLabel(state),
        },
        changesSinceExport: state.changesSinceExport + 1,
      };

    case 'MARK_EXPORTED':
      return {
        ...state,
        lastExportedAt: action.exportedAt,
        changesSinceExport: 0,
      };

    case 'IMPORT_ALL': {
      // File lama tanpa channelProfiles: profilnya jadi profil pertama.
      const importedProfiles = normalizeChannelProfiles({
        profile: action.file.profile,
        profileConfigured: true,
        channelProfiles: action.file.channelProfiles,
        activeChannelProfileId: action.file.activeChannelProfileId,
      });
      const importedEmpty = importedProfiles.channelProfiles.length === 0;
      return {
        ...state,
        profile: importedEmpty ? structuredClone(EMPTY_CHANNEL_PROFILE) : action.file.profile,
        profileConfigured: !importedEmpty,
        channelProfiles: importedProfiles.channelProfiles,
        activeChannelProfileId: importedProfiles.activeChannelProfileId,
        userProfilePresets: action.file.userProfilePresets ?? [],
        draftRunInput: null,
        styleProfiles: action.file.styleProfiles,
        styleReferences: action.file.styleReferences,
        modelConfigs: mergeModelConfigs(action.file.modelConfigs, DEFAULT_MODEL_CONFIGS),
        ttsConfig: action.file.ttsConfig ?? structuredClone(DEFAULT_TTS_CONFIG),
        productionModelConfigs: mergeProductionModelConfigs(action.file.productionModelConfigs),
        nicheThresholds:
          action.file.nicheThresholds ??
          structuredClone(NICHE_VALIDATION_THRESHOLDS_CONFIG),
        knowledge: mergeKnowledgeBlocks(
          action.file.knowledge,
          DEFAULT_KNOWLEDGE,
          action.file.deletedKnowledgeBlockIds ?? []
        ),
        deletedKnowledgeBlockIds: action.file.deletedKnowledgeBlockIds ?? [],
        history: action.file.history.slice(0, HISTORY_MAX),
        analyticsEntries: action.file.analyticsEntries ?? [],
        lastIdeas: action.file.lastIdeas,
        lastAudit: action.file.lastAudit,
        auditHistory: action.file.auditHistory,
        lastAnalysis: action.file.lastAnalysis,
        activeRun: null,
        changesSinceExport: 0,
        storageConflict: false,
        storageWarning: undefined,
      };
    }

    case 'IMPORT_RECOVERY': {
      const kept = new Set(action.keptSections);
      const partial = action.partialData;
      const recoveryProfiles =
        kept.has('channelProfiles') && partial.channelProfiles?.length
          ? normalizeChannelProfiles({
              profile:
                kept.has('profile') && partial.profile
                  ? partial.profile
                  : (partial.channelProfiles.find(
                      (w) => w.id === partial.activeChannelProfileId
                    ) ?? partial.channelProfiles[0]).profile,
              profileConfigured: kept.has('profile') && partial.profile ? true : undefined,
              channelProfiles: partial.channelProfiles,
              activeChannelProfileId: partial.activeChannelProfileId,
            })
          : kept.has('profile') && partial.profile
            ? normalizeChannelProfiles({
                profile: partial.profile,
                profileConfigured: true,
              })
            : null;
      return {
        ...state,
        ...(kept.has('profile') && partial.profile
          ? { profile: partial.profile, profileConfigured: true }
          : recoveryProfiles
            ? {
                profile: structuredClone(activeWorkspace(recoveryProfiles).profile),
                profileConfigured: activeWorkspace(recoveryProfiles).configured,
              }
            : {}),
        ...(recoveryProfiles
          ? {
              channelProfiles: recoveryProfiles.channelProfiles,
              activeChannelProfileId: recoveryProfiles.activeChannelProfileId,
              draftRunInput: null,
            }
          : {}),
        ...(kept.has('userProfilePresets') && partial.userProfilePresets
          ? { userProfilePresets: partial.userProfilePresets }
          : {}),
        ...(kept.has('styleProfiles') && partial.styleProfiles
          ? { styleProfiles: partial.styleProfiles }
          : {}),
        ...(kept.has('styleReferences') && partial.styleReferences
          ? { styleReferences: partial.styleReferences }
          : {}),
        ...(kept.has('modelConfigs') && partial.modelConfigs
          ? { modelConfigs: mergeModelConfigs(partial.modelConfigs, DEFAULT_MODEL_CONFIGS) }
          : {}),
        ...(kept.has('ttsConfig') && partial.ttsConfig
          ? { ttsConfig: partial.ttsConfig }
          : {}),
        ...(kept.has('productionModelConfigs') && partial.productionModelConfigs
          ? {
              productionModelConfigs: mergeProductionModelConfigs(
                partial.productionModelConfigs
              ),
            }
          : {}),
        ...(kept.has('nicheThresholds') && partial.nicheThresholds
          ? { nicheThresholds: partial.nicheThresholds }
          : {}),
        ...(kept.has('knowledge') && partial.knowledge
          ? {
              knowledge: mergeKnowledgeBlocks(
                partial.knowledge,
                DEFAULT_KNOWLEDGE,
                state.deletedKnowledgeBlockIds ?? []
              ),
            }
          : {}),
        ...(kept.has('history') && partial.history
          ? { history: partial.history.slice(0, HISTORY_MAX) }
          : {}),
        ...(kept.has('analyticsEntries') && partial.analyticsEntries
          ? { analyticsEntries: partial.analyticsEntries.slice(0, 50) }
          : {}),
        ...(kept.has('lastIdeas') ? { lastIdeas: partial.lastIdeas } : {}),
        ...(kept.has('lastAudit') ? { lastAudit: partial.lastAudit } : {}),
        ...(kept.has('auditHistory') ? { auditHistory: partial.auditHistory } : {}),
        ...(kept.has('lastAnalysis') ? { lastAnalysis: partial.lastAnalysis } : {}),
        changesSinceExport: state.changesSinceExport + 1,
        storageConflict: false,
        storageWarning: undefined,
      };
    }

    case 'CLEAR_LOCAL_DATA':
      return buildDefaultState();

    case 'RELOAD_FROM_STORAGE':
      return {
        ...action.loaded,
        currentScreen: state.currentScreen,
        storageConflict: false,
      };

    case 'RESOLVE_STORAGE_CONFLICT_OVERWRITE':
      return {
        ...state,
        storageConflict: false,
        storageWarning: undefined,
      };

    case 'SET_STORAGE_WARNING': {
      // Menutup banner BUKAN penyelesaian konflik antar-tab: flag konflik
      // hanya boleh dibersihkan oleh Muat data tab terbaru / Timpa dengan
      // data tab ini / impor / hapus semua. Tanpa ini, banner hilang tetapi
      // flag internal tetap mengunci penyimpanan diam-diam.
      const conflict = action.conflict === true ? true : state.storageConflict;
      return {
        ...state,
        storageConflict: conflict,
        storageWarning:
          action.warning ??
          (conflict
            ? state.storageWarning ??
              'Data diubah di tab lain. Pilih "Muat data tab terbaru" atau "Timpa dengan data tab ini" agar penyimpanan tab ini aktif lagi.'
            : undefined),
      };
    }

    case 'APPLY_SERVER_PROFILES': {
      // Server menang atas cache localStorage origin ini.
      const workspace = action.payload.channelProfiles.find(
        (w) => w.id === action.payload.activeChannelProfileId
      );
      return {
        ...state,
        channelProfiles: structuredClone(action.payload.channelProfiles),
        activeChannelProfileId: action.payload.activeChannelProfileId,
        userProfilePresets: structuredClone(action.payload.userProfilePresets),
        profile: workspace
          ? structuredClone(workspace.profile)
          : structuredClone(EMPTY_CHANNEL_PROFILE),
        profileConfigured: workspace?.configured ?? false,
        draftRunInput: null,
        profileSyncStatus: 'tersimpan',
      };
    }

    case 'SET_PROFILE_SYNC_STATUS':
      return state.profileSyncStatus === action.status
        ? state
        : { ...state, profileSyncStatus: action.status };

    default:
      return state;
  }
}

export function shouldFlushPendingSave(flags: {
  hasUserMutations: boolean;
  externalTabConflict: boolean;
}): boolean {
  return flags.hasUserMutations && !flags.externalTabConflict;
}

export interface StoreContextValue {
  state: AppState;
  dispatch: React.Dispatch<AppAction>;
  reloadFromStorage: () => void;
  overwriteStorageFromCurrentTab: () => void;
  /** Hapus semua data lokal (termasuk aktor+foto) dan tunggu konfirmasinya. */
  clearAllLocalData: () => Promise<ClearLocalDataResult>;
}

const StoreContext = createContext<StoreContextValue | null>(null);

export const StoreProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const [state, rawDispatch] = useReducer(appReducer, undefined, buildInitialState);
  const snapshotRef = useRef<PersistedAppData>(extractPersistedSnapshot(state));
  const warningRef = useRef<string | undefined>(state.storageWarning);
  const debounceTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const skipInitialSaveRef = useRef(true);
  const hasUserMutationsRef = useRef(false);
  const externalTabConflictRef = useRef(false);
  // Sinkron profil ke server: siap setelah GET awal selesai; kunci payload
  // terakhir yang diketahui server agar tidak PUT berulang/loop.
  const profileSyncReadyRef = useRef(false);
  const lastSyncedProfilesKeyRef = useRef<string | null>(null);
  const profileSyncTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const lastFailedProfilesKeyRef = useRef<string | null>(null);
  const stateRef = useRef(state);
  stateRef.current = state;

  snapshotRef.current = extractPersistedSnapshot(state);
  warningRef.current = state.storageWarning;

  const clearAllLocalData = useCallback(async (): Promise<ClearLocalDataResult> => {
    if (debounceTimerRef.current) {
      clearTimeout(debounceTimerRef.current);
      debounceTimerRef.current = null;
    }
    hasUserMutationsRef.current = false;
    const result = await clearLocalData();
    // Profil channel juga dikosongkan di server, kalau tidak profil
    // yang baru dihapus akan muncul lagi dari server saat muat berikutnya.
    try {
      const empty: ServerProfilesPayload = {
        channelProfiles: [],
        activeChannelProfileId: '',
        userProfilePresets: [],
      };
      await putServerProfiles(empty);
      lastSyncedProfilesKeyRef.current = profilesPayloadKey(empty);
      profileSyncReadyRef.current = true;
    } catch {
      result.failures.push(
        'Profil channel di server gagal dikosongkan; profil bisa muncul lagi saat aplikasi dimuat ulang.'
      );
      result.ok = false;
    }
    if (result.metadataCleared) {
      externalTabConflictRef.current = false;
      rawDispatch({ type: 'CLEAR_LOCAL_DATA' });
      rawDispatch({
        type: 'SET_PROFILE_SYNC_STATUS',
        status: result.ok ? 'tersimpan' : 'gagal',
      });
    }
    if (!result.ok) {
      rawDispatch({
        type: 'SET_STORAGE_WARNING',
        warning: `Hapus semua data lokal belum tuntas: ${result.failures.join(' ')}`,
        conflict: false,
      });
    }
    return result;
  }, []);
  const clearAllLocalDataRef = useRef(clearAllLocalData);
  clearAllLocalDataRef.current = clearAllLocalData;

  const dispatch = useCallback((action: AppAction) => {
    if (
      (action.type === 'RELOAD_FROM_STORAGE' ||
        action.type === 'RESOLVE_STORAGE_CONFLICT_OVERWRITE') &&
      isPipelineLocked()
    ) {
      rawDispatch({
        type: 'SET_STORAGE_WARNING',
        warning: 'Tunggu pipeline selesai sebelum menyinkronkan atau menimpa data tab.',
      });
      return;
    }

    if (action.type === 'CLEAR_LOCAL_DATA') {
      void clearAllLocalDataRef.current();
      return;
    }

    if (action.type === 'RELOAD_FROM_STORAGE') {
      if (debounceTimerRef.current) {
        clearTimeout(debounceTimerRef.current);
        debounceTimerRef.current = null;
      }
      hasUserMutationsRef.current = false;
      externalTabConflictRef.current = false;
      rawDispatch(action);
      return;
    }

    if (action.type === 'RESOLVE_STORAGE_CONFLICT_OVERWRITE') {
      if (debounceTimerRef.current) {
        clearTimeout(debounceTimerRef.current);
        debounceTimerRef.current = null;
      }
      externalTabConflictRef.current = false;
      hasUserMutationsRef.current = true;
      rawDispatch(action);
      const result = save(snapshotRef.current);
      if (result.warning) {
        rawDispatch({ type: 'SET_STORAGE_WARNING', warning: result.warning, conflict: false });
      }
      return;
    }

    if (action.type === 'IMPORT_ALL' || action.type === 'IMPORT_RECOVERY') {
      externalTabConflictRef.current = false;
    }

    if (!NON_MUTATING_ACTIONS.has(action.type)) {
      hasUserMutationsRef.current = true;
    }

    rawDispatch(action);
  }, []);

  const reloadFromStorage = useCallback(() => {
    const next = buildInitialState();
    dispatch({ type: 'RELOAD_FROM_STORAGE', loaded: next });
  }, [dispatch]);

  const overwriteStorageFromCurrentTab = useCallback(() => {
    dispatch({ type: 'RESOLVE_STORAGE_CONFLICT_OVERWRITE' });
  }, [dispatch]);

  // Sinkron tab aktif <-> hash URL (#/tab/<id>): pindah tab menulis hash
  // (tanpa reload halaman), tombol kembali/maju + edit hash manual dibaca
  // lewat `hashchange`. Hash tak dikenal diabaikan agar navigasi tidak rusak.
  const screenRef = useRef(state.currentScreen);
  screenRef.current = state.currentScreen;
  useEffect(() => {
    if (typeof window === 'undefined') return;
    const handleHashChange = () => {
      const next = screenFromHash(window.location?.hash);
      if (next && next !== screenRef.current) {
        rawDispatch({ type: 'SET_SCREEN', screen: next });
      }
    };
    window.addEventListener('hashchange', handleHashChange);
    return () => {
      window.removeEventListener('hashchange', handleHashChange);
    };
  }, []);
  useEffect(() => {
    if (typeof window === 'undefined') return;
    const expected = hashForScreen(state.currentScreen);
    if (window.location && window.location.hash !== expected) {
      window.location.hash = expected;
    }
  }, [state.currentScreen]);

  // Muat profil dari server saat start. Server menang atas cache
  // localStorage; server kosong + profil lokal ada = migrasi unggah sekali.
  useEffect(() => {
    let cancelled = false;
    void (async () => {
      try {
        const server = await getServerProfiles();
        if (cancelled) return;
        const local = profilesPayloadOf(stateRef.current);
        const decision = decideProfileSync(server, local);
        if (decision.action === 'use-server') {
          lastSyncedProfilesKeyRef.current = profilesPayloadKey(decision.payload);
          profileSyncReadyRef.current = true;
          rawDispatch({ type: 'APPLY_SERVER_PROFILES', payload: decision.payload });
          // Perbarui cache localStorage origin ini dengan profil server.
          const workspace = decision.payload.channelProfiles.find(
            (w) => w.id === decision.payload.activeChannelProfileId
          );
          save({
            ...snapshotRef.current,
            profile: workspace
              ? structuredClone(workspace.profile)
              : structuredClone(EMPTY_CHANNEL_PROFILE),
            profileConfigured: workspace?.configured ?? false,
            channelProfiles: structuredClone(decision.payload.channelProfiles),
            activeChannelProfileId: decision.payload.activeChannelProfileId,
            userProfilePresets: structuredClone(decision.payload.userProfilePresets),
          });
        } else if (decision.action === 'upload-local') {
          rawDispatch({ type: 'SET_PROFILE_SYNC_STATUS', status: 'menyimpan' });
          const saved = await putServerProfiles(decision.payload);
          if (cancelled) return;
          lastSyncedProfilesKeyRef.current = profilesPayloadKey(saved);
          profileSyncReadyRef.current = true;
          rawDispatch({ type: 'SET_PROFILE_SYNC_STATUS', status: 'tersimpan' });
        } else {
          lastSyncedProfilesKeyRef.current = profilesPayloadKey(local);
          profileSyncReadyRef.current = true;
          rawDispatch({ type: 'SET_PROFILE_SYNC_STATUS', status: 'tersimpan' });
        }
      } catch {
        if (cancelled) return;
        // Server belum terjangkau: cache localStorage tetap dipakai jujur,
        // perubahan berikutnya tetap dicoba disimpan ke server.
        profileSyncReadyRef.current = true;
        rawDispatch({ type: 'SET_PROFILE_SYNC_STATUS', status: 'cache' });
      }
    })();
    return () => {
      cancelled = true;
    };
    // Hanya sekali saat provider mount.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Simpan perubahan profil ke server (debounce). localStorage tetap
  // ditulis jalur save biasa sebagai cache cadangan offline.
  useEffect(() => {
    if (!profileSyncReadyRef.current) return;
    const payload = profilesPayloadOf(state);
    const key = profilesPayloadKey(payload);
    // Gagal sinkron dicoba lagi pada perubahan profil berikutnya,
    // bukan retry berulang tanpa henti untuk payload yang sama.
    if (key === lastFailedProfilesKeyRef.current) return;
    if (key === lastSyncedProfilesKeyRef.current) return;
    if (profileSyncTimerRef.current) clearTimeout(profileSyncTimerRef.current);
    profileSyncTimerRef.current = setTimeout(() => {
      profileSyncTimerRef.current = null;
      const latest = profilesPayloadOf(stateRef.current);
      const latestKey = profilesPayloadKey(latest);
      if (latestKey === lastSyncedProfilesKeyRef.current) return;
      rawDispatch({ type: 'SET_PROFILE_SYNC_STATUS', status: 'menyimpan' });
      void putServerProfiles(latest)
        .then((saved) => {
          lastFailedProfilesKeyRef.current = null;
          lastSyncedProfilesKeyRef.current = profilesPayloadKey(saved);
          rawDispatch({ type: 'SET_PROFILE_SYNC_STATUS', status: 'tersimpan' });
        })
        .catch(() => {
          lastFailedProfilesKeyRef.current = latestKey;
          rawDispatch({ type: 'SET_PROFILE_SYNC_STATUS', status: 'gagal' });
        });
    }, 800);
    return () => {
      if (profileSyncTimerRef.current) {
        clearTimeout(profileSyncTimerRef.current);
        profileSyncTimerRef.current = null;
      }
    };
  }, [state.channelProfiles, state.activeChannelProfileId, state.userProfilePresets, state.profileSyncStatus]);

  useEffect(() => {
    if (skipInitialSaveRef.current) {
      skipInitialSaveRef.current = false;
      return;
    }
    if (
      !shouldFlushPendingSave({
        hasUserMutations: hasUserMutationsRef.current,
        externalTabConflict: externalTabConflictRef.current,
      })
    ) {
      return;
    }

    if (debounceTimerRef.current) {
      clearTimeout(debounceTimerRef.current);
    }

    debounceTimerRef.current = setTimeout(() => {
      debounceTimerRef.current = null;
      if (
        !shouldFlushPendingSave({
          hasUserMutations: hasUserMutationsRef.current,
          externalTabConflict: externalTabConflictRef.current,
        })
      ) {
        return;
      }
      const result = save(snapshotRef.current);
      if (result.warning && result.warning !== warningRef.current) {
        rawDispatch({ type: 'SET_STORAGE_WARNING', warning: result.warning });
      }
    }, 500);

    return () => {
      if (debounceTimerRef.current) {
        clearTimeout(debounceTimerRef.current);
        debounceTimerRef.current = null;
      }
    };
  }, [
    state.profile,
    state.profileConfigured,
    state.channelProfiles,
    state.activeChannelProfileId,
    state.userProfilePresets,
    state.styleProfiles,
    state.styleReferences,
    state.modelConfigs,
    state.ttsConfig,
    state.productionModelConfigs,
    state.nicheThresholds,
    state.knowledge,
    state.deletedKnowledgeBlockIds,
    state.history,
    state.analyticsEntries,
    state.activeRun,
    state.lastIdeas,
    state.lastAudit,
    state.auditHistory,
    state.lastAnalysis,
    state.lastExportedAt,
    state.changesSinceExport,
  ]);

  useEffect(() => {
    const flushPending = () => {
      if (debounceTimerRef.current) {
        clearTimeout(debounceTimerRef.current);
        debounceTimerRef.current = null;
      }
      // Jangan menimpa data korup yang belum disunting atau data yang baru diubah tab lain (F-21, F-22)
      if (
        !shouldFlushPendingSave({
          hasUserMutations: hasUserMutationsRef.current,
          externalTabConflict: externalTabConflictRef.current,
        })
      ) {
        return;
      }
      save(snapshotRef.current);
      // Flush profil ke server juga (keepalive agar sempat terkirim
      // saat tab ditutup); kegagalan tidak bisa dilaporkan lagi di sini,
      // cache localStorage di atas tetap jadi cadangan.
      if (profileSyncReadyRef.current) {
        const payload = profilesPayloadOf(stateRef.current);
        if (profilesPayloadKey(payload) !== lastSyncedProfilesKeyRef.current) {
          void putServerProfiles(payload, { keepalive: true }).catch(() => undefined);
        }
      }
    };

    const handleVisibilityChange = () => {
      if (document.visibilityState === 'hidden') {
        flushPending();
      }
    };

    const handleStorage = (e: StorageEvent) => {
      if (e.key === ACTORS_STORAGE_KEY) {
        notifyActorsChanged();
        return;
      }
      if (e.key === STORAGE_KEY) {
        externalTabConflictRef.current = true;
        if (debounceTimerRef.current) {
          clearTimeout(debounceTimerRef.current);
          debounceTimerRef.current = null;
        }
        rawDispatch({
          type: 'SET_STORAGE_WARNING',
          warning:
            'Data diubah di tab lain. Tab ini tidak akan menimpa secara otomatis; muat data terbaru agar perubahan tab lain tetap sinkron.',
          conflict: true,
        });
      }
    };

    window.addEventListener('beforeunload', flushPending);
    document.addEventListener('visibilitychange', handleVisibilityChange);
    window.addEventListener('storage', handleStorage);

    return () => {
      window.removeEventListener('beforeunload', flushPending);
      document.removeEventListener('visibilitychange', handleVisibilityChange);
      window.removeEventListener('storage', handleStorage);
    };
  }, []);

  return React.createElement(
    StoreContext.Provider,
    { value: { state, dispatch, reloadFromStorage, overwriteStorageFromCurrentTab, clearAllLocalData } },
    children
  );
};

export function useStore(): StoreContextValue {
  const ctx = useContext(StoreContext);
  if (!ctx) {
    throw new Error('useStore harus dipakai di dalam StoreProvider.');
  }
  return ctx;
}

export function useOptionalStore(): StoreContextValue | null {
  return useContext(StoreContext);
}

export function extractPersistedSnapshot(state: AppState): PersistedAppData {
  return {
    profile: state.profile,
    profileConfigured: state.profileConfigured,
    channelProfiles: state.channelProfiles,
    activeChannelProfileId: state.activeChannelProfileId,
    userProfilePresets: state.userProfilePresets,
    styleProfiles: state.styleProfiles,
    styleReferences: state.styleReferences,
    modelConfigs: state.modelConfigs,
    modelMigrationVersion: state.modelMigrationVersion,
    ttsConfig: state.ttsConfig,
    productionModelConfigs: state.productionModelConfigs,
    nicheThresholds: state.nicheThresholds,
    knowledge: state.knowledge,
    deletedKnowledgeBlockIds: state.deletedKnowledgeBlockIds ?? [],
    history: state.history,
    analyticsEntries: state.analyticsEntries ?? [],
    activeRun: state.activeRun,
    lastIdeas: state.lastIdeas,
    lastAudit: state.lastAudit,
    auditHistory: state.auditHistory,
    lastAnalysis: state.lastAnalysis,
    lastExportedAt: state.lastExportedAt,
    changesSinceExport: state.changesSinceExport,
  };
}
