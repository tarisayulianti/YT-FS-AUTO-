import { MODEL_ID_REGEX } from '../../shared/constants';
import { getEnv, providerConnectionSource } from '../config';
import { isProviderDisabled } from '../providerKeys';
import {
  combineAbortSignals,
  parseRetryAfterMs,
  ProviderCallError,
  sanitizeErrorMessage,
} from './types';

const ELEVENLABS_TTS_BASE_URL = 'https://api.elevenlabs.io/v1/text-to-speech';
const VOICE_ID_REGEX = /^[A-Za-z0-9_-]{1,64}$/;
const MAX_TTS_AUDIO_BYTES = 15 * 1024 * 1024;

export interface ElevenLabsTtsParams {
  model?: string;
  text: string;
  voice: string;
  stability?: number;
  similarityBoost?: number;
  timeoutMs?: number;
  signal?: AbortSignal;
}

export interface ElevenLabsTtsResult {
  audioBase64: string;
  mimeType: 'audio/mpeg';
  format: 'mp3';
  model: string;
  voice: string;
  latencyMs: number;
}

/**
 * Model ElevenLabs berasal dari tab Pengaturan Model (config user), bukan allowlist
 * hardcode server. Server hanya memvalidasi format ID; model kosong ditolak jujur
 * (tidak diganti default diam-diam).
 */
export function validateElevenLabsModelId(rawModel?: string): string {
  const candidate = (rawModel ?? '').trim();
  if (!candidate) {
    throw new ProviderCallError(
      'invalid_request',
      400,
      'Model ElevenLabs belum diatur di Pengaturan Model. Isi model pada slot Dialog/SFX/Musik ElevenLabs atau TTS terlebih dahulu.',
      false
    );
  }
  if (candidate.length > 120 || !MODEL_ID_REGEX.test(candidate)) {
    throw new ProviderCallError(
      'invalid_request',
      400,
      `ID model ElevenLabs "${candidate}" tidak valid (hanya huruf, angka, titik, garis bawah, titik dua, garis miring, dan tanda hubung).`,
      false
    );
  }
  return candidate;
}

export function validateElevenLabsVoiceId(rawVoice?: string): string {
  const voiceId = (rawVoice ?? '').trim();
  if (!voiceId) {
    throw new ProviderCallError(
      'invalid_request',
      400,
      'Voice ID ElevenLabs tidak boleh kosong. Isi Voice ID di Pengaturan Model.',
      false
    );
  }
  if (!VOICE_ID_REGEX.test(voiceId)) {
    throw new ProviderCallError(
      'invalid_request',
      400,
      'Format Voice ID ElevenLabs tidak valid (hanya huruf, angka, garis bawah, atau tanda hubung).',
      false
    );
  }
  return voiceId;
}

function extractElevenLabsErrorMessage(rawText: string): string {
  if (!rawText.trim()) return '';
  try {
    const parsed = JSON.parse(rawText) as {
      detail?: string | { message?: string; status?: string };
      error?: string | { message?: string };
      message?: string;
    };
    if (typeof parsed.detail === 'string' && parsed.detail.trim()) {
      return sanitizeErrorMessage(parsed.detail, 240);
    }
    if (parsed.detail && typeof parsed.detail === 'object' && typeof parsed.detail.message === 'string') {
      return sanitizeErrorMessage(parsed.detail.message, 240);
    }
    if (typeof parsed.error === 'string' && parsed.error.trim()) {
      return sanitizeErrorMessage(parsed.error, 240);
    }
    if (parsed.error && typeof parsed.error === 'object' && typeof parsed.error.message === 'string') {
      return sanitizeErrorMessage(parsed.error.message, 240);
    }
    if (typeof parsed.message === 'string' && parsed.message.trim()) {
      return sanitizeErrorMessage(parsed.message, 240);
    }
  } catch {
    // Gunakan cuplikan teks mentah yang disanitasi
  }
  return sanitizeErrorMessage(rawText, 240);
}

function mapElevenLabsHttpError(
  status: number,
  detail: string,
  retryAfterMs?: number
): ProviderCallError {
  if (status === 400 || status === 422) {
    return new ProviderCallError(
      'invalid_request',
      400,
      `ElevenLabs error (${status}): ${detail || 'Permintaan tidak valid.'}`,
      false,
      {
        errorKind: 'invalid_request',
        upstreamStatus: status,
        sanitizedMessage: detail,
      }
    );
  }
  if (status === 401) {
    return new ProviderCallError(
      'provider_error',
      502,
      `Autentikasi ElevenLabs gagal (401): ${detail || 'Periksa ELEVENLABS_API_KEY di Secrets server.'}`,
      false,
      { errorKind: 'authentication_error', upstreamStatus: 401, sanitizedMessage: detail }
    );
  }
  if (status === 402) {
    return new ProviderCallError(
      'provider_error',
      502,
      `Kuota atau kredit ElevenLabs tidak mencukupi (402): ${detail || 'Periksa kuota akun ElevenLabs Anda.'}`,
      false,
      { errorKind: 'insufficient_balance', upstreamStatus: 402, sanitizedMessage: detail }
    );
  }
  if (status === 403) {
    return new ProviderCallError(
      'provider_error',
      502,
      `Izin akses ElevenLabs ditolak (403): ${detail || 'Periksa hak akses ELEVENLABS_API_KEY.'}`,
      false,
      { errorKind: 'permission_error', upstreamStatus: 403, sanitizedMessage: detail }
    );
  }
  if (status === 404) {
    return new ProviderCallError(
      'invalid_request',
      400,
      `ElevenLabs error (404): ${detail || 'Voice ID atau model tidak ditemukan.'}`,
      false,
      { errorKind: 'not_found', upstreamStatus: 404, sanitizedMessage: detail }
    );
  }
  if (status === 429) {
    return new ProviderCallError(
      'provider_error',
      429,
      `ElevenLabs error (429): ${detail || 'Kuota atau batas permintaan ElevenLabs tercapai.'}`,
      true,
      {
        errorKind: 'rate_limit',
        upstreamStatus: 429,
        ...(retryAfterMs !== undefined ? { retryAfterMs } : {}),
        sanitizedMessage: detail,
      }
    );
  }
  if (status >= 500) {
    return new ProviderCallError(
      'provider_error',
      502,
      `ElevenLabs mengalami gangguan server (HTTP ${status}): ${detail || 'Silakan coba lagi.'}`,
      true,
      { errorKind: 'upstream_internal_error', upstreamStatus: status, sanitizedMessage: detail }
    );
  }
  return new ProviderCallError(
    'provider_error',
    502,
    `ElevenLabs error (${status}): ${detail || 'Permintaan TTS gagal.'}`,
    false,
    { errorKind: 'provider_error', upstreamStatus: status, sanitizedMessage: detail }
  );
}

/**
 * Menghasilkan audio narasi TTS MP3 melalui API ElevenLabs `/v1/text-to-speech/{voice_id}`.
 */
export async function callElevenLabsTts(
  params: ElevenLabsTtsParams,
  fetchFn: typeof fetch = fetch
): Promise<ElevenLabsTtsResult> {
  const apiKey = getEnv().elevenlabsApiKey;
  if (!apiKey) {
    throw new ProviderCallError(
      'capability_missing',
      400,
      'ELEVENLABS_API_KEY belum terkonfigurasi di environment server.',
      false
    );
  }

  const voiceId = validateElevenLabsVoiceId(params.voice);
  const modelId = validateElevenLabsModelId(params.model);
  const text = params.text.trim();
  if (!text) {
    throw new ProviderCallError(
      'invalid_request',
      400,
      'Teks narasi untuk TTS tidak boleh kosong.',
      false
    );
  }

  if (params.signal?.aborted) {
    throw new ProviderCallError('timeout', 499, 'Permintaan TTS ke ElevenLabs dibatalkan.', false, {
      errorKind: 'local_timeout',
      errorName: 'AbortError',
    });
  }

  const timeoutMs = params.timeoutMs ?? 45_000;
  const { signal, cleanup, isCallerAborted } = combineAbortSignals(params.signal, timeoutMs);
  const start = Date.now();
  const endpoint = `${ELEVENLABS_TTS_BASE_URL}/${encodeURIComponent(voiceId)}`;

  try {
    const res = await fetchFn(endpoint, {
      method: 'POST',
      headers: {
        'xi-api-key': apiKey,
        'Content-Type': 'application/json',
        Accept: 'audio/mpeg',
      },
      body: JSON.stringify({
        text,
        model_id: modelId,
        voice_settings: {
          stability: params.stability ?? 0.5,
          similarity_boost: params.similarityBoost ?? 0.75,
        },
      }),
      signal,
    });

    if (!res.ok) {
      const rawErr = await res.text().catch(() => '');
      const detail = extractElevenLabsErrorMessage(rawErr);
      const retryAfterMs =
        res.status === 429 ? parseRetryAfterMs(res.headers.get('retry-after')) : undefined;
      throw mapElevenLabsHttpError(res.status, detail, retryAfterMs);
    }

    const rawArrayBuffer = await res.arrayBuffer();
    if (rawArrayBuffer.byteLength === 0) {
      throw new ProviderCallError(
        'provider_error',
        502,
        'Respons audio TTS dari ElevenLabs kosong (0 byte).',
        false
      );
    }
    if (rawArrayBuffer.byteLength > MAX_TTS_AUDIO_BYTES) {
      throw new ProviderCallError(
        'payload_too_large',
        413,
        'Ukuran file audio TTS dari ElevenLabs melebihi batas 15 MB.',
        false
      );
    }

    return {
      audioBase64: Buffer.from(rawArrayBuffer).toString('base64'),
      mimeType: 'audio/mpeg',
      format: 'mp3',
      model: modelId,
      voice: voiceId,
      latencyMs: Date.now() - start,
    };
  } catch (err) {
    if (err instanceof ProviderCallError) throw err;
    if (isCallerAborted()) {
      throw new ProviderCallError(
        'timeout',
        499,
        'Permintaan TTS ke ElevenLabs dibatalkan.',
        false,
        { errorKind: 'local_timeout', errorName: 'AbortError' }
      );
    }
    const errorName = err instanceof Error ? err.name : typeof err;
    const rawMessage = err instanceof Error ? err.message : String(err ?? '');
    if (errorName === 'AbortError' || errorName === 'TimeoutError') {
      throw new ProviderCallError(
        'timeout',
        504,
        'Permintaan TTS ke ElevenLabs melewati batas waktu lokal (timeout).',
        false,
        { errorKind: 'local_timeout', errorName }
      );
    }
    if (
      /\b(fetch failed|networkerror|network error|econnreset|econnrefused|enotfound|ehostunreach|enetunreach|eai_again|socket hang up)\b/i.test(
        rawMessage
      )
    ) {
      throw new ProviderCallError(
        'provider_error',
        502,
        'Gagal terhubung ke layanan TTS ElevenLabs karena gangguan jaringan.',
        false,
        {
          errorKind: 'network_error',
          errorName,
          sanitizedMessage: sanitizeErrorMessage(err),
        }
      );
    }
    throw new ProviderCallError(
      'provider_error',
      502,
      `Gagal menghubungi TTS ElevenLabs: ${sanitizeErrorMessage(err)}`,
      false,
      {
        errorKind: 'provider_error',
        errorName,
        sanitizedMessage: sanitizeErrorMessage(err),
      }
    );
  } finally {
    cleanup();
  }
}

export interface ElevenLabsAudioResult {
  audioBase64: string;
  mimeType: 'audio/mpeg';
  latencyMs: number;
  alignment?: unknown;
  normalizedAlignment?: unknown;
}

async function callElevenLabsAudioEndpoint(
  endpoint: string,
  body: Record<string, unknown>,
  signal?: AbortSignal,
  fetchFn: typeof fetch = fetch
): Promise<ElevenLabsAudioResult> {
  const apiKey = getEnv().elevenlabsApiKey;
  if (!apiKey) {
    throw new ProviderCallError('capability_missing', 400, 'ELEVENLABS_API_KEY belum terkonfigurasi di environment server.', false);
  }
  const start = Date.now();
  const res = await fetchFn(endpoint, {
    method: 'POST',
    headers: { 'xi-api-key': apiKey, 'Content-Type': 'application/json', Accept: 'audio/mpeg, application/json' },
    body: JSON.stringify(body),
    signal,
  });
  if (!res.ok) {
    const detail = extractElevenLabsErrorMessage(await res.text().catch(() => ''));
    throw mapElevenLabsHttpError(res.status, detail, res.status === 429 ? parseRetryAfterMs(res.headers.get('retry-after')) : undefined);
  }
  const contentType = res.headers.get('content-type') ?? '';
  if (contentType.includes('application/json')) {
    const json = await res.json() as { audio_base64?: string; alignment?: unknown; normalized_alignment?: unknown };
    if (!json.audio_base64) throw new ProviderCallError('provider_error', 502, 'Respons ElevenLabs tidak berisi audio.', false);
    return { audioBase64: json.audio_base64, mimeType: 'audio/mpeg', latencyMs: Date.now() - start, alignment: json.alignment, normalizedAlignment: json.normalized_alignment };
  }
  const buffer = await res.arrayBuffer();
  if (buffer.byteLength === 0 || buffer.byteLength > MAX_TTS_AUDIO_BYTES) {
    throw new ProviderCallError('provider_error', 502, 'Respons audio ElevenLabs kosong atau terlalu besar.', false);
  }
  return { audioBase64: Buffer.from(buffer).toString('base64'), mimeType: 'audio/mpeg', latencyMs: Date.now() - start };
}

/**
 * Teks dialog yang dikirim ke ElevenLabs. Endpoint text-to-dialogue yang
 * dipakai tidak punya field emosi terpisah (inputs hanya text + voice_id),
 * jadi emosi per baris disematkan sebagai audio tag arahan "[emosi]" di
 * depan kalimat — konvensi arahan ElevenLabs, bukan bagian dialog terucap;
 * kalimatnya sendiri tidak diubah. Kurung siku/baris baru di emosi dibuang
 * agar tag tidak bisa membobol formatnya.
 */
export function elevenLabsDialogueText(text: string, emotion?: string): string {
  const cleanEmotion = (emotion ?? '').replace(/[\[\]\r\n]+/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 200);
  return cleanEmotion ? `[${cleanEmotion}] ${text}` : text;
}

export function callElevenLabsDialogue(lines: Array<{ text: string; voiceId: string; emotion?: string }>, model?: string, signal?: AbortSignal, fetchFn?: typeof fetch) {
  return callElevenLabsAudioEndpoint(
    'https://api.elevenlabs.io/v1/text-to-dialogue/with-timestamps',
    {
      inputs: lines.map((line) => ({
        text: elevenLabsDialogueText(line.text, line.emotion),
        voice_id: validateElevenLabsVoiceId(line.voiceId),
      })),
      model_id: validateElevenLabsModelId(model),
    },
    signal,
    fetchFn
  );
}

export function callElevenLabsSoundEffect(prompt: string, durationSec?: number, signal?: AbortSignal, fetchFn?: typeof fetch, model?: string) {
  return callElevenLabsAudioEndpoint(
    'https://api.elevenlabs.io/v1/sound-generation',
    {
      text: prompt,
      ...(durationSec ? { duration_seconds: durationSec } : {}),
      ...(model?.trim() ? { model_id: validateElevenLabsModelId(model) } : {}),
    },
    signal,
    fetchFn
  );
}

export function callElevenLabsMusic(prompt: string, durationSec: number, signal?: AbortSignal, fetchFn?: typeof fetch, model?: string) {
  return callElevenLabsAudioEndpoint(
    'https://api.elevenlabs.io/v1/music',
    {
      prompt,
      music_length_ms: Math.round(durationSec * 1000),
      force_instrumental: true,
      ...(model?.trim() ? { model_id: validateElevenLabsModelId(model) } : {}),
    },
    signal,
    fetchFn
  );
}

export interface ElevenLabsAudioFallbackResult<T> {
  result: T;
  modelUsed: string;
  usedFallbackModel: boolean;
}

/**
 * Panggil audio ElevenLabs dengan model utama slot; bila gagal dengan error
 * retryable (429/5xx/jaringan — pola fallback agent di retry.ts) dan user
 * mengisi model cadangan slot yang berbeda, coba cadangan SEKALI. Error
 * auth/izin/invalid/kuota tidak dicoba ke cadangan. Model yang benar-benar
 * dipakai selalu dilaporkan pemanggil (tidak diganti diam-diam).
 */
export async function callElevenLabsAudioWithFallback<T>(
  primaryModel: string | undefined,
  fallbackModel: string | undefined,
  call: (model: string | undefined) => Promise<T>,
  beforeFallbackCall?: () => void
): Promise<ElevenLabsAudioFallbackResult<T>> {
  const primary = primaryModel?.trim() || undefined;
  const fallback = fallbackModel?.trim() || undefined;
  try {
    const result = await call(primary);
    return { result, modelUsed: primary ?? '', usedFallbackModel: false };
  } catch (err) {
    const canFallback =
      fallback !== undefined &&
      fallback !== primary &&
      err instanceof ProviderCallError &&
      err.retryable;
    if (!canFallback) throw err;
    beforeFallbackCall?.();
    const result = await call(fallback);
    return { result, modelUsed: fallback, usedFallbackModel: true };
  }
}

export interface ElevenLabsKeyStatus {
  keyConfigured: boolean;
  connectionSource: 'app' | 'server' | 'none' | 'disabled';
  available: boolean;
  statusNote: string;
}

/** Status kunci ElevenLabs untuk UI: boolean saja, nilai kunci tidak bocor. */
export function getElevenLabsStatus(): ElevenLabsKeyStatus {
  const keyConfigured = getEnv().elevenlabsApiKey.length > 0;
  return {
    keyConfigured,
    connectionSource: providerConnectionSource('elevenlabs'),
    available: keyConfigured,
    statusNote: isProviderDisabled('elevenlabs')
      ? 'Diputus dari app. Kunci server tidak dipakai; klik Sambungkan ulang di layar Koneksi untuk menghidupkannya lagi.'
      : keyConfigured
        ? 'ELEVENLABS_API_KEY terkonfigurasi di server (nilai kunci tidak ditampilkan). Slot dialog/SFX/musik diatur terpisah di Pengaturan Model.'
        : 'ELEVENLABS_API_KEY belum terkonfigurasi di environment server; audio ElevenLabs belum bisa dibuat.',
  };
}

/**
 * Tes koneksi ElevenLabs yang jujur: GET /v1/models dengan kunci server,
 * tanpa membuat audio (tidak memakai kredit generate). Sukses hanya
 * membuktikan kunci diterima ElevenLabs — bukan model/voice slot valid
 * dan bukan saldo cukup. Fetch bisa di-mock di tes.
 */
export async function testElevenLabsConnection(
  fetchFn: typeof fetch = fetch,
  signal?: AbortSignal
): Promise<{ latencyMs: number; message: string }> {
  const apiKey = getEnv().elevenlabsApiKey;
  if (!apiKey) {
    throw new ProviderCallError(
      'capability_missing',
      400,
      'ELEVENLABS_API_KEY belum terkonfigurasi di environment server.',
      false
    );
  }
  const start = Date.now();
  const { signal: combined, cleanup, isCallerAborted } = combineAbortSignals(signal, 20_000);
  try {
    const res = await fetchFn('https://api.elevenlabs.io/v1/models', {
      method: 'GET',
      headers: { 'xi-api-key': apiKey, Accept: 'application/json' },
      redirect: 'error',
      signal: combined,
    });
    if (!res.ok) {
      const detail = extractElevenLabsErrorMessage(await res.text().catch(() => ''));
      throw mapElevenLabsHttpError(
        res.status,
        detail,
        res.status === 429 ? parseRetryAfterMs(res.headers.get('retry-after')) : undefined
      );
    }
    // Buang body tanpa menampilkan isinya (bisa memuat detail akun/model).
    await res.text().catch(() => '');
    return {
      latencyMs: Date.now() - start,
      message:
        'Koneksi ElevenLabs berhasil: kunci server diterima (GET /v1/models, tanpa membuat audio). Ini belum membuktikan model/voice tiap slot valid atau saldo cukup.',
    };
  } catch (err) {
    if (err instanceof ProviderCallError) throw err;
    if (isCallerAborted()) {
      throw new ProviderCallError('timeout', 499, 'Tes koneksi ElevenLabs dibatalkan.', false, {
        errorKind: 'local_timeout',
        errorName: 'AbortError',
      });
    }
    if (err instanceof Error && (err.name === 'AbortError' || err.name === 'TimeoutError')) {
      throw new ProviderCallError(
        'timeout',
        504,
        'Tes koneksi ElevenLabs melewati batas waktu (timeout).',
        false,
        { errorKind: 'local_timeout', errorName: err.name }
      );
    }
    throw new ProviderCallError(
      'provider_error',
      502,
      `Gagal menghubungi ElevenLabs: ${sanitizeErrorMessage(err)}`,
      false
    );
  } finally {
    cleanup();
  }
}
