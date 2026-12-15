import type { ProviderModelItem, ProviderModelsResponse } from '../../shared/api';
import {
  getCatalogModelReasoning,
  getEnv,
  recordCatalogFreeModels,
  recordCatalogModelReasoning,
  recordCatalogModelSearchSupport,
} from '../config';
import { isProviderDisabled } from '../providerKeys';
import {
  combineAbortSignals,
  parseRetryAfterMs,
  ProviderCallError,
  sanitizeErrorMessage,
  sanitizeSources,
  type LLMProvider,
  type LLMRequest,
  type LLMResponse,
} from './types';

const MAX_TTS_AUDIO_BYTES = 15 * 1024 * 1024;

function getOpenRouterBaseUrl(): string {
  const env = getEnv();
  if (!env.openrouterBaseUrl) {
    throw new ProviderCallError(
      'capability_missing',
      400,
      'OPENROUTER_BASE_URL tidak valid. Provider OpenRouter dinonaktifkan fail-closed.',
      false
    );
  }
  return env.openrouterBaseUrl;
}

function getOpenRouterChatUrl(): string {
  return `${getOpenRouterBaseUrl()}/chat/completions`;
}

function getOpenRouterModelsUrl(): string {
  return `${getOpenRouterBaseUrl()}/models`;
}

function getOpenRouterSpeechUrl(): string {
  return `${getOpenRouterBaseUrl()}/audio/speech`;
}

interface OpenRouterResponseBody {
  choices?: Array<{
    finish_reason?: string;
    message?: {
      content?: string | Array<{ type?: string; text?: string }>;
      annotations?: Array<{
        type?: string;
        url_citation?: { url?: string; title?: string };
      }>;
    };
  }>;
  usage?: {
    total_tokens?: number;
  };
  error?: {
    message?: string;
    code?: number | string;
  };
}

function normalizeSchemaForOpenRouter(schema: Record<string, unknown>): Record<string, unknown> {
  const clone = structuredClone(schema);
  delete clone.$schema;
  return clone;
}

function extractTextFromChoice(
  content: string | Array<{ type?: string; text?: string }> | undefined
): string {
  if (typeof content === 'string') return content;
  if (Array.isArray(content)) {
    return content
      .map((part) => (typeof part?.text === 'string' ? part.text : ''))
      .join('\n')
      .trim();
  }
  return '';
}

const NETWORK_ERROR_CODES = new Set([
  'ECONNRESET',
  'ECONNREFUSED',
  'ENOTFOUND',
  'EHOSTUNREACH',
  'ENETUNREACH',
  'EAI_AGAIN',
  'EPIPE',
  'UND_ERR_SOCKET',
]);

const TIMEOUT_ERROR_CODES = new Set([
  'ETIMEDOUT',
  'UND_ERR_CONNECT_TIMEOUT',
  'UND_ERR_HEADERS_TIMEOUT',
  'UND_ERR_BODY_TIMEOUT',
]);

function extractCauseCode(err: unknown): string | undefined {
  if (!err || typeof err !== 'object') return undefined;
  const direct = (err as { code?: unknown }).code;
  if (typeof direct === 'string') return direct;
  const cause = (err as { cause?: unknown }).cause;
  if (cause && typeof cause === 'object') {
    const nested = (cause as { code?: unknown }).code;
    if (typeof nested === 'string') return nested;
  }
  return undefined;
}

export function isLikelyReasoningModel(model: string): boolean {
  return /nemotron-3|nemotron.*ultra|deepseek-r1|deepseek.*reason|qwq|thinking|reasoning|muse-ember|\bo[134](?:-|$)|gpt-5|gemini-2\.5|gemini-[34]/i.test(
    model
  );
}

/**
 * Tentukan reasoning effort yang dikirim ke OpenRouter.
 * Sumber utama: katalog live (reasoning.mandatory / default_enabled /
 * supported_efforts). Model yang mikirnya wajib / nyala bawaan direm ke
 * effort terendah yang didukung (utamakan 'low'), supaya token tidak habis
 * buat mikir sebelum jawaban keluar. Katalog bilang mikir mati bawaan =
 * jangan kirim apa-apa. Tanpa data katalog: fallback pola nama.
 */
export function resolveOpenRouterReasoningEffort(model: string): string | undefined {
  const catalog = getCatalogModelReasoning('openrouter', model);
  if (catalog) {
    if (!catalog.mandatory && !catalog.defaultEnabled) return undefined;
    const supported = (catalog.supportedEfforts ?? []).map((e) => e.toLowerCase());
    if (supported.length === 0) return 'low';
    const preference = catalog.mandatory
      ? ['low', 'minimal', 'medium', 'high']
      : ['none', 'low', 'minimal', 'medium', 'high'];
    return preference.find((e) => supported.includes(e)) ?? supported[0];
  }
  return isLikelyReasoningModel(model) ? 'low' : undefined;
}

function mapOpenRouterHttpError(
  status: number,
  snippet: string,
  errCode?: string | number,
  retryAfterMs?: number
): ProviderCallError {
  const detail = snippet || 'Permintaan ditolak.';
  if (status === 400 || status === 422) {
    return new ProviderCallError(
      'invalid_request',
      400,
      `OpenRouter error (${status}): ${detail}`,
      false,
      {
        errorKind: 'invalid_request',
        upstreamStatus: status,
        ...(errCode !== undefined ? { upstreamCode: errCode } : {}),
        sanitizedMessage: detail,
      }
    );
  }
  if (status === 401) {
    return new ProviderCallError(
      'provider_error',
      502,
      'Autentikasi OpenRouter gagal (401). Periksa OPENROUTER_API_KEY di panel Secrets server.',
      false,
      { errorKind: 'authentication_error', upstreamStatus: 401 }
    );
  }
  if (status === 402) {
    return new ProviderCallError(
      'provider_error',
      502,
      'Saldo atau kredit OpenRouter tidak mencukupi untuk model ini (402). Gunakan model gratis (:free) atau isi saldo akun OpenRouter.',
      false,
      { errorKind: 'insufficient_balance', upstreamStatus: 402 }
    );
  }
  if (status === 403) {
    return new ProviderCallError(
      'provider_error',
      502,
      'Izin akses OpenRouter ditolak (403). Periksa hak akses kunci OPENROUTER_API_KEY.',
      false,
      { errorKind: 'permission_error', upstreamStatus: 403 }
    );
  }
  if (status === 404) {
    return new ProviderCallError(
      'provider_error',
      502,
      `Model atau endpoint OpenRouter tidak ditemukan (404): ${detail}`,
      false,
      {
        errorKind: 'not_found',
        upstreamStatus: 404,
        ...(errCode !== undefined ? { upstreamCode: errCode } : {}),
        sanitizedMessage: detail,
      }
    );
  }
  if (status === 408 || status === 504 || status === 524) {
    return new ProviderCallError(
      'timeout',
      504,
      `Server OpenRouter melewati batas waktu pemrosesan (HTTP ${status}). Silakan ulangi atau gunakan model cadangan.`,
      true,
      {
        errorKind: 'upstream_timeout',
        upstreamStatus: status,
        ...(errCode !== undefined ? { upstreamCode: errCode } : {}),
        sanitizedMessage: detail,
      }
    );
  }
  if (status === 429) {
    return new ProviderCallError(
      'provider_error',
      429,
      'OpenRouter mengembalikan HTTP 429 (batas permintaan tercapai).',
      true,
      {
        errorKind: 'rate_limit',
        upstreamStatus: 429,
        ...(retryAfterMs !== undefined ? { retryAfterMs } : {}),
      }
    );
  }
  if (status === 502) {
    return new ProviderCallError(
      'provider_error',
      502,
      `Gateway OpenRouter mengembalikan galat sementara (HTTP 502).`,
      true,
      { errorKind: 'upstream_bad_gateway', upstreamStatus: 502, sanitizedMessage: detail }
    );
  }
  if (status === 503) {
    return new ProviderCallError(
      'provider_error',
      502,
      `Layanan OpenRouter sedang tidak tersedia sementara (HTTP 503).`,
      true,
      { errorKind: 'upstream_unavailable', upstreamStatus: 503, sanitizedMessage: detail }
    );
  }
  if (status >= 500) {
    return new ProviderCallError(
      'provider_error',
      502,
      `OpenRouter mengalami error server (HTTP ${status}).`,
      true,
      { errorKind: 'upstream_internal_error', upstreamStatus: status, sanitizedMessage: detail }
    );
  }
  return new ProviderCallError(
    'provider_error',
    502,
    `OpenRouter error (${status}): ${detail}`,
    false,
    {
      errorKind: 'provider_error',
      upstreamStatus: status,
      ...(errCode !== undefined ? { upstreamCode: errCode } : {}),
      sanitizedMessage: detail,
    }
  );
}

export async function callOpenRouterChat(
  req: LLMRequest,
  model: string,
  fetchFn: typeof fetch = fetch
): Promise<LLMResponse> {
  const apiKey = getEnv().openrouterApiKey;
  if (!apiKey) {
    throw new ProviderCallError(
      'capability_missing',
      400,
      'OPENROUTER_API_KEY belum terkonfigurasi di server.',
      false
    );
  }

  const userContentParts: Array<Record<string, unknown>> = [];
  if (req.media && req.media.length > 0) {
    for (const item of req.media) {
      if (item.type === 'youtube_url') {
        throw new ProviderCallError(
          'capability_missing',
          400,
          'Adapter OpenRouter tidak mendukung analisis langsung URL YouTube. Gunakan Gemini atau unggah file video/screenshot.',
          false
        );
      }
      if (item.type === 'image') {
        const dataUrl = item.ref.startsWith('data:')
          ? item.ref
          : `data:${item.mime || 'image/jpeg'};base64,${item.ref}`;
        userContentParts.push({
          type: 'image_url',
          image_url: { url: dataUrl },
        });
      }
    }
  }

  const bodyMessages: Array<Record<string, unknown>> = [
    { role: 'system', content: req.system },
  ];

  let lastUserIdx = -1;
  for (let i = req.messages.length - 1; i >= 0; i -= 1) {
    if (req.messages[i].role === 'user') {
      lastUserIdx = i;
      break;
    }
  }

  req.messages.forEach((msg, idx) => {
    if (userContentParts.length > 0 && idx === lastUserIdx) {
      bodyMessages.push({
        role: 'user',
        content: [...userContentParts, { type: 'text', text: msg.content }],
      });
    } else {
      bodyMessages.push({ role: msg.role, content: msg.content });
    }
  });

  if (lastUserIdx === -1 && userContentParts.length > 0) {
    bodyMessages.push({ role: 'user', content: userContentParts });
  }

  const payload: Record<string, unknown> = {
    model,
    messages: bodyMessages,
    max_tokens: req.maxTokens,
  };

  if (req.temperature !== null) {
    payload.temperature = req.temperature;
  }

  // Gunakan plugin web tunggal (plugins: [{ id: 'web', max_results: 5 }]) agar tidak memicu
  // loop tool-calling multi-putaran atau hang pada model penalaran gratis (mis. Nemotron 550B).
  if (req.useSearch) {
    payload.plugins = [{ id: 'web', max_results: 5 }];
  } else if (req.jsonMode === 'json_schema' && req.jsonSchema) {
    payload.response_format = {
      type: 'json_schema',
      json_schema: {
        name: req.schemaId,
        strict: false,
        schema: normalizeSchemaForOpenRouter(req.jsonSchema),
      },
    };
  } else if (req.jsonMode === 'json_object') {
    payload.response_format = { type: 'json_object' };
  }

  const reasoningEffort = resolveOpenRouterReasoningEffort(model);
  if (reasoningEffort) {
    payload.reasoning = { effort: reasoningEffort };
  }

  if (req.signal?.aborted) {
    throw new ProviderCallError('timeout', 499, 'Permintaan ke OpenRouter dibatalkan.', false, {
      errorKind: 'local_timeout',
      errorName: 'AbortError',
    });
  }

  const { signal, cleanup, isCallerAborted } = combineAbortSignals(req.signal, req.timeoutMs);

  try {
    const degradedParams: string[] = [];
    for (let compatAttempt = 0; compatAttempt < 3; compatAttempt += 1) {
      const res = await fetchFn(getOpenRouterChatUrl(), {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${apiKey}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify(payload),
        signal,
      });

      if (
        res.status === 401 ||
        res.status === 402 ||
        res.status === 403 ||
        res.status === 429 ||
        res.status >= 500
      ) {
        const retryAfterMs =
          res.status === 429 ? parseRetryAfterMs(res.headers.get('retry-after')) : undefined;
        throw mapOpenRouterHttpError(res.status, '', undefined, retryAfterMs);
      }

      const rawText = await res.text();
      let data: OpenRouterResponseBody | null = null;
      if (rawText.trim().length > 0) {
        try {
          data = JSON.parse(rawText) as OpenRouterResponseBody;
        } catch {
          data = null;
        }
      }

      if (!res.ok || data?.error) {
        const snippet = sanitizeErrorMessage(data?.error?.message || rawText || 'Permintaan ditolak.', 200);
        const rawErrCode = data?.error?.code;
        const effectiveStatus = !res.ok
          ? res.status
          : typeof rawErrCode === 'number' && rawErrCode >= 400 && rawErrCode <= 599
          ? rawErrCode
          : 502;

        if ((effectiveStatus === 400 || effectiveStatus === 422) && compatAttempt < 2) {
          let adjusted = false;
          if (payload.reasoning !== undefined && /reasoning/i.test(snippet)) {
            delete payload.reasoning;
            if (!degradedParams.includes('reasoning')) degradedParams.push('reasoning');
            adjusted = true;
          }
          if (
            payload.response_format !== undefined &&
            /response_format|structured_output|json_schema|json_object|grammar/i.test(snippet)
          ) {
            delete payload.response_format;
            if (!degradedParams.includes('response_format')) degradedParams.push('response_format');
            adjusted = true;
          }
          if (payload.plugins !== undefined && /plugin/i.test(snippet)) {
            delete payload.plugins;
            payload.tools = [{ type: 'openrouter:web_search', parameters: { max_results: 5 } }];
            if (!degradedParams.includes('plugins')) degradedParams.push('plugins');
            adjusted = true;
          }
          if (adjusted) {
            continue;
          }
        }

        throw mapOpenRouterHttpError(effectiveStatus, snippet, rawErrCode);
      }

      if (!data) {
        const snippet = sanitizeErrorMessage(rawText, 200);
        throw new ProviderCallError(
          'provider_error',
          502,
          `Respons OpenRouter bukan JSON yang valid (HTTP ${res.status}): ${snippet || 'kosong'}`,
          false,
          { upstreamStatus: res.status, sanitizedMessage: snippet }
        );
      }

      const choice = data.choices?.[0];
      const text = extractTextFromChoice(choice?.message?.content);
      const truncated = choice?.finish_reason === 'length';
      const rawSources: Array<{ title: string; url: string }> = [];

      for (const ann of choice?.message?.annotations ?? []) {
        if (ann.type === 'url_citation' && ann.url_citation?.url) {
          rawSources.push({
            title: ann.url_citation.title || ann.url_citation.url,
            url: ann.url_citation.url,
          });
        }
      }

      return {
        text,
        sources: sanitizeSources(rawSources),
        tokens: data.usage?.total_tokens,
        truncated,
        ...(degradedParams.length > 0 ? { compatDegraded: degradedParams } : {}),
      };
    }

    throw new ProviderCallError(
      'provider_error',
      502,
      'Permintaan OpenRouter gagal setelah penyesuaian parameter kompatibilitas.',
      false
    );
  } catch (err) {
    if (err instanceof ProviderCallError) throw err;
    if (isCallerAborted()) {
      throw new ProviderCallError('timeout', 499, 'Permintaan ke OpenRouter dibatalkan.', false, {
        errorKind: 'local_timeout',
        errorName: 'AbortError',
      });
    }
    const errorName = err instanceof Error ? err.name : typeof err;
    const rawMessage = err instanceof Error ? err.message : String(err ?? '');
    const causeCode = extractCauseCode(err);
    if (
      errorName === 'AbortError' ||
      errorName === 'TimeoutError' ||
      (causeCode && TIMEOUT_ERROR_CODES.has(causeCode))
    ) {
      throw new ProviderCallError(
        'timeout',
        504,
        'Permintaan ke OpenRouter melewati batas waktu lokal (timeout). Coba naikkan timeout, kurangi Max Tokens, atau atur model cadangan.',
        false,
        {
          errorKind: 'local_timeout',
          errorName,
          ...(causeCode ? { upstreamCode: causeCode } : {}),
          sanitizedMessage:
            'Permintaan ke OpenRouter melewati batas waktu lokal (timeout) sebelum upstream selesai merespons.',
        }
      );
    }
    if (
      (causeCode && NETWORK_ERROR_CODES.has(causeCode)) ||
      /\b(fetch failed|networkerror|network error|econnreset|econnrefused|enotfound|ehostunreach|enetunreach|eai_again|socket hang up)\b/i.test(
        rawMessage
      )
    ) {
      throw new ProviderCallError(
        'provider_error',
        502,
        'Gagal terhubung ke OpenRouter karena gangguan jaringan.',
        false,
        {
          errorKind: 'network_error',
          errorName,
          ...(causeCode ? { upstreamCode: causeCode } : {}),
          sanitizedMessage: sanitizeErrorMessage(err),
        }
      );
    }
    throw new ProviderCallError(
      'provider_error',
      502,
      `Gagal menghubungi OpenRouter: ${sanitizeErrorMessage(err)}`,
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

export interface OpenRouterTtsParams {
  model: string;
  text: string;
  voice?: string;
  instructions?: string;
  format?: 'mp3' | 'wav';
  timeoutMs?: number;
  signal?: AbortSignal;
}

export interface OpenRouterTtsResult {
  audioBase64: string;
  mimeType: string;
  format: 'mp3' | 'wav';
  latencyMs: number;
}

/**
 * Bungkus data PCM 16-bit mono/linear (24kHz) dengan header RIFF WAVE 44-byte agar dapat diputar elemen <audio>.
 */
export function wrapPcm16AsWav(
  pcmBytes: Uint8Array,
  sampleRate = 24000,
  numChannels = 1,
  bitsPerSample = 16
): Uint8Array {
  const headerSize = 44;
  const byteRate = sampleRate * numChannels * (bitsPerSample / 8);
  const blockAlign = numChannels * (bitsPerSample / 8);
  const wav = new Uint8Array(headerSize + pcmBytes.byteLength);
  const view = new DataView(wav.buffer);

  const writeAscii = (offset: number, str: string) => {
    for (let i = 0; i < str.length; i += 1) {
      wav[offset + i] = str.charCodeAt(i);
    }
  };

  writeAscii(0, 'RIFF');
  view.setUint32(4, 36 + pcmBytes.byteLength, true);
  writeAscii(8, 'WAVE');
  writeAscii(12, 'fmt ');
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true);
  view.setUint16(22, numChannels, true);
  view.setUint32(24, sampleRate, true);
  view.setUint32(28, byteRate, true);
  view.setUint16(32, blockAlign, true);
  view.setUint16(34, bitsPerSample, true);
  writeAscii(36, 'data');
  view.setUint32(40, pcmBytes.byteLength, true);
  wav.set(pcmBytes, headerSize);
  return wav;
}

function normalizeAudioMimeAndFormat(
  rawContentType: string | null,
  requestedFormat: 'mp3' | 'wav',
  bytes: Uint8Array
): { mimeType: string; format: 'mp3' | 'wav'; bytes: Uint8Array } {
  const ct = (rawContentType ?? '').toLowerCase();
  if (ct.includes('audio/pcm') || ct.includes('audio/l16') || ct.includes('pcm16')) {
    const rateMatch = ct.match(/rate=(\d+)/);
    const rate = rateMatch ? Number.parseInt(rateMatch[1], 10) : 24000;
    const wavBytes = wrapPcm16AsWav(bytes, Number.isFinite(rate) && rate > 0 ? rate : 24000);
    return { mimeType: 'audio/wav', format: 'wav', bytes: wavBytes };
  }
  if (ct.includes('audio/wav') || ct.includes('audio/x-wav') || ct.includes('audio/wave')) {
    return { mimeType: 'audio/wav', format: 'wav', bytes };
  }
  if (ct.includes('audio/mpeg') || ct.includes('audio/mp3')) {
    return { mimeType: 'audio/mpeg', format: 'mp3', bytes };
  }
  // Deteksi header RIFF WAVE pada byte mentah
  if (
    bytes.byteLength >= 12 &&
    bytes[0] === 0x52 &&
    bytes[1] === 0x49 &&
    bytes[2] === 0x46 &&
    bytes[3] === 0x46
  ) {
    return { mimeType: 'audio/wav', format: 'wav', bytes };
  }
  return {
    mimeType: requestedFormat === 'wav' ? 'audio/wav' : 'audio/mpeg',
    format: requestedFormat,
    bytes,
  };
}

function mapOpenRouterCatchError(err: unknown, isCallerAborted: () => boolean): ProviderCallError {
  if (err instanceof ProviderCallError) return err;
  if (isCallerAborted()) {
    return new ProviderCallError('timeout', 499, 'Permintaan TTS ke OpenRouter dibatalkan.', false, {
      errorKind: 'local_timeout',
      errorName: 'AbortError',
    });
  }
  const errorName = err instanceof Error ? err.name : typeof err;
  const rawMessage = err instanceof Error ? err.message : String(err ?? '');
  const causeCode = extractCauseCode(err);
  if (
    errorName === 'AbortError' ||
    errorName === 'TimeoutError' ||
    (causeCode && TIMEOUT_ERROR_CODES.has(causeCode))
  ) {
    return new ProviderCallError(
      'timeout',
      504,
      'Permintaan TTS ke OpenRouter melewati batas waktu lokal (timeout).',
      false,
      {
        errorKind: 'local_timeout',
        errorName,
        ...(causeCode ? { upstreamCode: causeCode } : {}),
      }
    );
  }
  if (
    (causeCode && NETWORK_ERROR_CODES.has(causeCode)) ||
    /\b(fetch failed|networkerror|network error|econnreset|econnrefused|enotfound|ehostunreach|enetunreach|eai_again|socket hang up)\b/i.test(
      rawMessage
    )
  ) {
    return new ProviderCallError(
      'provider_error',
      502,
      'Gagal terhubung ke layanan TTS OpenRouter karena gangguan jaringan.',
      false,
      {
        errorKind: 'network_error',
        errorName,
        ...(causeCode ? { upstreamCode: causeCode } : {}),
        sanitizedMessage: sanitizeErrorMessage(err),
      }
    );
  }
  return new ProviderCallError(
    'provider_error',
    502,
    `Gagal menghubungi TTS OpenRouter: ${sanitizeErrorMessage(err)}`,
    false,
    {
      errorKind: 'provider_error',
      errorName,
      sanitizedMessage: sanitizeErrorMessage(err),
    }
  );
}

/**
 * Menghasilkan audio narasi TTS melalui provider OpenRouter:
 * 1) Mengirim permintaan ke endpoint resmi OpenRouter `/api/v1/audio/speech`
 * 2) Jika model hanya mendukung jalur chat audio modality (mis. 404/405), fallback ke `/api/v1/chat/completions`
 *    dengan `modalities: ['text', 'audio']` dan mengekstrak audio base64 (JSON atau SSE chunk).
 */
export async function callOpenRouterTts(
  params: OpenRouterTtsParams,
  fetchFn: typeof fetch = fetch
): Promise<OpenRouterTtsResult> {
  const apiKey = getEnv().openrouterApiKey;
  if (!apiKey) {
    throw new ProviderCallError(
      'capability_missing',
      400,
      'OPENROUTER_API_KEY belum terkonfigurasi di server.',
      false
    );
  }

  const model = params.model.trim();
  const text = params.text.trim();
  if (!model) {
    throw new ProviderCallError(
      'invalid_request',
      400,
      'Model TTS OpenRouter belum dipilih di Pengaturan Model.',
      false
    );
  }
  if (!text) {
    throw new ProviderCallError(
      'invalid_request',
      400,
      'Teks narasi untuk TTS tidak boleh kosong.',
      false
    );
  }

  if (params.signal?.aborted) {
    throw new ProviderCallError('timeout', 499, 'Permintaan TTS ke OpenRouter dibatalkan.', false, {
      errorKind: 'local_timeout',
      errorName: 'AbortError',
    });
  }

  const voice = params.voice?.trim() || 'alloy';
  const requestedFormat: 'mp3' | 'wav' = params.format === 'wav' ? 'wav' : 'mp3';
  const timeoutMs = params.timeoutMs ?? 45_000;
  const { signal, cleanup, isCallerAborted } = combineAbortSignals(params.signal, timeoutMs);
  const start = Date.now();

  try {
    const speechBody: Record<string, unknown> = {
      model,
      input: text,
      voice,
      response_format: requestedFormat,
    };
    if (params.instructions?.trim()) {
      speechBody.instructions = params.instructions.trim();
    }

    const speechRes = await fetchFn(getOpenRouterSpeechUrl(), {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${apiKey}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify(speechBody),
      signal,
    });

    if (
      speechRes.status === 401 ||
      speechRes.status === 402 ||
      speechRes.status === 403 ||
      speechRes.status === 429 ||
      speechRes.status >= 500
    ) {
      const retryAfterMs =
        speechRes.status === 429
          ? parseRetryAfterMs(speechRes.headers.get('retry-after'))
          : undefined;
      throw mapOpenRouterHttpError(speechRes.status, '', undefined, retryAfterMs);
    }

    if (speechRes.ok) {
      const contentType = speechRes.headers.get('content-type') ?? '';
      if (contentType.includes('application/json')) {
        const rawJsonText = await speechRes.text();
        let parsed: {
          error?: { message?: string; code?: number | string };
          audio?: string;
          data?: string;
        } | null = null;
        try {
          parsed = JSON.parse(rawJsonText);
        } catch {
          parsed = null;
        }
        if (parsed?.error) {
          throw mapOpenRouterHttpError(
            speechRes.status,
            sanitizeErrorMessage(parsed.error.message || rawJsonText, 200),
            parsed.error.code
          );
        }
        const b64 = parsed?.audio || parsed?.data || '';
        if (!b64) {
          throw new ProviderCallError(
            'provider_error',
            502,
            'Endpoint TTS OpenRouter mengembalikan JSON tanpa data audio.',
            false
          );
        }
        const buf = Buffer.from(b64, 'base64');
        if (buf.byteLength === 0 || buf.byteLength > MAX_TTS_AUDIO_BYTES) {
          throw new ProviderCallError(
            'provider_error',
            502,
            'Data audio TTS yang diterima kosong atau melebihi batas ukuran 15 MB.',
            false
          );
        }
        const norm = normalizeAudioMimeAndFormat(null, requestedFormat, buf);
        return {
          audioBase64: Buffer.from(norm.bytes).toString('base64'),
          mimeType: norm.mimeType,
          format: norm.format,
          latencyMs: Date.now() - start,
        };
      }

      const rawArrayBuffer = await speechRes.arrayBuffer();
      if (rawArrayBuffer.byteLength === 0) {
        throw new ProviderCallError(
          'provider_error',
          502,
          'Respons audio TTS dari OpenRouter kosong (0 byte).',
          false
        );
      }
      if (rawArrayBuffer.byteLength > MAX_TTS_AUDIO_BYTES) {
        throw new ProviderCallError(
          'payload_too_large',
          413,
          'Ukuran file audio TTS dari OpenRouter melebihi batas 15 MB.',
          false
        );
      }
      const norm = normalizeAudioMimeAndFormat(
        contentType,
        requestedFormat,
        new Uint8Array(rawArrayBuffer)
      );
      return {
        audioBase64: Buffer.from(norm.bytes).toString('base64'),
        mimeType: norm.mimeType,
        format: norm.format,
        latencyMs: Date.now() - start,
      };
    }

    // Jika endpoint /audio/speech belum mendukung model tertentu (404 / 405), coba fallback chat/completions audio modality
    const speechErrRaw = await speechRes.text();
    let speechErrSnippet = speechErrRaw;
    try {
      const parsedErr = JSON.parse(speechErrRaw) as { error?: { message?: string } };
      if (parsedErr?.error?.message) speechErrSnippet = parsedErr.error.message;
    } catch {
      // Gunakan raw snippet
    }
    const cleanSpeechSnippet = sanitizeErrorMessage(speechErrSnippet, 200);

    const shouldTryChatAudioFallback = speechRes.status === 404 || speechRes.status === 405;
    if (!shouldTryChatAudioFallback) {
      throw mapOpenRouterHttpError(speechRes.status, cleanSpeechSnippet);
    }

    const systemInstruction = params.instructions?.trim()
      ? `Bacakan teks berikut secara persis tanpa menambah komentar. Arahan suara: ${params.instructions.trim()}`
      : 'Bacakan teks pengguna berikut secara persis tanpa menambah komentar.';

    const chatPayload = {
      model,
      modalities: ['text', 'audio'],
      audio: {
        voice,
        format: requestedFormat === 'wav' ? 'pcm16' : 'mp3',
      },
      messages: [
        { role: 'system', content: systemInstruction },
        { role: 'user', content: text },
      ],
    };

    const chatRes = await fetchFn(getOpenRouterChatUrl(), {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${apiKey}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify(chatPayload),
      signal,
    });

    if (
      chatRes.status === 401 ||
      chatRes.status === 402 ||
      chatRes.status === 403 ||
      chatRes.status === 429 ||
      chatRes.status >= 500
    ) {
      const retryAfterMs =
        chatRes.status === 429 ? parseRetryAfterMs(chatRes.headers.get('retry-after')) : undefined;
      throw mapOpenRouterHttpError(chatRes.status, '', undefined, retryAfterMs);
    }

    const chatRaw = await chatRes.text();
    let chatData: {
      error?: { message?: string; code?: number | string };
      choices?: Array<{
        message?: { audio?: { data?: string; format?: string } };
      }>;
    } | null = null;

    if (chatRaw.trim().length > 0) {
      try {
        chatData = JSON.parse(chatRaw);
      } catch {
        chatData = null;
      }
    }

    if (!chatRes.ok || chatData?.error) {
      const snippet = sanitizeErrorMessage(
        chatData?.error?.message || chatRaw || cleanSpeechSnippet || 'Model tidak mendukung output audio.',
        200
      );
      throw mapOpenRouterHttpError(
        !chatRes.ok ? chatRes.status : 502,
        snippet,
        chatData?.error?.code
      );
    }

    let b64Chunks = chatData?.choices?.[0]?.message?.audio?.data ?? '';
    let detectedFormat = chatData?.choices?.[0]?.message?.audio?.format ?? '';

    // Dukungan SSE delta.audio.data bila gateway mengembalikan event-stream
    if (!b64Chunks && chatRaw.includes('data:')) {
      const parts: string[] = [];
      for (const line of chatRaw.split(/\r?\n/)) {
        if (!line.startsWith('data:')) continue;
        const jsonPart = line.slice(5).trim();
        if (!jsonPart || jsonPart === '[DONE]') continue;
        try {
          const ev = JSON.parse(jsonPart) as {
            choices?: Array<{ delta?: { audio?: { data?: string; format?: string } } }>;
          };
          const chunk = ev.choices?.[0]?.delta?.audio?.data;
          if (chunk) parts.push(chunk);
          if (!detectedFormat && ev.choices?.[0]?.delta?.audio?.format) {
            detectedFormat = ev.choices[0].delta.audio.format;
          }
        } catch {
          // Lewati baris SSE non-JSON
        }
      }
      b64Chunks = parts.join('');
    }

    if (!b64Chunks) {
      throw new ProviderCallError(
        'provider_error',
        502,
        `Model OpenRouter "${model}" tidak mengembalikan data audio TTS. Pilih model TTS atau model dengan output audio pada Pengaturan Model.`,
        false
      );
    }

    const decoded = Buffer.from(b64Chunks, 'base64');
    if (decoded.byteLength === 0 || decoded.byteLength > MAX_TTS_AUDIO_BYTES) {
      throw new ProviderCallError(
        'provider_error',
        502,
        'Data audio TTS yang diterima kosong atau melebihi batas ukuran 15 MB.',
        false
      );
    }

    const hintMime =
      detectedFormat === 'pcm16'
        ? 'audio/pcm'
        : detectedFormat === 'wav'
        ? 'audio/wav'
        : detectedFormat === 'mp3'
        ? 'audio/mpeg'
        : null;
    const norm = normalizeAudioMimeAndFormat(hintMime, requestedFormat, decoded);
    return {
      audioBase64: Buffer.from(norm.bytes).toString('base64'),
      mimeType: norm.mimeType,
      format: norm.format,
      latencyMs: Date.now() - start,
    };
  } catch (err) {
    throw mapOpenRouterCatchError(err, isCallerAborted);
  } finally {
    cleanup();
  }
}

/** Hasil Tes Koneksi OpenRouter terakhir di proses server ini. */
let lastOpenRouterTest: { ok: boolean; model: string; at: string; message: string } | undefined;

export function recordOpenRouterTestResult(result: {
  ok: boolean;
  model: string;
  message: string;
}): void {
  lastOpenRouterTest = { ...result, at: new Date().toISOString() };
}

export function getLastOpenRouterTest():
  | { ok: boolean; model: string; at: string; message: string }
  | undefined {
  return lastOpenRouterTest;
}

export function clearOpenRouterTestForTests(): void {
  lastOpenRouterTest = undefined;
}

export const openrouterProvider: LLMProvider = {
  id: 'openrouter',
  name: 'OpenRouter',
  capabilities: {
    // Kemampuan bergantung model pada OpenRouter; penanda konservatif agar user melakukan Tes agent
    jsonSchema: true,
    jsonObject: true,
    search: true,
    video: false,
    image: true,
  },
  isAvailable: () => {
    const env = getEnv();
    return env.openrouterApiKey.length > 0 && env.openrouterBaseUrl.length > 0;
  },
  isTested: () => lastOpenRouterTest?.ok === true,
  statusNote: () => {
    const env = getEnv();
    if (env.openrouterApiKey.length === 0) {
      return 'OPENROUTER_API_KEY belum tersedia di environment server (nonaktif).';
    }
    if (env.openrouterBaseUrl.length === 0) {
      return 'OPENROUTER_BASE_URL tidak valid (hanya https://openrouter.ai/api/v1, http://127.0.0.1:8787/v1, http://localhost:8787/v1 diizinkan). Provider dinonaktifkan fail-closed.';
    }
    const testNote = lastOpenRouterTest
      ? lastOpenRouterTest.ok
        ? `Tes Koneksi terakhir berhasil (${lastOpenRouterTest.model}).`
        : `Tes Koneksi terakhir gagal (${lastOpenRouterTest.model}): ${lastOpenRouterTest.message}`
      : 'Belum pernah Tes Koneksi di server ini — klik Tes Koneksi untuk membuktikan.';
    return `Kunci terdeteksi, base URL: ${env.openrouterBaseUrl}. Kemampuan bergantung model. ${testNote}`;
  },

  async generate(req: LLMRequest, model: string): Promise<LLMResponse> {
    return callOpenRouterChat(req, model);
  },

  async testConnection(model: string): Promise<{ latencyMs: number; message: string }> {
    const apiKey = getEnv().openrouterApiKey;
    if (!apiKey) {
      throw new ProviderCallError(
        'capability_missing',
        400,
        'OPENROUTER_API_KEY belum terkonfigurasi di server.',
        false
      );
    }

    const start = Date.now();
    try {
      const res = await this.generate(
        {
          system: 'Balas singkat.',
          messages: [{ role: 'user', content: 'Balas dengan satu kata: OK' }],
          schemaId: 'orchestrator',
          jsonMode: 'prompt_only',
          temperature: null,
          // Model reasoning mikir dulu sebelum jawab; 128 token habis buat
          // mikir dan jawaban kosong. 1024 + reasoning effort low (otomatis
          // dari deteksi katalog/nama) memberi ruang yang cukup.
          maxTokens: 1024,
          useSearch: false,
          timeoutMs: 30_000,
        },
        model
      );

      const answer = (res.text ?? '').trim();
      if (!answer) {
        throw new ProviderCallError(
          'output_truncated',
          502,
          `Model ${model} merespons kosong${res.truncated ? ' (token habis, kemungkinan buat reasoning)' : ''}. Coba model lain atau naikkan Max Tokens.`,
          false
        );
      }

      const message = `Tes Koneksi berhasil — model ${model} merespons: "${answer.slice(0, 30)}".`;
      recordOpenRouterTestResult({ ok: true, model, message });
      return { latencyMs: Date.now() - start, message };
    } catch (err) {
      recordOpenRouterTestResult({
        ok: false,
        model,
        message: err instanceof Error ? err.message : 'Tes Koneksi gagal.',
      });
      throw err;
    }
  },
};

export async function fetchOpenRouterModels(
  fetchFn: typeof fetch = fetch
): Promise<ProviderModelsResponse> {
  if (isProviderDisabled('openrouter')) {
    throw new ProviderCallError(
      'capability_missing',
      400,
      'OpenRouter diputus dari app. Klik Sambungkan ulang di layar Koneksi untuk menghidupkannya lagi.',
      false
    );
  }
  const apiKey = getEnv().openrouterApiKey;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 12_000);

  try {
    const headers: Record<string, string> = { Accept: 'application/json' };
    if (apiKey) {
      headers.Authorization = `Bearer ${apiKey}`;
    }

    const res = await fetchFn(getOpenRouterModelsUrl(), {
      method: 'GET',
      headers,
      signal: controller.signal,
    });

    if (!res.ok) {
      throw new ProviderCallError(
        'provider_error',
        502,
        `Gagal memuat katalog model OpenRouter (HTTP ${res.status}).`,
        res.status >= 500 || res.status === 429
      );
    }

    const catalogRaw = await res.text();
    let body: {
      data?: Array<{
        id?: unknown;
        name?: unknown;
        context_length?: unknown;
        supported_parameters?: unknown;
        reasoning?: {
          mandatory?: unknown;
          default_enabled?: unknown;
          supported_efforts?: unknown;
        };
        pricing?: { prompt?: unknown; completion?: unknown; web_search?: unknown };
        architecture?: { input_modalities?: unknown; output_modalities?: unknown };
      }>;
    };
    try {
      body = JSON.parse(catalogRaw);
    } catch {
      throw new ProviderCallError(
        'provider_error',
        502,
        `Katalog model OpenRouter mengembalikan JSON tidak valid (HTTP ${res.status}).`,
        false
      );
    }

    const isExplicitZero = (val: unknown): boolean => {
      if (typeof val === 'number') return Number.isFinite(val) && val === 0;
      if (typeof val === 'string') {
        const t = val.trim();
        return t.length > 0 && Number.isFinite(Number(t)) && Number(t) === 0;
      }
      return false;
    };

    const parsePricePerMillion = (val: unknown): number | undefined => {
      const n = typeof val === 'number' ? val : typeof val === 'string' && val.trim() ? Number(val.trim()) : NaN;
      if (!Number.isFinite(n) || n < 0) return undefined;
      return Math.round(n * 1_000_000 * 10000) / 10000;
    };

    const models: ProviderModelItem[] = [];
    for (const item of body.data ?? []) {
      if (!item || typeof item.id !== 'string' || item.id.trim().length === 0) continue;
      const id = item.id.trim();
      const isSuffixFree = id.toLowerCase().endsWith(':free');
      const outputMods = Array.isArray(item.architecture?.output_modalities)
        ? item.architecture.output_modalities.filter((m): m is string => typeof m === 'string')
        : undefined;
      const inputMods = Array.isArray(item.architecture?.input_modalities)
        ? item.architecture.input_modalities.filter((m): m is string => typeof m === 'string')
        : undefined;
      const isTextChatOutput =
        !outputMods || (outputMods.includes('text') && !outputMods.includes('audio'));
      const isZeroPriceText =
        isTextChatOutput &&
        !/embed|tts|audio|lyria|whisper/i.test(id) &&
        isExplicitZero(item.pricing?.prompt) &&
        isExplicitZero(item.pricing?.completion);
      const isFree = isSuffixFree || isZeroPriceText;
      const contextLength =
        typeof item.context_length === 'number' && Number.isFinite(item.context_length) && item.context_length > 0
          ? item.context_length
          : undefined;
      const supportedParams = Array.isArray(item.supported_parameters)
        ? item.supported_parameters.filter((p): p is string => typeof p === 'string')
        : undefined;
      const supportsStructuredOutput = supportedParams
        ? supportedParams.includes('structured_outputs') || supportedParams.includes('response_format')
        : undefined;
      // Per model: katalog menyatakan tools/tool_choice atau harga
      // web_search = didukung; supported_parameters ada tanpa keduanya
      // = tidak didukung; tanpa data katalog = belum diketahui.
      const hasWebSearchPrice =
        item.pricing?.web_search !== undefined &&
        item.pricing?.web_search !== null &&
        String(item.pricing.web_search).trim() !== '';
      const supportsWebSearch = hasWebSearchPrice ||
        (supportedParams !== undefined &&
          (supportedParams.includes('tools') || supportedParams.includes('tool_choice')))
        ? true
        : supportedParams !== undefined
          ? false
          : undefined;

      const reasoningMandatory =
        typeof item.reasoning?.mandatory === 'boolean' ? item.reasoning.mandatory : undefined;
      const reasoningDefaultEnabled =
        typeof item.reasoning?.default_enabled === 'boolean'
          ? item.reasoning.default_enabled
          : undefined;
      const supportedReasoningEfforts = Array.isArray(item.reasoning?.supported_efforts)
        ? item.reasoning.supported_efforts.filter(
            (e): e is string => typeof e === 'string' && e.trim().length > 0
          )
        : undefined;

      models.push({
        id,
        name: typeof item.name === 'string' ? item.name.trim() : undefined,
        isFree,
        ...(reasoningMandatory !== undefined ? { reasoningMandatory } : {}),
        ...(reasoningDefaultEnabled !== undefined ? { reasoningDefaultEnabled } : {}),
        ...(supportedReasoningEfforts && supportedReasoningEfforts.length > 0
          ? { supportedReasoningEfforts }
          : {}),
        ...(contextLength !== undefined ? { contextLength } : {}),
        ...(inputMods && inputMods.length > 0 ? { inputModalities: inputMods } : {}),
        ...(outputMods && outputMods.length > 0 ? { outputModalities: outputMods } : {}),
        ...(supportsStructuredOutput !== undefined ? { supportsStructuredOutput } : {}),
        ...(supportsWebSearch !== undefined ? { supportsWebSearch } : {}),
        ...(parsePricePerMillion(item.pricing?.prompt) !== undefined
          ? { promptPricePerMillion: parsePricePerMillion(item.pricing?.prompt) }
          : {}),
        ...(parsePricePerMillion(item.pricing?.completion) !== undefined
          ? { completionPricePerMillion: parsePricePerMillion(item.pricing?.completion) }
          : {}),
      });
    }

    models.sort((a, b) => {
      if (a.isFree !== b.isFree) return a.isFree ? -1 : 1;
      return a.id.localeCompare(b.id);
    });

    recordCatalogFreeModels(
      'openrouter',
      models.filter((m) => m.isFree).map((m) => m.id)
    );
    recordCatalogModelSearchSupport(
      'openrouter',
      models
        .filter((m) => m.supportsWebSearch !== undefined)
        .map((m) => [m.id, m.supportsWebSearch as boolean] as const)
    );
    recordCatalogModelReasoning(
      'openrouter',
      models
        .filter(
          (m) => m.reasoningMandatory !== undefined || m.reasoningDefaultEnabled !== undefined
        )
        .map(
          (m) =>
            [
              m.id,
              {
                mandatory: m.reasoningMandatory === true,
                defaultEnabled: m.reasoningDefaultEnabled === true,
                ...(m.supportedReasoningEfforts
                  ? { supportedEfforts: m.supportedReasoningEfforts }
                  : {}),
              },
            ] as const
        )
    );

    return {
      providerId: 'openrouter',
      fetchedAt: new Date().toISOString(),
      models,
    };
  } catch (err) {
    if (err instanceof ProviderCallError) throw err;
    throw new ProviderCallError(
      'provider_error',
      502,
      `Gagal menghubungi katalog OpenRouter: ${sanitizeErrorMessage(err)}`,
      false
    );
  } finally {
    clearTimeout(timer);
  }
}
