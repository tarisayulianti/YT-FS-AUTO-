import type { CatalogProviderId } from '../../shared/constants';
import type {
  AgentRunRequest,
  AgentRunResponse,
  AgentTestRequest,
  ApiErrorBody,
  ApiErrorCode,
  NousDevicePollResponse,
  NousDeviceStartResponse,
  NousModelsResponse,
  NousOAuthStatusResponse,
  ProfilesRequest,
  ProfilesResponse,
  ProviderConnectResponse,
  ProviderDisconnectResponse,
  ProviderModelsResponse,
  ProviderTestRequest,
  ProviderTestResponse,
  ProvidersStatusResponse,
  StyleAnalyzeJobStartResponse,
  StyleAnalyzeJobStatusResponse,
  StyleAnalyzeRequest,
  StyleAnalyzeResponse,
  TtsGenerateRequest,
  ElevenLabsAudioRequest,
  ElevenLabsAudioResponse,
  ElevenLabsTestResponse,
  KeyframeGenerateRequest,
  KeyframeGenerateResponse,
  TtsGenerateResponse,
} from '../../shared/api';
import { ProfilesResponseSchema } from '../../shared/api';
import { apiAuthHeaders, clearApiToken, promptForApiToken, setApiToken } from './authToken';
import {
  recordClientCatalogFreeModels,
  refreshProviderStatusAfterAllowlistError,
  setCachedProviderStatus,
} from '../state/modelPolicyGuard';

export class ClientApiError extends Error {
  readonly status: number;
  readonly code: ApiErrorCode;

  constructor(status: number, code: ApiErrorCode, message: string) {
    super(message);
    this.status = status;
    this.code = code;
  }
}

async function requestJson<T>(
  path: string,
  options: {
    method: 'GET' | 'POST' | 'PUT' | 'DELETE';
    body?: unknown;
    signal?: AbortSignal;
    keepalive?: boolean;
    extraHeaders?: Record<string, string>;
  },
  tokenRetried = false
): Promise<T> {
  const headers: Record<string, string> = {
    'X-Requested-With': 'XMLHttpRequest',
    ...apiAuthHeaders(),
    ...(options.extraHeaders ?? {}),
  };
  if (options.body !== undefined) {
    headers['Content-Type'] = 'application/json';
  }

  let response: Response;
  try {
    response = await fetch(path, {
      method: options.method,
      headers,
      body: options.body !== undefined ? JSON.stringify(options.body) : undefined,
      signal: options.signal,
      keepalive: options.keepalive,
      credentials: 'same-origin',
    });
  } catch (err) {
    if (
      options.signal?.aborted ||
      (err instanceof DOMException && err.name === 'AbortError') ||
      (err instanceof Error && err.name === 'AbortError')
    ) {
      throw new DOMException('Permintaan dibatalkan oleh pengguna.', 'AbortError');
    }
    throw new ClientApiError(
      0,
      'provider_error',
      `Tidak dapat terhubung ke server aplikasi: ${err instanceof Error ? err.message : 'jaringan terputus'}`
    );
  }

  const rawText = await response.text().catch(() => '');
  let parsedBody: unknown = null;
  try {
    parsedBody = rawText ? JSON.parse(rawText) : null;
  } catch {
    parsedBody = null;
  }

  if (!response.ok) {
    // Server dilindungi token: minta sekali, simpan, ulangi. Token salah dibuang.
    if (response.status === 401) {
      if (!tokenRetried) {
        const token = promptForApiToken();
        if (token) {
          setApiToken(token);
          return requestJson<T>(path, options, true);
        }
      } else {
        clearApiToken();
      }
    }
    const errPayload = parsedBody as Partial<ApiErrorBody> | null;
    const code: ApiErrorCode =
      errPayload?.error?.code ??
      (response.status === 401
        ? 'unauthorized'
        : response.status === 413
        ? 'payload_too_large'
        : response.status === 429
        ? 'rate_limited'
        : response.status === 504
        ? 'timeout'
        : 'provider_error');

    // Body non-JSON (mis. halaman 404 tunnel yang sudah mati) harus
    // dijelaskan spesifik, bukan generik: user perlu tahu link/server
    // yang bermasalah, bukan agent/modelnya.
    const message =
      errPayload?.error?.message ??
      (response.status === 404
        ? `Endpoint ${path} tidak ditemukan (HTTP 404) dan server tidak membalas JSON — link tunnel kemungkinan sudah mati/ganti atau server sedang restart. Muat ulang dari link terbaru lalu coba lagi.`
        : `Permintaan ke ${path} gagal dengan status HTTP ${response.status} tanpa balasan JSON dari server${rawText.trim() ? `: ${rawText.trim().slice(0, 160)}` : '.'}`);

    if (
      path !== '/api/providers/status' &&
      message.toLowerCase().includes('tidak termasuk dalam allowlist')
    ) {
      await refreshProviderStatusAfterAllowlistError();
    }

    throw new ClientApiError(response.status, code, message);
  }

  if (parsedBody === null || typeof parsedBody !== 'object') {
    throw new ClientApiError(
      response.status,
      'provider_error',
      'Respons server kosong atau bukan format JSON yang valid.'
    );
  }

  const okMessage = (parsedBody as { message?: unknown }).message;
  if (
    path !== '/api/providers/status' &&
    typeof okMessage === 'string' &&
    okMessage.toLowerCase().includes('tidak termasuk dalam allowlist')
  ) {
    await refreshProviderStatusAfterAllowlistError();
  }

  return parsedBody as T;
}

function parseProfilesResponse(raw: unknown): ProfilesResponse {
  const checked = ProfilesResponseSchema.safeParse(raw);
  if (!checked.success) {
    throw new ClientApiError(
      200,
      'provider_error',
      'Balasan profil dari server tidak lolos validasi; cache lokal tetap dipakai.'
    );
  }
  return checked.data;
}

/** Profil channel dari server (sumber utama; localStorage hanya cache). */
export async function getServerProfiles(): Promise<ProfilesResponse> {
  return parseProfilesResponse(
    await requestJson<unknown>('/api/profiles', { method: 'GET' })
  );
}

export async function putServerProfiles(
  payload: ProfilesRequest,
  options: { keepalive?: boolean } = {}
): Promise<ProfilesResponse> {
  return parseProfilesResponse(
    await requestJson<unknown>('/api/profiles', {
      method: 'PUT',
      body: payload,
      keepalive: options.keepalive,
    })
  );
}

export interface StorageKvEntry {
  value: string;
  updatedAt: string | null;
}

/** Dokumen aplikasi yang tersimpan di server (cermin localStorage). */
export async function getStorageKv(signal?: AbortSignal): Promise<Record<string, StorageKvEntry>> {
  const res = await requestJson<{ entries?: Record<string, Partial<StorageKvEntry>> }>(
    '/api/storage/kv',
    { method: 'GET', signal }
  );
  const out: Record<string, StorageKvEntry> = {};
  for (const [key, entry] of Object.entries(res?.entries ?? {})) {
    if (entry && typeof entry.value === 'string') {
      out[key] = { value: entry.value, updatedAt: entry.updatedAt ?? null };
    }
  }
  return out;
}

export async function putStorageKv(key: string, value: string): Promise<void> {
  await requestJson<unknown>(`/api/storage/kv/${encodeURIComponent(key)}`, {
    method: 'PUT',
    body: { value },
  });
}

export async function deleteStorageKv(key: string): Promise<void> {
  await requestJson<unknown>(`/api/storage/kv/${encodeURIComponent(key)}`, {
    method: 'DELETE',
  });
}

export async function getProviderStatus(): Promise<ProvidersStatusResponse> {
  const res = await requestJson<ProvidersStatusResponse>('/api/providers/status', {
    method: 'GET',
  });
  setCachedProviderStatus(res);
  return res;
}

export function runAgent(
  payload: AgentRunRequest,
  signal?: AbortSignal
): Promise<AgentRunResponse> {
  return requestJson<AgentRunResponse>('/api/agent/run', {
    method: 'POST',
    body: payload,
    signal,
  });
}

export function testAgent(
  payload: AgentTestRequest,
  signal?: AbortSignal
): Promise<AgentRunResponse> {
  return requestJson<AgentRunResponse>('/api/agent/test', {
    method: 'POST',
    body: payload,
    signal,
  });
}

export function testProvider(payload: ProviderTestRequest): Promise<ProviderTestResponse> {
  return requestJson<ProviderTestResponse>('/api/providers/test', {
    method: 'POST',
    body: payload,
  });
}

export interface StyleAnalyzeProgress {
  jobId: string;
  elapsedSec: number;
  message: string;
}

const STYLE_POLL_INTERVAL_MS = 2000;
const STYLE_POLL_MAX_MS = 15 * 60 * 1000;
const STYLE_POLL_MAX_CONSECUTIVE_FAILURES = 5;

function sleepWithSignal(ms: number, signal?: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    if (signal?.aborted) {
      reject(new DOMException('Permintaan dibatalkan oleh pengguna.', 'AbortError'));
      return;
    }
    const timer = setTimeout(() => {
      signal?.removeEventListener('abort', onAbort);
      resolve();
    }, ms);
    const onAbort = () => {
      clearTimeout(timer);
      reject(new DOMException('Permintaan dibatalkan oleh pengguna.', 'AbortError'));
    };
    signal?.addEventListener('abort', onAbort, { once: true });
  });
}

/**
 * Analisis gaya async: POST memulai job server (balas langsung),
 * lalu polling GET status sampai selesai/gagal. Request HTTP pendek,
 * aman lewat tunnel. Batal eksplisit juga membatalkan job di server.
 */
export async function analyzeStyle(
  payload: StyleAnalyzeRequest,
  signal?: AbortSignal,
  onProgress?: (progress: StyleAnalyzeProgress) => void
): Promise<StyleAnalyzeResponse> {
  const started = await requestJson<StyleAnalyzeJobStartResponse>(
    '/api/style/analyze',
    { method: 'POST', body: payload, signal }
  );
  const jobId = started.jobId;
  const startMs = Date.now();
  let consecutiveFailures = 0;
  try {
    for (;;) {
      const elapsedSec = Math.round((Date.now() - startMs) / 1000);
      onProgress?.({
        jobId,
        elapsedSec,
        message: `Menunggu analisis gaya di server… ${elapsedSec} detik (job berjalan, aman lewat tunnel).`,
      });
      if (Date.now() - startMs > STYLE_POLL_MAX_MS) {
        throw new ClientApiError(
          504,
          'timeout',
          'Analisis gaya melewati batas tunggu 15 menit. Jalankan ulang analisis gaya.'
        );
      }
      await sleepWithSignal(STYLE_POLL_INTERVAL_MS, signal);
      let job: StyleAnalyzeJobStatusResponse;
      try {
        job = await requestJson<StyleAnalyzeJobStatusResponse>(
          `/api/style/analyze/jobs/${encodeURIComponent(jobId)}`,
          { method: 'GET', signal }
        );
        consecutiveFailures = 0;
      } catch (err) {
        if (signal?.aborted) throw err;
        consecutiveFailures += 1;
        if (consecutiveFailures > STYLE_POLL_MAX_CONSECUTIVE_FAILURES) throw err;
        continue;
      }
      if (job.status === 'completed' && job.result) {
        return job.result;
      }
      if (job.status === 'failed') {
        throw new ClientApiError(
          job.error?.status ?? 502,
          job.error?.code ?? 'provider_error',
          job.error?.message ?? 'Analisis gaya gagal di server.'
        );
      }
    }
  } catch (err) {
    if (signal?.aborted) {
      // Batal eksplisit: batalkan job server juga (best-effort).
      void fetch(`/api/style/analyze/jobs/${encodeURIComponent(jobId)}`, {
        method: 'DELETE',
        headers: { 'X-Requested-With': 'XMLHttpRequest', ...apiAuthHeaders() },
        credentials: 'same-origin',
      }).catch(() => undefined);
    }
    throw err;
  }
}

export function getNousOAuthStatus(): Promise<NousOAuthStatusResponse> {
  return requestJson<NousOAuthStatusResponse>('/api/oauth/nous/status', {
    method: 'GET',
  });
}

export function startNousDeviceAuth(): Promise<NousDeviceStartResponse> {
  return requestJson<NousDeviceStartResponse>('/api/oauth/nous/device/start', {
    method: 'POST',
  });
}

export function pollNousDeviceAuth(flowId: string): Promise<NousDevicePollResponse> {
  return requestJson<NousDevicePollResponse>('/api/oauth/nous/device/poll', {
    method: 'POST',
    body: { flowId },
  });
}

export function disconnectNousOAuth(): Promise<NousOAuthStatusResponse> {
  return requestJson<NousOAuthStatusResponse>('/api/oauth/nous/disconnect', {
    method: 'POST',
  });
}

export function getNousModels(): Promise<NousModelsResponse> {
  return requestJson<NousModelsResponse>('/api/oauth/nous/models', {
    method: 'GET',
  });
}

export async function getProviderModels(
  providerId: CatalogProviderId
): Promise<ProviderModelsResponse> {
  const res = await requestJson<ProviderModelsResponse>(`/api/providers/${providerId}/models`, {
    method: 'GET',
  });
  if (Array.isArray(res?.models)) {
    recordClientCatalogFreeModels(providerId, res.models);
  }
  return res;
}

export function generateTts(
  payload: TtsGenerateRequest,
  signal?: AbortSignal
): Promise<TtsGenerateResponse> {
  return requestJson<TtsGenerateResponse>('/api/tts/generate', {
    method: 'POST',
    body: payload,
    signal,
  });
}


export function generateElevenLabsAudio(payload: ElevenLabsAudioRequest): Promise<ElevenLabsAudioResponse> {
  return requestJson<ElevenLabsAudioResponse>('/api/elevenlabs/audio', { method: 'POST', body: payload });
}

export function generateKeyframe(
  payload: KeyframeGenerateRequest,
  signal?: AbortSignal
): Promise<KeyframeGenerateResponse> {
  return requestJson<KeyframeGenerateResponse>('/api/keyframe/generate', {
    method: 'POST',
    body: payload,
    signal,
  });
}

export function testElevenLabs(): Promise<ElevenLabsTestResponse> {
  return requestJson<ElevenLabsTestResponse>('/api/elevenlabs/test', { method: 'POST' });
}

/** Hubungkan provider dengan kunci user; kunci hanya dikirim ke server, tidak disimpan di browser. */
export function connectProvider(
  providerId: string,
  apiKey: string
): Promise<ProviderConnectResponse> {
  return requestJson<ProviderConnectResponse>(
    `/api/providers/${providerId}/connect`,
    { method: 'POST', body: { apiKey } }
  );
}

/** Sambungkan ulang koneksi server yang diputus dari app. */
export function reconnectProvider(
  providerId: string
): Promise<ProviderConnectResponse> {
  return requestJson<ProviderConnectResponse>(
    `/api/providers/${providerId}/reconnect`,
    { method: 'POST' }
  );
}

export function disconnectProvider(
  providerId: string
): Promise<ProviderDisconnectResponse> {
  return requestJson<ProviderDisconnectResponse>(
    `/api/providers/${providerId}/disconnect`,
    { method: 'POST' }
  );
}
