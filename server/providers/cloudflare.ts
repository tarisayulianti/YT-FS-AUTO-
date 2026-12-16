import type { KeyframeGenerateRequest } from '../../shared/api';
import { getEnv } from '../config';
import {
  combineAbortSignals,
  parseRetryAfterMs,
  ProviderCallError,
  sanitizeErrorMessage,
  type LLMProvider,
} from './types';

/**
 * Cloudflare Workers AI — provider gambar kunci saja (bukan agent teks).
 * Jalur satu-satunya: proxy vault lokal 127.0.0.1:8791 yang memasang token
 * asli dari Secure Vault. App tidak memegang token Cloudflare sama sekali;
 * tanpa CLOUDFLARE_BASE_URL/CLOUDFLARE_ACCOUNT_ID provider tidak tersedia.
 * Kuota gratis Workers AI 10.000 Neuron/hari.
 */

const CLOUDFLARE_TIMEOUT_MS = 120_000;

export function isCloudflareConfigured(): boolean {
  const env = getEnv();
  return Boolean(env.cloudflareBaseUrl && env.cloudflareAccountId);
}

function cloudflareUrl(path: string): string {
  const env = getEnv();
  return `${env.cloudflareBaseUrl}/client/v4/accounts/${env.cloudflareAccountId}${path}`;
}

function assertConfigured(): void {
  if (!isCloudflareConfigured()) {
    throw new ProviderCallError(
      'capability_missing',
      400,
      'Cloudflare Workers AI belum terhubung di server (proxy lokal/Account ID belum diatur).',
      false
    );
  }
}

interface CloudflareEnvelope {
  success?: boolean;
  result?: { image?: string };
  errors?: Array<{ message?: string }>;
  /** Gambar biner mentah (model Leonardo membalas JPEG langsung, bukan JSON). */
  rawImageBase64?: string;
  rawImageMimeType?: 'image/jpeg' | 'image/png';
}

async function callCloudflare(params: {
  path: string;
  method: 'GET' | 'POST';
  /** Objek biasa dikirim sebagai JSON; FormData dikirim multipart. */
  body?: Record<string, unknown> | FormData;
  fetchFn: typeof fetch;
  signal?: AbortSignal;
}): Promise<CloudflareEnvelope> {
  assertConfigured();
  if (params.signal?.aborted) {
    throw new ProviderCallError('timeout', 499, 'Permintaan ke Cloudflare dibatalkan.', false);
  }
  const { signal, cleanup, isCallerAborted } = combineAbortSignals(
    params.signal,
    CLOUDFLARE_TIMEOUT_MS
  );
  try {
    // FormData: jangan set Content-Type sendiri; fetch mengisi multipart
    // beserta boundary-nya.
    const isForm = params.body instanceof FormData;
    const res = await params.fetchFn(cloudflareUrl(params.path), {
      method: params.method,
      ...(isForm ? {} : { headers: { 'Content-Type': 'application/json' } }),
      ...(params.body
        ? { body: isForm ? (params.body as FormData) : JSON.stringify(params.body) }
        : {}),
      signal,
    });
    const buffer = Buffer.from(await res.arrayBuffer());
    // Model Leonardo membalas gambar biner langsung (JPEG), model FLUX
    // membalas JSON {result:{image:base64}}. Terima dua-duanya.
    const contentType = (res.headers.get('content-type') ?? '').toLowerCase();
    const isJpeg = buffer.length > 3 && buffer[0] === 0xff && buffer[1] === 0xd8;
    const isPng =
      buffer.length > 8 &&
      buffer[0] === 0x89 &&
      buffer[1] === 0x50 &&
      buffer[2] === 0x4e &&
      buffer[3] === 0x47;
    if (res.ok && (contentType.startsWith('image/') || isJpeg || isPng)) {
      return {
        success: true,
        rawImageBase64: buffer.toString('base64'),
        rawImageMimeType: isPng ? 'image/png' : 'image/jpeg',
      };
    }
    const rawText = buffer.toString('utf8');
    let data: CloudflareEnvelope | null = null;
    if (rawText.trim()) {
      try {
        data = JSON.parse(rawText) as CloudflareEnvelope;
      } catch {
        data = null;
      }
    }
    if (!res.ok || !data || data.success === false) {
      const message = data?.errors?.map((e) => e.message ?? '').filter(Boolean).join('; ');
      const snippet = sanitizeErrorMessage(message || rawText || 'Permintaan ditolak.', 200);
      throw new ProviderCallError(
        res.status === 429 ? 'rate_limited' : 'provider_error',
        res.status === 429 ? 429 : 502,
        `Cloudflare Workers AI gagal (HTTP ${res.status}): ${snippet}`,
        res.status === 429 || res.status >= 500,
        {
          upstreamStatus: res.status,
          retryAfterMs:
            res.status === 429 ? parseRetryAfterMs(res.headers.get('retry-after')) : undefined,
          sanitizedMessage: snippet,
        }
      );
    }
    return data;
  } catch (err) {
    if (err instanceof ProviderCallError) throw err;
    if (isCallerAborted()) {
      throw new ProviderCallError('timeout', 499, 'Permintaan ke Cloudflare dibatalkan.', false);
    }
    if (err instanceof Error && err.name === 'AbortError') {
      throw new ProviderCallError(
        'timeout',
        504,
        'Cloudflare Workers AI melewati batas waktu (timeout).',
        true
      );
    }
    throw new ProviderCallError(
      'provider_error',
      502,
      `Gagal menghubungi Cloudflare Workers AI (proxy lokal): ${sanitizeErrorMessage(err)}`,
      false
    );
  } finally {
    cleanup();
  }
}

/** Ukuran piksel per rasio untuk model yang menerima width/height (Leonardo, FLUX.2). */
const LEONARDO_SIZE: Record<KeyframeGenerateRequest['aspectRatio'], { width: number; height: number }> = {
  '9:16': { width: 576, height: 1024 },
  '16:9': { width: 1024, height: 576 },
  '1:1': { width: 1024, height: 1024 },
};

/** Model FLUX.2 Workers AI hanya menerima multipart/form-data, walau cuma prompt. */
function isFlux2Model(model: string): boolean {
  return model.startsWith('@cf/black-forest-labs/flux-2-');
}

/** Jenis gambar dari 12 byte pertama; dokumentasi model tidak menyebut format hasilnya. */
function sniffImageMime(imageBase64: string): 'image/jpeg' | 'image/png' {
  const head = Buffer.from(imageBase64.slice(0, 16), 'base64');
  const isPng =
    head.length >= 4 && head[0] === 0x89 && head[1] === 0x50 && head[2] === 0x4e && head[3] === 0x47;
  return isPng ? 'image/png' : 'image/jpeg';
}

/**
 * Satu gambar kunci via Workers AI. Model Leonardo dan FLUX.2 klein menerima
 * width/height sesuai rasio rencana (FLUX.2 lewat multipart, 4 langkah tetap);
 * FLUX.1 Schnell keluarannya kotak tetap. Foto referensi wajah tidak
 * didukung di app ini — ditolak jujur, tidak diabaikan diam-diam.
 */
export async function generateCloudflareKeyframeImage(params: {
  req: KeyframeGenerateRequest;
  model: string;
  fetchFn: typeof fetch;
  signal?: AbortSignal;
}): Promise<{ mimeType: 'image/jpeg' | 'image/png'; imageBase64: string }> {
  const { req, model } = params;
  if (req.referencePhotos.length > 0) {
    throw new ProviderCallError(
      'capability_missing',
      400,
      'Model gambar Cloudflare (FLUX/Leonardo) tidak menerima foto referensi wajah aktor. Untuk shot beraktor pakai provider Gemini di slot Gambar Kunci, atau buat shot tanpa aktor.',
      false
    );
  }
  const isLeonardo = model.startsWith('@cf/leonardo/');
  const prompt =
    `Buat satu gambar kunci rasio ${req.aspectRatio} dari prompt berikut. ` +
    `Prompt: ${req.keyframePrompt}`;
  let body: Record<string, unknown> | FormData;
  if (isFlux2Model(model)) {
    const size = LEONARDO_SIZE[req.aspectRatio];
    const form = new FormData();
    form.append('prompt', prompt);
    form.append('width', String(size.width));
    form.append('height', String(size.height));
    body = form;
  } else {
    body = {
      prompt,
      ...(isLeonardo
        ? { ...LEONARDO_SIZE[req.aspectRatio], num_steps: 25 }
        : { steps: 4 }),
    };
  }
  const data = await callCloudflare({
    path: `/ai/run/${model}`,
    method: 'POST',
    body,
    fetchFn: params.fetchFn,
    signal: params.signal,
  });
  if (data.rawImageBase64) {
    return { mimeType: data.rawImageMimeType ?? 'image/jpeg', imageBase64: data.rawImageBase64 };
  }
  const imageBase64 = data.result?.image;
  if (!imageBase64) {
    throw new ProviderCallError(
      'provider_error',
      502,
      `Cloudflare merespons tanpa gambar. Model "${model}" mungkin bukan model pembuat gambar; periksa slot Gambar Kunci di Pengaturan Model.`,
      false
    );
  }
  return { mimeType: sniffImageMime(imageBase64), imageBase64 };
}

let lastTestOk = false;

export const cloudflareProvider: LLMProvider = {
  id: 'cloudflare',
  name: 'Cloudflare Workers AI',
  capabilities: {
    jsonSchema: false,
    jsonObject: false,
    search: false,
    video: false,
    image: true,
  },
  isAvailable: () => isCloudflareConfigured(),
  isTested: () => lastTestOk,
  statusNote: () =>
    isCloudflareConfigured()
      ? 'Gambar kunci gratis via proxy lokal (kuota 10.000 Neuron/hari). Bukan model teks.'
      : 'Belum terhubung di server (proxy lokal Cloudflare belum diatur).',
  generate: async () => {
    throw new ProviderCallError(
      'capability_missing',
      400,
      'Cloudflare Workers AI di app ini khusus gambar kunci, bukan model teks agent. Ganti provider tugas ini ke Gemini, Claude (login), atau Mock.',
      false
    );
  },
  testConnection: async (model: string) => {
    const started = Date.now();
    try {
      // Baca katalog model (tanpa kuota generate) membuktikan token+proxy jalan.
      await callCloudflare({
        path: '/ai/models/search?per_page=1&task=Text-to-Image',
        method: 'GET',
        fetchFn: fetch,
      });
      lastTestOk = true;
      return {
        latencyMs: Date.now() - started,
        message: `Cloudflare Workers AI terhubung. Model ${model} tidak dites generate di sini; generate nyata lewat slot Gambar Kunci.`,
      };
    } catch (err) {
      lastTestOk = false;
      throw err;
    }
  },
};
