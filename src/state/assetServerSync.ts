import { apiAuthHeaders } from '../api/authToken';
import type { MediaAssetKind, StoredMediaAsset } from './assetManager';

/**
 * Cermin aset media (IndexedDB) ke penyimpanan server, supaya foto aktor,
 * keyframe, dan media rakitan tidak hilang saat alamat tunnel/browser
 * berganti. IndexedDB tetap cache lokal; server sumber utama.
 */

export interface ServerAssetMeta {
  id: string;
  projectId: string;
  clipId?: string;
  kind: MediaAssetKind;
  name: string;
  mimeType: string;
  sizeBytes: number;
  createdAt: string;
}

const BASE = '/api/storage/assets';

function headers(extra: Record<string, string> = {}): Record<string, string> {
  return { 'X-Requested-With': 'XMLHttpRequest', ...apiAuthHeaders(), ...extra };
}

async function expectOk(res: Response, what: string): Promise<Response> {
  if (!res.ok) throw new Error(`${what} gagal (HTTP ${res.status}).`);
  return res;
}

export async function listServerAssets(projectId?: string): Promise<ServerAssetMeta[]> {
  const url = projectId ? `${BASE}?projectId=${encodeURIComponent(projectId)}` : BASE;
  const res = await expectOk(
    await fetch(url, { method: 'GET', headers: headers(), credentials: 'same-origin' }),
    'Memuat daftar aset dari server'
  );
  const body = (await res.json()) as { assets?: ServerAssetMeta[] };
  return Array.isArray(body.assets) ? body.assets : [];
}

/** Metadata satu aset di server; null bila tidak ada. */
export async function fetchServerAssetMeta(id: string): Promise<ServerAssetMeta | null> {
  const res = await fetch(`${BASE}/${encodeURIComponent(id)}/meta`, {
    method: 'GET',
    headers: headers(),
    credentials: 'same-origin',
  });
  if (res.status === 404) return null;
  await expectOk(res, `Memuat metadata aset ${id}`);
  const body = (await res.json()) as { meta?: ServerAssetMeta };
  return body.meta ?? null;
}

export async function uploadAssetToServer(asset: StoredMediaAsset): Promise<void> {
  const q = new URLSearchParams({
    projectId: asset.projectId,
    kind: asset.kind,
    name: asset.name,
    mimeType: asset.mimeType,
    createdAt: asset.createdAt,
  });
  if (asset.clipId) q.set('clipId', asset.clipId);
  await expectOk(
    await fetch(`${BASE}/${encodeURIComponent(asset.id)}?${q.toString()}`, {
      method: 'PUT',
      headers: headers({ 'Content-Type': 'application/octet-stream' }),
      body: asset.blob,
      credentials: 'same-origin',
    }),
    `Mengunggah aset ${asset.id}`
  );
}

export async function downloadServerAsset(meta: ServerAssetMeta): Promise<StoredMediaAsset> {
  const res = await expectOk(
    await fetch(`${BASE}/${encodeURIComponent(meta.id)}`, {
      method: 'GET',
      headers: headers(),
      credentials: 'same-origin',
    }),
    `Mengunduh aset ${meta.id}`
  );
  const blob = new Blob([await res.arrayBuffer()], { type: meta.mimeType });
  return {
    id: meta.id,
    projectId: meta.projectId,
    ...(meta.clipId ? { clipId: meta.clipId } : {}),
    kind: meta.kind,
    name: meta.name,
    mimeType: meta.mimeType,
    sizeBytes: blob.size,
    blob,
    createdAt: meta.createdAt,
  };
}

export async function deleteServerAsset(id: string): Promise<void> {
  await expectOk(
    await fetch(`${BASE}/${encodeURIComponent(id)}`, {
      method: 'DELETE',
      headers: headers(),
      credentials: 'same-origin',
    }),
    `Menghapus aset ${id} di server`
  );
}

export interface AssetSyncResult {
  uploaded: number;
  skipped: number;
  failed: string[];
}

/** Migrasi satu arah: aset IndexedDB lama yang belum ada di server diunggah. */
export async function syncLocalAssetsToServer(
  local: StoredMediaAsset[]
): Promise<AssetSyncResult> {
  const onServer = new Set((await listServerAssets()).map((a) => a.id));
  const result: AssetSyncResult = { uploaded: 0, skipped: 0, failed: [] };
  for (const item of local) {
    if (onServer.has(item.id)) {
      result.skipped += 1;
      continue;
    }
    try {
      await uploadAssetToServer(item);
      result.uploaded += 1;
    } catch {
      result.failed.push(item.id);
    }
  }
  return result;
}
