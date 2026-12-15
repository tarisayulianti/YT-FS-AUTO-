import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {
  ServerProfilesPayloadSchema,
  type ServerProfilesPayload,
} from '../shared/schemas';

/**
 * Profil channel tersimpan di server agar tidak hilang tiap alamat
 * tunnel (origin) berganti — localStorage browser hanya cache cadangan.
 * File mode 600, tulis atomik (tmp + rename), path bisa dioverride
 * operator/tes lewat PROFILES_FILE.
 *
 * `exists: false` berarti server belum pernah menyimpan profil; client
 * boleh mengunggah profil lokalnya sekali (migrasi). Setelah PUT pertama
 * (termasuk daftar kosong karena profil terakhir dihapus), server yang
 * menang atas cache lokal origin mana pun.
 */
export function profilesFilePath(): string {
  const override = (process.env.PROFILES_FILE ?? '').trim();
  if (override) return override;
  return path.join(os.homedir(), '.faceless-studio', 'profiles.json');
}

export interface StoredServerProfiles extends ServerProfilesPayload {
  exists: boolean;
  updatedAt: string | null;
}

export class ProfileStoreError extends Error {}

const EMPTY_PAYLOAD: ServerProfilesPayload = {
  channelProfiles: [],
  activeChannelProfileId: '',
  userProfilePresets: [],
};

export function readServerProfiles(): StoredServerProfiles {
  const file = profilesFilePath();
  let raw: string;
  try {
    raw = fs.readFileSync(file, 'utf8');
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code === 'ENOENT') {
      return { ...structuredClone(EMPTY_PAYLOAD), exists: false, updatedAt: null };
    }
    throw new ProfileStoreError(
      'File profil server tidak bisa dibaca. Profil lokal di browser tetap dipakai sebagai cache.'
    );
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    throw new ProfileStoreError(
      'File profil server rusak (JSON tidak valid) dan tidak ditimpa otomatis. Profil lokal di browser tetap dipakai sebagai cache.'
    );
  }
  const record =
    parsed && typeof parsed === 'object' && !Array.isArray(parsed)
      ? (parsed as Record<string, unknown>)
      : null;
  const checked = ServerProfilesPayloadSchema.safeParse(record);
  if (!record || !checked.success) {
    throw new ProfileStoreError(
      'File profil server tidak lolos validasi skema dan tidak ditimpa otomatis. Profil lokal di browser tetap dipakai sebagai cache.'
    );
  }
  return {
    ...checked.data,
    exists: true,
    updatedAt: typeof record.updatedAt === 'string' ? record.updatedAt : null,
  };
}

export function writeServerProfiles(
  payload: ServerProfilesPayload
): StoredServerProfiles {
  const checked = ServerProfilesPayloadSchema.safeParse(payload);
  if (!checked.success) {
    throw new ProfileStoreError(
      `Profil channel tidak valid: ${checked.error.issues
        .map((i) => `${i.path.join('.') || 'root'}: ${i.message}`)
        .join('; ')}`
    );
  }
  const file = profilesFilePath();
  const updatedAt = new Date().toISOString();
  fs.mkdirSync(path.dirname(file), { recursive: true, mode: 0o700 });
  const tmp = `${file}.tmp-${process.pid}-${Date.now()}`;
  fs.writeFileSync(tmp, JSON.stringify({ ...checked.data, updatedAt }, null, 2), {
    mode: 0o600,
  });
  fs.renameSync(tmp, file);
  try {
    fs.chmodSync(file, 0o600);
  } catch {
    /* mode sudah 600 dari writeFileSync */
  }
  return { ...checked.data, exists: true, updatedAt };
}
