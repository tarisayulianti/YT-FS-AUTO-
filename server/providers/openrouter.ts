import type { ProviderModelItem, ProviderModelsResponse } from '../../shared/api';
import { getEnv, recordCatalogFreeModels } from '../config';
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

const OPENROUTER_CHAT_URL = 'https://openrouter.ai/api/v1/chat/completions';
const OPENROUTER_MODELS_URL = 'https://openrouter.ai/api/v1/models';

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
  return /nemotron-3|nemotron.*ultra|deepseek-r1|deepseek.*reason|qwq|thinking|reasoning|\bo[134](?:-|$)|gpt-5|gemini-2\.5|gemini-[34]/i.test(
    model
  );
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

  if (isLikelyReasoningModel(model)) {
    payload.reasoning = { effort: 'low' };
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
      const res = await fetchFn(OPENROUTER_CHAT_URL, {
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

export const openrouterProvider: LLMProvider = {
  id: 'openrouter',
  name: 'OpenRouter (Belum Teruji)',
  capabilities: {
    // Kemampuan bergantung model pada OpenRouter; penanda konservatif agar user melakukan Tes agent
    jsonSchema: true,
    jsonObject: true,
    search: true,
    video: false,
    image: true,
  },
  isAvailable: () => getEnv().openrouterApiKey.length > 0,
  isTested: () => false,
  statusNote: () =>
    openrouterProvider.isAvailable()
      ? 'Kunci terdeteksi, namun adapter OpenRouter ditandai belum teruji & kemampuan bergantung model.'
      : 'OPENROUTER_API_KEY belum tersedia di environment server (nonaktif & belum teruji).',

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
    const res = await this.generate(
      {
        system: 'Balas singkat.',
        messages: [{ role: 'user', content: 'Balas dengan satu kata: OK' }],
        schemaId: 'orchestrator',
        jsonMode: 'prompt_only',
        temperature: null,
        maxTokens: 128,
        useSearch: false,
        timeoutMs: 20_000,
      },
      model
    );

    return {
      latencyMs: Date.now() - start,
      message: `Koneksi OpenRouter (${model}) merespons: "${(res.text ?? '').trim().slice(0, 30)}".`,
    };
  },
};

export async function fetchOpenRouterModels(
  fetchFn: typeof fetch = fetch
): Promise<ProviderModelsResponse> {
  const apiKey = getEnv().openrouterApiKey;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 12_000);

  try {
    const headers: Record<string, string> = { Accept: 'application/json' };
    if (apiKey) {
      headers.Authorization = `Bearer ${apiKey}`;
    }

    const res = await fetchFn(OPENROUTER_MODELS_URL, {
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
        pricing?: { prompt?: unknown; completion?: unknown };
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

      models.push({
        id,
        name: typeof item.name === 'string' ? item.name.trim() : undefined,
        isFree,
        ...(contextLength !== undefined ? { contextLength } : {}),
        ...(inputMods && inputMods.length > 0 ? { inputModalities: inputMods } : {}),
        ...(supportsStructuredOutput !== undefined ? { supportsStructuredOutput } : {}),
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
