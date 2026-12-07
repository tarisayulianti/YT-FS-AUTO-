import {
  DEFAULT_ELEVENLABS_MODEL,
  ELEVENLABS_TTS_MODELS,
  type ElevenLabsTtsModelId,
} from '../../shared/constants';
import { getEnv } from '../config';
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
  model: ElevenLabsTtsModelId;
  voice: string;
  latencyMs: number;
}

export function validateElevenLabsModelId(rawModel?: string): ElevenLabsTtsModelId {
  const candidate = (rawModel ?? '').trim() || DEFAULT_ELEVENLABS_MODEL;
  if (!(ELEVENLABS_TTS_MODELS as readonly string[]).includes(candidate)) {
    throw new ProviderCallError(
      'invalid_request',
      400,
      `Model ElevenLabs "${candidate}" tidak didukung. Model yang diizinkan: ${ELEVENLABS_TTS_MODELS.join(', ')}.`,
      false
    );
  }
  return candidate as ElevenLabsTtsModelId;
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
