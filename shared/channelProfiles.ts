import {
  makeProfileLabel,
  nicheLabelOfProfile,
  type ProfileLabel,
} from './profileLabel';
import type {
  ChannelProfile,
  ChannelWorkspace,
  UserProfilePreset,
} from './schemas';

/**
 * Operasi multi-profil channel (Prioritas 2).
 * Data lama (satu `profile`) dimigrasi menjadi profil pertama dengan ID
 * tetap, sehingga data lama tanpa label jujur tampil sebagai milik
 * profil pertama/tanpa label — bukan dikarang ke niche lain.
 */
export const FIRST_CHANNEL_PROFILE_ID = 'profile-1';

export interface ChannelProfilesState {
  channelProfiles: ChannelWorkspace[];
  activeChannelProfileId: string;
}

export function defaultWorkspaceName(profile: ChannelProfile): string {
  return nicheLabelOfProfile(profile);
}

export function workspaceLabel(workspace: ChannelWorkspace): ProfileLabel {
  return makeProfileLabel({
    profileId: workspace.id,
    profileName: workspace.name,
    profile: workspace.profile,
  });
}

export function activeWorkspace(
  state: ChannelProfilesState
): ChannelWorkspace {
  return (
    state.channelProfiles.find((w) => w.id === state.activeChannelProfileId) ??
    state.channelProfiles[0]
  );
}

export function activeProfileLabel(
  state: ChannelProfilesState & { profile: ChannelProfile }
): ProfileLabel {
  const workspace = activeWorkspace(state);
  if (!workspace) {
    return makeProfileLabel({ profileId: 'belum-ada-profil', profileName: 'Belum ada profil', profile: { niche: 'Belum diatur' } });
  }
  // Niche label mengikuti profil aktif terkini (bisa baru disunting).
  return makeProfileLabel({
    profileId: workspace.id,
    profileName: workspace.name,
    profile: state.profile,
  });
}

function dedupeWorkspaces(
  workspaces: readonly ChannelWorkspace[]
): ChannelWorkspace[] {
  const seen = new Set<string>();
  const out: ChannelWorkspace[] = [];
  for (const workspace of workspaces) {
    if (seen.has(workspace.id)) continue;
    seen.add(workspace.id);
    out.push(structuredClone(workspace));
  }
  return out;
}

/**
 * Normalisasi daftar profil dari data tersimpan/impor:
 * - Tanpa daftar (data lama): `profile` menjadi profil pertama.
 * - Dengan daftar: profil aktif diselaraskan ke `profile` (cerminan
 *   aktif yang mungkin lebih baru), ID aktif tak dikenal -> profil pertama.
 */
export function normalizeChannelProfiles(params: {
  profile: ChannelProfile;
  profileConfigured?: boolean;
  channelProfiles?: readonly ChannelWorkspace[] | null;
  activeChannelProfileId?: string | null;
}): ChannelProfilesState {
  const existing = params.channelProfiles
    ? dedupeWorkspaces(params.channelProfiles)
    : [];
  if (existing.length === 0 && (params.channelProfiles || isEmptyChannelProfile(params.profile))) {
    return { channelProfiles: [], activeChannelProfileId: '' };
  }
  if (existing.length === 0) {
    return {
      channelProfiles: [
        {
          id: FIRST_CHANNEL_PROFILE_ID,
          name: defaultWorkspaceName(params.profile),
          profile: structuredClone(params.profile),
          configured: params.profileConfigured ?? false,
        },
      ],
      activeChannelProfileId: FIRST_CHANNEL_PROFILE_ID,
    };
  }
  const activeId = existing.some((w) => w.id === params.activeChannelProfileId)
    ? (params.activeChannelProfileId as string)
    : existing[0].id;
  const channelProfiles = existing.map((workspace) =>
    workspace.id === activeId
      ? {
          ...workspace,
          profile: structuredClone(params.profile),
          configured: params.profileConfigured ?? workspace.configured,
        }
      : workspace
  );
  return { channelProfiles, activeChannelProfileId: activeId };
}

/** Simpan profil aktif terkini ke workspace-nya sebelum berpindah. */
export function syncActiveWorkspace(
  state: ChannelProfilesState,
  profile: ChannelProfile,
  profileConfigured: boolean
): ChannelWorkspace[] {
  return state.channelProfiles.map((workspace) =>
    workspace.id === state.activeChannelProfileId
      ? { ...workspace, profile: structuredClone(profile), configured: profileConfigured }
      : workspace
  );
}

export function addChannelProfile(
  state: ChannelProfilesState,
  workspace: ChannelWorkspace
): ChannelProfilesState {
  if (state.channelProfiles.some((w) => w.id === workspace.id)) return state;
  return {
    channelProfiles: [...state.channelProfiles, structuredClone(workspace)],
    activeChannelProfileId: workspace.id,
  };
}

export function duplicateChannelProfile(
  state: ChannelProfilesState,
  sourceId: string,
  newId: string
): ChannelProfilesState {
  const source = state.channelProfiles.find((w) => w.id === sourceId);
  if (!source || state.channelProfiles.some((w) => w.id === newId)) return state;
  return addChannelProfile(state, {
    id: newId,
    name: `${source.name} (salinan)`.slice(0, 200),
    profile: structuredClone(source.profile),
    configured: source.configured,
  });
}

/**
 * Hapus profil. Profil terakhir boleh dihapus -> keadaan kosong.
 * Menghapus profil aktif berpindah ke profil pertama yang tersisa.
 */
export function deleteChannelProfile(
  state: ChannelProfilesState,
  id: string
): ChannelProfilesState {
  const remaining = state.channelProfiles.filter((w) => w.id !== id);
  if (remaining.length === state.channelProfiles.length) return state;
  return {
    channelProfiles: remaining,
    activeChannelProfileId:
      state.activeChannelProfileId === id
        ? (remaining[0]?.id ?? '')
        : state.activeChannelProfileId,
  };
}

export function switchChannelProfile(
  state: ChannelProfilesState,
  id: string
): ChannelProfilesState {
  if (!state.channelProfiles.some((w) => w.id === id)) return state;
  return { ...state, activeChannelProfileId: id };
}

/** Preset user: simpan/timpa berdasarkan ID; nama wajib terisi. */
export function upsertUserPreset(
  presets: readonly UserProfilePreset[],
  preset: UserProfilePreset
): UserProfilePreset[] {
  const name = preset.name.trim();
  if (!name) return [...presets];
  const next = { ...structuredClone(preset), name };
  return presets.some((p) => p.id === next.id)
    ? presets.map((p) => (p.id === next.id ? next : p))
    : [next, ...presets];
}

export function deleteUserPreset(
  presets: readonly UserProfilePreset[],
  id: string
): UserProfilePreset[] {
  return presets.filter((p) => p.id !== id);
}

/** Draft profil kosong: belum ada niche/topik karangan. */
export const EMPTY_CHANNEL_PROFILE: ChannelProfile = {
  contentMode: 'faceless',
  niche: '',
  sensitiveNiche: false,
  audience: { ageRange: '', interests: [], level: '' },
  language: '',
  tone: '',
  platform: 'youtube_shorts',
  postingFrequency: '',
  targetDuration: '',
  voiceType: '',
  visualStyle: { mode: 'template', template: '' },
};

export function isEmptyChannelProfile(profile: ChannelProfile): boolean {
  return !profile.niche.trim() && !profile.customNiche?.trim();
}

/**
 * Profil bawaan lama yang dulu ditanam sebagai profil aktif saat install
 * baru (preset "Edukasi santai"). Hanya salinan persis yang belum pernah
 * disimpan user yang boleh dibersihkan migrasi.
 */
export const SEED_SCIENCE_PROFILE: ChannelProfile = {
  contentMode: 'faceless',
  niche: 'Sains dan fakta unik',
  sensitiveNiche: false,
  audience: { ageRange: '18-24', interests: ['Pendidikan', 'Teknologi'], level: 'Pemula' },
  language: 'Indonesia',
  tone: 'Santai-informatif',
  platform: 'youtube_shorts',
  postingFrequency: '2-3x/minggu',
  targetDuration: '30-60 detik',
  voiceType: 'Narasi AI (TTS)',
  visualStyle: { mode: 'template', template: 'Footage stok + teks' },
};

function canonical(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(canonical).join(',')}]`;
  if (value && typeof value === 'object') {
    return `{${Object.entries(value as Record<string, unknown>)
      .filter(([, v]) => v !== undefined)
      .sort(([a], [b]) => a.localeCompare(b))
      .map(([k, v]) => `${JSON.stringify(k)}:${canonical(v)}`)
      .join(',')}}`;
  }
  return JSON.stringify(value) ?? 'null';
}

export function isUntouchedSeedScienceProfile(
  profile: ChannelProfile,
  configured: boolean
): boolean {
  return !configured && canonical(profile) === canonical(SEED_SCIENCE_PROFILE);
}

export interface StripSeedResult extends ChannelProfilesState {
  profile: ChannelProfile;
  profileConfigured: boolean;
  removed: boolean;
}

/**
 * Migrasi satu kali: hapus profil bawaan Sains yang belum pernah
 * disimpan/diedit user. Profil tersimpan atau yang isinya sudah diubah
 * user tidak disentuh.
 */
export function stripUntouchedSeedProfiles(params: {
  profile: ChannelProfile;
  profileConfigured: boolean;
  channelProfiles?: readonly ChannelWorkspace[] | null;
  activeChannelProfileId?: string | null;
}): StripSeedResult {
  const existing = params.channelProfiles ? dedupeWorkspaces(params.channelProfiles) : [];
  const kept = existing.filter(
    (w) => !(isUntouchedSeedScienceProfile(w.profile, w.configured) && w.name === 'Sains dan fakta unik')
  );
  const removedWorkspace = kept.length !== existing.length;
  const topLevelSeed = isUntouchedSeedScienceProfile(params.profile, params.profileConfigured);
  if (kept.length === 0) {
    // Data lama satu profil (tanpa daftar workspace) yang bukan seed:
    // tetap jadi profil pertama, jangan dihapus.
    if (existing.length === 0 && !topLevelSeed && !isEmptyChannelProfile(params.profile)) {
      const workspace: ChannelWorkspace = {
        id: FIRST_CHANNEL_PROFILE_ID,
        name: defaultWorkspaceName(params.profile),
        profile: structuredClone(params.profile),
        configured: params.profileConfigured,
      };
      return {
        channelProfiles: [workspace],
        activeChannelProfileId: workspace.id,
        profile: structuredClone(params.profile),
        profileConfigured: params.profileConfigured,
        removed: false,
      };
    }
    return {
      channelProfiles: [],
      activeChannelProfileId: '',
      profile: structuredClone(EMPTY_CHANNEL_PROFILE),
      profileConfigured: false,
      removed: removedWorkspace || topLevelSeed,
    };
  }
  const active =
    kept.find((w) => w.id === params.activeChannelProfileId) ?? kept[0];
  return {
    channelProfiles: kept,
    activeChannelProfileId: active.id,
    profile: structuredClone(active.profile),
    profileConfigured: active.configured,
    removed: removedWorkspace,
  };
}
