import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

/**
 * Kunci API yang dipasang user lewat layar Koneksi Pengaturan Model.
 * Disimpan HANYA di file server-side (mode 600), tidak pernah dikembalikan
 * ke browser, tidak di localStorage, tidak ditulis ke log.
 * Path bisa dioverride operator/tes lewat PROVIDER_KEYS_FILE.
 *
 * File yang sama menyimpan penanda "diputus dari app" (disabled): user bisa
 * memutuskan koneksi yang berasal dari environment/proxy vault server tanpa
 * menghapus kunci server aslinya. Selama penanda ada, kunci env/proxy tidak
 * dipakai. Sambungkan ulang / hubungkan kunci baru menghapus penanda.
 */
export const CONNECTABLE_PROVIDER_IDS = [
  'openrouter',
  'gemini',
  'elevenlabs',
  'nous',
] as const;
export type ConnectableProviderId = (typeof CONNECTABLE_PROVIDER_IDS)[number];

export function isConnectableProviderId(v: string): v is ConnectableProviderId {
  return (CONNECTABLE_PROVIDER_IDS as readonly string[]).includes(v);
}

export function providerKeysFilePath(): string {
  const override = (process.env.PROVIDER_KEYS_FILE ?? '').trim();
  if (override) return override;
  return path.join(os.homedir(), '.faceless-studio', 'provider-keys.json');
}

interface KeyStore {
  keys: Partial<Record<ConnectableProviderId, string>>;
  disabled: ConnectableProviderId[];
}

interface StoreCache {
  file: string;
  signature: string;
  store: KeyStore;
}
let storeCache: StoreCache | null = null;

const cloneStore = (store: KeyStore): KeyStore => ({
  keys: { ...store.keys },
  disabled: [...store.disabled],
});

/**
 * Cache parse file kunci. getEnv() memanggil ini berkali-kali per request;
 * stat murah (path + inode + ukuran + mtime) menggantikan baca+parse tiap kali.
 * Penulisan app memakai tmp+rename (inode baru) dan edit dari luar ikut
 * mengubah signature, jadi cache tidak pernah basi.
 */
function readStore(): KeyStore {
  const file = providerKeysFilePath();
  let signature = 'missing';
  try {
    const st = fs.statSync(file);
    signature = `${st.ino}:${st.size}:${st.mtimeMs}`;
  } catch {
    storeCache = null;
    return { keys: {}, disabled: [] };
  }
  if (storeCache && storeCache.file === file && storeCache.signature === signature) {
    return cloneStore(storeCache.store);
  }
  const fresh = parseStoreFile(file);
  storeCache = { file, signature, store: cloneStore(fresh) };
  return fresh;
}

function parseStoreFile(file: string): KeyStore {
  const out: KeyStore = { keys: {}, disabled: [] };
  try {
    const raw = fs.readFileSync(file, 'utf8');
    const parsed = JSON.parse(raw) as unknown;
    if (!parsed || typeof parsed !== 'object') return out;
    const record = parsed as Record<string, unknown>;
    // Format lama: datar { providerId: kunci }. Format baru: { keys, disabled }.
    const keysSource =
      record.keys && typeof record.keys === 'object'
        ? (record.keys as Record<string, unknown>)
        : record;
    for (const id of CONNECTABLE_PROVIDER_IDS) {
      const v = keysSource[id];
      if (typeof v === 'string' && v.trim()) out.keys[id] = v.trim();
    }
    if (Array.isArray(record.disabled)) {
      for (const v of record.disabled) {
        if (typeof v === 'string' && isConnectableProviderId(v)) {
          out.disabled.push(v);
        }
      }
    }
    return out;
  } catch {
    return out;
  }
}

function writeStore(store: KeyStore): void {
  const file = providerKeysFilePath();
  fs.mkdirSync(path.dirname(file), { recursive: true, mode: 0o700 });
  const tmp = `${file}.tmp-${process.pid}`;
  fs.writeFileSync(tmp, JSON.stringify(store), { mode: 0o600 });
  fs.renameSync(tmp, file);
  storeCache = null;
  try {
    fs.chmodSync(file, 0o600);
  } catch {
    /* mode sudah 600 dari writeFileSync */
  }
}

export function getStoredProviderKey(id: ConnectableProviderId): string {
  return readStore().keys[id] ?? '';
}

export function hasStoredProviderKey(id: ConnectableProviderId): boolean {
  return getStoredProviderKey(id).length > 0;
}

export function setStoredProviderKey(id: ConnectableProviderId, key: string): void {
  const store = readStore();
  store.keys[id] = key.trim();
  writeStore(store);
}

export function deleteStoredProviderKey(id: ConnectableProviderId): boolean {
  const store = readStore();
  if (!store.keys[id]) return false;
  delete store.keys[id];
  writeStore(store);
  return true;
}

/** Penanda provider diputus dari app; menimpa koneksi env/proxy server. */
export function isProviderDisabled(id: ConnectableProviderId): boolean {
  return readStore().disabled.includes(id);
}

export function setProviderDisabled(id: ConnectableProviderId, disabled: boolean): void {
  const store = readStore();
  const has = store.disabled.includes(id);
  if (disabled === has) return;
  store.disabled = disabled
    ? [...store.disabled, id]
    : store.disabled.filter((v) => v !== id);
  writeStore(store);
}
