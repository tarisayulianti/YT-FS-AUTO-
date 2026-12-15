import { defaultModelForProvider } from '../shared/defaults';
import type { ProviderId } from '../shared/schemas';
import { hasServerProviderKey, providerConnectionSource } from './config';
import {
  deleteStoredProviderKey,
  getStoredProviderKey,
  hasStoredProviderKey,
  isProviderDisabled,
  setProviderDisabled,
  setStoredProviderKey,
  type ConnectableProviderId,
} from './providerKeys';
import { testElevenLabsConnection } from './providers/elevenlabs';
import { fetchNousModels } from './providers/nousAuth';
import { getProvider } from './providers/registry';
import { ProviderCallError } from './providers/types';
import { AppApiError } from './validation';

export interface ConnectionTestResult {
  latencyMs: number;
  message: string;
}

export type ConnectionTester = (
  id: ConnectableProviderId
) => Promise<ConnectionTestResult>;

/** Tes koneksi satu provider dengan kunci yang sedang aktif di server. */
export const defaultConnectionTester: ConnectionTester = async (id) => {
  if (id === 'elevenlabs') {
    const r = await testElevenLabsConnection();
    return { latencyMs: r.latencyMs, message: r.message };
  }
  if (id === 'nous') {
    // Katalog Nous butuh kredensial; sukses = kunci diterima, tanpa generate.
    const start = Date.now();
    const list = await fetchNousModels();
    return {
      latencyMs: Date.now() - start,
      message: `Koneksi Nous berhasil: kunci diterima, ${list.models.length} model termuat.`,
    };
  }
  const provider = getProvider(id as ProviderId);
  if (!provider) {
    throw new AppApiError('invalid_request', 400, 'Provider tidak ditemukan.');
  }
  const model = defaultModelForProvider(id as ProviderId);
  const r = await provider.testConnection(model);
  return { latencyMs: r.latencyMs, message: r.message };
};

/**
 * Hubungkan provider: simpan kunci di file server-side, langsung tes.
 * Menghapus penanda "diputus dari app" supaya kunci baru benar-benar dites.
 * Tes gagal = kunci baru dibuang (kunci lama dari app, bila ada, dipulihkan)
 * dan penanda lama dipulihkan, tidak dianggap terhubung. Kunci tidak pernah masuk response/log.
 */
export async function connectProvider(
  id: ConnectableProviderId,
  apiKey: string,
  tester: ConnectionTester = defaultConnectionTester
): Promise<ConnectionTestResult & { connectionSource: 'app' }> {
  const wasDisabled = isProviderDisabled(id);
  const previousKey = hasStoredProviderKey(id) ? getStoredProviderKey(id) : '';
  setProviderDisabled(id, false);
  setStoredProviderKey(id, apiKey);
  try {
    const result = await tester(id);
    return { ...result, connectionSource: 'app' };
  } catch (err) {
    // Pulihkan kunci lama dari app (bila ada); kalau tidak ada, hapus kunci baru yang gagal.
    if (previousKey) setStoredProviderKey(id, previousKey);
    else deleteStoredProviderKey(id);
    setProviderDisabled(id, wasDisabled);
    if (err instanceof AppApiError || err instanceof ProviderCallError) throw err;
    throw new AppApiError(
      'provider_error',
      502,
      'Tes koneksi gagal; kunci tidak disimpan.'
    );
  }
}

/**
 * Putuskan provider dari app, apa pun sumbernya:
 * - kunci dari app dihapus dari file server;
 * - koneksi dari environment/proxy vault server ditimpa penanda nonaktif
 *   server-side, jadi kunci server tidak dipakai lagi selama penanda ada.
 *   Kunci vault/env aslinya tidak dihapus/diubah dan bisa disambungkan
 *   ulang dari app kapan pun.
 */
export function disconnectProvider(id: ConnectableProviderId): {
  connectionSource: 'app' | 'server' | 'none' | 'disabled';
  message: string;
} {
  const hadAppKey = hasStoredProviderKey(id);
  if (hadAppKey) deleteStoredProviderKey(id);
  if (hasServerProviderKey(id)) {
    setProviderDisabled(id, true);
    return {
      connectionSource: 'disabled',
      message:
        'Koneksi diputus dari app. Kunci server (environment/vault) tidak dihapus, ' +
        'tapi tidak dipakai selama diputus. Klik Sambungkan ulang untuk menghidupkannya lagi.',
    };
  }
  setProviderDisabled(id, false);
  return {
    connectionSource: 'none',
    message: hadAppKey
      ? 'Koneksi diputuskan; kunci dari app dihapus dari server.'
      : 'Provider memang belum terhubung.',
  };
}

/**
 * Sambungkan ulang koneksi server yang diputus dari app: hapus penanda
 * nonaktif lalu langsung tes. Tes gagal = penanda dipasang lagi, status
 * tetap diputus, sebabnya tampil jujur.
 */
export async function reconnectProvider(
  id: ConnectableProviderId,
  tester: ConnectionTester = defaultConnectionTester
): Promise<ConnectionTestResult & { connectionSource: 'app' | 'server' }> {
  if (!isProviderDisabled(id)) {
    throw new AppApiError(
      'invalid_request',
      409,
      'Provider ini tidak sedang diputus dari app, jadi tidak perlu disambungkan ulang.'
    );
  }
  setProviderDisabled(id, false);
  try {
    const result = await tester(id);
    const source = providerConnectionSource(id);
    return {
      ...result,
      connectionSource: source === 'app' ? 'app' : 'server',
    };
  } catch (err) {
    setProviderDisabled(id, true);
    if (err instanceof AppApiError || err instanceof ProviderCallError) throw err;
    throw new AppApiError(
      'provider_error',
      502,
      'Tes sambung ulang gagal; koneksi tetap diputus dari app.'
    );
  }
}
