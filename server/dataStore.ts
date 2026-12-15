import fs from 'node:fs';
import path from 'node:path';
import { KV_KEYS, isKvKey, type KvKey } from '../shared/storageKeys';
import { dataDir } from './dataDir';
import { profilesFilePath } from './profileStore';

export { dataDir };

/**
 * Penyimpanan persisten server (selain profil channel dan kunci provider,
 * yang punya modul sendiri):
 *
 *   <DATA_DIR>/kv/<kunci>.json        dokumen aplikasi (cermin localStorage)
 *   <DATA_DIR>/assets/<id>.bin|.json  media (blob + metadata)
 *   <DATA_DIR>/backups/<id>/...       snapshot (TANPA kunci API)
 *
 * Semua file mode 600, folder 700, tulis atomik (tmp + rename).
 */

export class KvStoreError extends Error {
  constructor(
    message: string,
    readonly status = 400
  ) {
    super(message);
  }
}
export class AssetStoreError extends Error {}

export { KV_KEYS };
export type { KvKey };

export const MAX_KV_VALUE_BYTES = 20 * 1024 * 1024;
export const MAX_ASSET_BYTES = 250 * 1024 * 1024;
const ASSET_ID_RE = /^[A-Za-z0-9_-]{1,200}$/;
const BACKUP_ID_RE = /^(backup|prapulih)-\d{8}-\d{6}-\d{3}$/;
const DEFAULT_BACKUP_KEEP = 7;

function ensureDir(dir: string): void {
  fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
  try {
    fs.chmodSync(dir, 0o700);
  } catch {
    /* best effort */
  }
}

function atomicWrite(file: string, data: string | Buffer): void {
  ensureDir(path.dirname(file));
  const tmp = `${file}.tmp-${process.pid}-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
  try {
    fs.writeFileSync(tmp, data, { mode: 0o600 });
    fs.renameSync(tmp, file);
  } catch (err) {
    fs.rmSync(tmp, { force: true });
    throw err;
  }
}

// ---------------------------------------------------------------- kv

export interface KvEntry {
  exists: boolean;
  value: string | null;
  updatedAt: string | null;
}

function assertKvKey(key: string): asserts key is KvKey {
  if (!isKvKey(key)) {
    throw new KvStoreError(`Kunci penyimpanan tidak dikenal: ${key.slice(0, 80)}`);
  }
}

function kvFile(key: KvKey): string {
  return path.join(dataDir(), 'kv', `${key}.json`);
}

export function readKv(key: string): KvEntry {
  assertKvKey(key);
  const file = kvFile(key);
  if (!fs.existsSync(file)) return { exists: false, value: null, updatedAt: null };
  try {
    const parsed = JSON.parse(fs.readFileSync(file, 'utf8')) as {
      value?: unknown;
      updatedAt?: unknown;
    };
    if (typeof parsed.value !== 'string') throw new Error('bentuk file tidak valid');
    return {
      exists: true,
      value: parsed.value,
      updatedAt: typeof parsed.updatedAt === 'string' ? parsed.updatedAt : null,
    };
  } catch (err) {
    throw new KvStoreError(
      `File penyimpanan ${key} rusak (${err instanceof Error ? err.message : 'tidak terbaca'}). Pulihkan dari backup.`,
      500
    );
  }
}

export function writeKv(key: string, value: string): KvEntry {
  assertKvKey(key);
  if (typeof value !== 'string') throw new KvStoreError('Nilai harus berupa teks.');
  if (Buffer.byteLength(value, 'utf8') > MAX_KV_VALUE_BYTES) {
    throw new KvStoreError(
      `Nilai ${key} melebihi batas ${MAX_KV_VALUE_BYTES / (1024 * 1024)} MB.`
    );
  }
  const updatedAt = new Date().toISOString();
  atomicWrite(kvFile(key), JSON.stringify({ key, value, updatedAt }));
  return { exists: true, value, updatedAt };
}

export function deleteKv(key: string): void {
  assertKvKey(key);
  fs.rmSync(kvFile(key), { force: true });
}

export function listKv(): Record<string, KvEntry> {
  const out: Record<string, KvEntry> = {};
  for (const key of KV_KEYS) {
    const entry = readKv(key);
    if (entry.exists) out[key] = entry;
  }
  return out;
}

// ------------------------------------------------------------ aset

export type AssetKind = 'video' | 'image' | 'audio';

export interface AssetMetaInput {
  projectId: string;
  clipId?: string;
  kind: AssetKind;
  name: string;
  mimeType: string;
  createdAt: string;
}

export interface AssetMeta extends AssetMetaInput {
  id: string;
  sizeBytes: number;
}

const IMAGE_MIMES = new Set(['image/png', 'image/jpeg', 'image/jpg', 'image/webp', 'image/gif']);

function assertAssetId(id: string): void {
  if (!ASSET_ID_RE.test(id)) throw new AssetStoreError('ID aset tidak valid.');
}

function assertMeta(meta: AssetMetaInput): void {
  const bad = (m: string) => {
    throw new AssetStoreError(m);
  };
  if (!meta.projectId || meta.projectId.length > 200) bad('projectId aset tidak valid.');
  if (meta.clipId !== undefined && (!meta.clipId || meta.clipId.length > 200)) {
    bad('clipId aset tidak valid.');
  }
  if (!['video', 'image', 'audio'].includes(meta.kind)) bad('Jenis aset tidak valid.');
  if (!meta.name || meta.name.length > 200) bad('Nama aset tidak valid.');
  if (!meta.createdAt || meta.createdAt.length > 64) bad('createdAt aset tidak valid.');
  const mime = (meta.mimeType ?? '').toLowerCase().trim();
  const ok =
    meta.kind === 'video'
      ? mime.startsWith('video/')
      : meta.kind === 'audio'
        ? mime.startsWith('audio/')
        : IMAGE_MIMES.has(mime);
  if (!ok) bad(`mimeType ${mime.slice(0, 60) || '(kosong)'} tidak cocok dengan jenis ${meta.kind}.`);
}

const assetsDir = () => path.join(dataDir(), 'assets');

export function saveAsset(id: string, meta: AssetMetaInput, data: Buffer): AssetMeta {
  assertAssetId(id);
  assertMeta(meta);
  if (data.length === 0) throw new AssetStoreError('Isi aset kosong.');
  if (data.length > MAX_ASSET_BYTES) {
    throw new AssetStoreError(`Aset melebihi batas ${MAX_ASSET_BYTES / (1024 * 1024)} MB.`);
  }
  const full: AssetMeta = {
    id,
    projectId: meta.projectId,
    ...(meta.clipId ? { clipId: meta.clipId } : {}),
    kind: meta.kind,
    name: meta.name,
    mimeType: meta.mimeType,
    sizeBytes: data.length,
    createdAt: meta.createdAt,
  };
  // Data dulu, metadata terakhir: aset tanpa metadata dianggap tidak ada.
  atomicWrite(path.join(assetsDir(), `${id}.bin`), data);
  atomicWrite(path.join(assetsDir(), `${id}.json`), JSON.stringify(full));
  return full;
}

function readAssetMeta(id: string): AssetMeta | null {
  const file = path.join(assetsDir(), `${id}.json`);
  if (!fs.existsSync(file)) return null;
  try {
    return JSON.parse(fs.readFileSync(file, 'utf8')) as AssetMeta;
  } catch {
    return null;
  }
}

/** Metadata saja (tanpa membaca blob besar); null bila aset tidak lengkap. */
export function getAssetMeta(id: string): AssetMeta | null {
  assertAssetId(id);
  const bin = path.join(assetsDir(), `${id}.bin`);
  return fs.existsSync(bin) ? readAssetMeta(id) : null;
}

export function readAsset(id: string): { meta: AssetMeta; data: Buffer } | null {
  assertAssetId(id);
  const meta = readAssetMeta(id);
  const bin = path.join(assetsDir(), `${id}.bin`);
  if (!meta || !fs.existsSync(bin)) return null;
  return { meta, data: fs.readFileSync(bin) };
}

export function listAssets(projectId?: string): AssetMeta[] {
  const dir = assetsDir();
  if (!fs.existsSync(dir)) return [];
  const rows: AssetMeta[] = [];
  for (const name of fs.readdirSync(dir)) {
    if (!name.endsWith('.json')) continue;
    const id = name.slice(0, -5);
    if (!ASSET_ID_RE.test(id)) continue;
    const meta = readAssetMeta(id);
    if (meta && (!projectId || meta.projectId === projectId)) rows.push(meta);
  }
  return rows.sort((a, b) => b.createdAt.localeCompare(a.createdAt));
}

export function deleteAsset(id: string): void {
  assertAssetId(id);
  fs.rmSync(path.join(assetsDir(), `${id}.json`), { force: true });
  fs.rmSync(path.join(assetsDir(), `${id}.bin`), { force: true });
}

// ---------------------------------------------------------- backup

export interface BackupInfo {
  id: string;
  createdAt: string;
  kvCount: number;
  assetCount: number;
}

const backupsDir = () => path.join(dataDir(), 'backups');

function stamp(date: Date): string {
  const p = (n: number, w = 2) => String(n).padStart(w, '0');
  return (
    `${date.getUTCFullYear()}${p(date.getUTCMonth() + 1)}${p(date.getUTCDate())}` +
    `-${p(date.getUTCHours())}${p(date.getUTCMinutes())}${p(date.getUTCSeconds())}` +
    `-${p(date.getUTCMilliseconds(), 3)}`
  );
}

function idToDate(id: string): string {
  const m = /-(\d{4})(\d{2})(\d{2})-(\d{2})(\d{2})(\d{2})-(\d{3})$/.exec(id);
  return m ? `${m[1]}-${m[2]}-${m[3]}T${m[4]}:${m[5]}:${m[6]}.${m[7]}Z` : '';
}

/** Hard link bila bisa (aset besar tidak digandakan), kalau tidak salin. */
function copyTree(src: string, dst: string): void {
  if (!fs.existsSync(src)) return;
  ensureDir(dst);
  for (const e of fs.readdirSync(src, { withFileTypes: true })) {
    const s = path.join(src, e.name);
    const d = path.join(dst, e.name);
    if (e.isDirectory()) copyTree(s, d);
    else if (!e.name.includes('.tmp-')) {
      try {
        fs.linkSync(s, d);
      } catch {
        fs.copyFileSync(s, d);
        fs.chmodSync(d, 0o600);
      }
    }
  }
}

function newBackupDir(prefix: 'backup' | 'prapulih'): { id: string; dir: string } {
  ensureDir(backupsDir());
  let when = Date.now();
  for (;;) {
    const id = `${prefix}-${stamp(new Date(when))}`;
    const dir = path.join(backupsDir(), id);
    try {
      fs.mkdirSync(dir, { mode: 0o700 });
      return { id, dir };
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code !== 'EEXIST') throw err;
      when += 1;
    }
  }
}

function snapshot(prefix: 'backup' | 'prapulih'): BackupInfo {
  const { id, dir } = newBackupDir(prefix);
  copyTree(path.join(dataDir(), 'kv'), path.join(dir, 'kv'));
  copyTree(assetsDir(), path.join(dir, 'assets'));
  const profiles = profilesFilePath();
  if (fs.existsSync(profiles)) {
    fs.copyFileSync(profiles, path.join(dir, 'profiles.json'));
    fs.chmodSync(path.join(dir, 'profiles.json'), 0o600);
  }
  // provider-keys.json SENGAJA tidak disalin: kunci API tidak pernah masuk backup.
  return summarize(id);
}

function summarize(id: string): BackupInfo {
  const dir = path.join(backupsDir(), id);
  const count = (sub: string, ext: string) => {
    const p = path.join(dir, sub);
    return fs.existsSync(p) ? fs.readdirSync(p).filter((n) => n.endsWith(ext)).length : 0;
  };
  return {
    id,
    createdAt: idToDate(id),
    kvCount: count('kv', '.json'),
    assetCount: count('assets', '.json'),
  };
}

export function listBackups(): BackupInfo[] {
  if (!fs.existsSync(backupsDir())) return [];
  return fs
    .readdirSync(backupsDir())
    .filter((n) => BACKUP_ID_RE.test(n))
    .sort((a, b) => idToDate(b).localeCompare(idToDate(a)))
    .map(summarize);
}

export function backupKeepCount(): number {
  const n = Number.parseInt(process.env.BACKUP_KEEP ?? '', 10);
  return Number.isFinite(n) && n >= 1 ? Math.min(n, 100) : DEFAULT_BACKUP_KEEP;
}

export function pruneBackups(keep = backupKeepCount()): void {
  for (const old of listBackups().slice(keep)) {
    fs.rmSync(path.join(backupsDir(), old.id), { recursive: true, force: true });
  }
}

export function createBackup(): BackupInfo {
  const info = snapshot('backup');
  pruneBackups();
  return info;
}

/** Backup otomatis harian: dibuat bila backup terbaru lebih tua dari 24 jam. */
export function ensureDailyBackup(now = Date.now()): BackupInfo | null {
  const latest = listBackups().find((b) => b.id.startsWith('backup-'));
  if (latest && now - Date.parse(latest.createdAt) < 24 * 60 * 60 * 1000) return null;
  const hasData = fs.existsSync(path.join(dataDir(), 'kv')) || fs.existsSync(assetsDir());
  return hasData ? createBackup() : null;
}

export function restoreBackup(id: string): { restored: BackupInfo; preRestoreId: string } {
  if (!BACKUP_ID_RE.test(id)) throw new KvStoreError('ID backup tidak valid.');
  const src = path.join(backupsDir(), id);
  if (!fs.existsSync(src)) throw new KvStoreError('Backup tidak ditemukan.', 404);
  // Simpan keadaan sekarang dulu supaya pemulihan bisa dibatalkan.
  const pre = snapshot('prapulih');
  fs.rmSync(path.join(dataDir(), 'kv'), { recursive: true, force: true });
  fs.rmSync(assetsDir(), { recursive: true, force: true });
  copyTree(path.join(src, 'kv'), path.join(dataDir(), 'kv'));
  copyTree(path.join(src, 'assets'), assetsDir());
  const profiles = profilesFilePath();
  const snapProfiles = path.join(src, 'profiles.json');
  if (fs.existsSync(snapProfiles)) {
    atomicWrite(profiles, fs.readFileSync(snapProfiles));
  } else {
    fs.rmSync(profiles, { force: true });
  }
  pruneBackups();
  return { restored: summarize(id), preRestoreId: pre.id };
}

export interface StorageStatus {
  kvCount: number;
  assetCount: number;
  assetBytes: number;
  backupCount: number;
  lastBackupAt: string | null;
}

export function storageStatus(): StorageStatus {
  const assets = listAssets();
  const backups = listBackups().filter((b) => b.id.startsWith('backup-'));
  return {
    kvCount: Object.keys(listKv()).length,
    assetCount: assets.length,
    assetBytes: assets.reduce((sum, a) => sum + a.sizeBytes, 0),
    backupCount: backups.length,
    lastBackupAt: backups[0]?.createdAt ?? null,
  };
}
