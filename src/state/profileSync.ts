import type {
  ChannelWorkspace,
  ServerProfilesPayload,
  UserProfilePreset,
} from '../../shared/schemas';

/**
 * Sinkron profil channel ke server. Profil tidak lagi hilang tiap
 * alamat tunnel (origin) berganti: server sumber utama, localStorage
 * hanya cache cadangan offline. Data lain (aktor, paket, riwayat, dll)
 * belum ikut — masih per-origin di browser.
 */
export type ProfileSyncStatus =
  | 'memuat'
  | 'menyimpan'
  | 'tersimpan'
  | 'gagal'
  | 'cache';

export interface ServerProfilesData extends ServerProfilesPayload {
  exists: boolean;
  updatedAt: string | null;
}

export function profilesPayloadOf(state: {
  channelProfiles: ChannelWorkspace[];
  activeChannelProfileId: string;
  userProfilePresets: UserProfilePreset[];
}): ServerProfilesPayload {
  return {
    channelProfiles: structuredClone(state.channelProfiles),
    activeChannelProfileId: state.activeChannelProfileId,
    userProfilePresets: structuredClone(state.userProfilePresets),
  };
}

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

export function profilesPayloadKey(payload: ServerProfilesPayload): string {
  return canonical(payload);
}

export type ProfileSyncDecision =
  | { action: 'use-server'; payload: ServerProfilesPayload }
  | { action: 'upload-local'; payload: ServerProfilesPayload }
  | { action: 'none' };

/**
 * Keputusan sinkron awal:
 * - Server sudah pernah menyimpan (exists, termasuk daftar kosong
 *   karena profil terakhir dihapus): server menang atas cache lokal.
 * - Server belum pernah menyimpan dan browser punya profil user:
 *   unggah sekali (migrasi dari localStorage origin lama).
 * - Keduanya kosong: tidak ada yang diunggah, agar origin lain yang
 *   masih punya profil tetap bisa migrasi belakangan.
 */
export function decideProfileSync(
  server: ServerProfilesData,
  local: ServerProfilesPayload
): ProfileSyncDecision {
  if (server.exists) {
    return {
      action: 'use-server',
      payload: {
        channelProfiles: structuredClone(server.channelProfiles),
        activeChannelProfileId: server.activeChannelProfileId,
        userProfilePresets: structuredClone(server.userProfilePresets),
      },
    };
  }
  if (local.channelProfiles.length > 0 || local.userProfilePresets.length > 0) {
    return { action: 'upload-local', payload: structuredClone(local) };
  }
  return { action: 'none' };
}

export function profileSyncStatusLabel(status: ProfileSyncStatus): string {
  switch (status) {
    case 'memuat':
      return 'Profil: memuat dari server…';
    case 'menyimpan':
      return 'Profil: menyimpan ke server…';
    case 'tersimpan':
      return 'Profil: tersimpan di server';
    case 'gagal':
      return 'Profil: gagal sinkron ke server (cache browser tetap ada)';
    case 'cache':
      return 'Profil: memakai cache browser (server belum terjangkau)';
  }
}
