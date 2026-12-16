import { deflateSync } from 'node:zlib';
import { Modality } from '@google/genai';
import type {
  KeyframeGenerateRequest,
  KeyframeGenerateResponse,
} from '../shared/api';
import { decodedBase64ByteLength } from '../shared/production';
import { getEnv, isModelAllowedByServer } from './config';
import {
  assertGeminiResponseNotBlocked,
  getGeminiClient,
  mapGeminiError,
} from './providers/gemini';
import { generateCloudflareKeyframeImage } from './providers/cloudflare';
import { getNousAccessToken, NOUS_INFERENCE_BASE } from './providers/nousAuth';
import {
  combineAbortSignals,
  parseRetryAfterMs,
  ProviderCallError,
  sanitizeErrorMessage,
} from './providers/types';

/**
 * Eksekutor Gambar Kunci server: satu shot rencana produksi -> satu gambar.
 * Provider/model persis dari slot `keyframe` Pengaturan Model pilihan user;
 * tidak ada model yang diganti diam-diam. Foto referensi aktor diteruskan
 * sebagai media ke provider dan tidak pernah ditulis ke log/riwayat.
 */

const KEYFRAME_TIMEOUT_MS = 120_000;
const MAX_KEYFRAME_IMAGE_BYTES = 15 * 1024 * 1024;
const ALLOWED_IMAGE_MIME_TYPES = ['image/png', 'image/jpeg', 'image/webp'] as const;
type KeyframeMimeType = (typeof ALLOWED_IMAGE_MIME_TYPES)[number];

export interface GeminiKeyframeClient {
  models: {
    generateContent: (args: Record<string, unknown>) => Promise<unknown>;
  };
}

export interface KeyframeExecutorDeps {
  fetchFn?: typeof fetch;
  geminiClient?: GeminiKeyframeClient;
  signal?: AbortSignal;
  /** Dipanggil sebelum percobaan model cadangan (menghitung kuota harian). */
  onFallbackAttempt?: () => void;
}

interface GeneratedImage {
  mimeType: KeyframeMimeType;
  imageBase64: string;
}

function validateGeneratedImage(mimeType: string, imageBase64: string): GeneratedImage {
  const mime = mimeType.toLowerCase().trim();
  if (!(ALLOWED_IMAGE_MIME_TYPES as readonly string[]).includes(mime)) {
    throw new ProviderCallError(
      'provider_error',
      502,
      `Provider mengembalikan gambar berformat "${mime || 'tidak dikenal'}" yang tidak didukung (hanya PNG/JPEG/WebP).`,
      false
    );
  }
  const clean = imageBase64.replace(/\s+/g, '');
  const byteLength = decodedBase64ByteLength(clean);
  if (byteLength <= 0) {
    throw new ProviderCallError(
      'provider_error',
      502,
      'Provider tidak mengembalikan data gambar yang valid (kosong/bukan base64).',
      false
    );
  }
  if (byteLength > MAX_KEYFRAME_IMAGE_BYTES) {
    throw new ProviderCallError(
      'provider_error',
      502,
      `Gambar hasil provider terlalu besar (${Math.round(byteLength / (1024 * 1024))} MB, batas 15 MB).`,
      false
    );
  }
  return { mimeType: mime as KeyframeMimeType, imageBase64: clean };
}

function parseDataUrlImage(url: string): GeneratedImage | null {
  const match = url.match(/^data:(image\/(?:png|jpeg|jpg|webp));base64,([A-Za-z0-9+/=\s]+)$/i);
  if (!match) return null;
  const mime = match[1].toLowerCase() === 'image/jpg' ? 'image/jpeg' : match[1].toLowerCase();
  return validateGeneratedImage(mime, match[2]);
}

/** Cari gambar pertama pada bentuk respons OpenAI-compatible yang dikenal. */
function extractOpenAiCompatibleImage(data: unknown): GeneratedImage | null {
  if (!data || typeof data !== 'object') return null;
  const root = data as Record<string, unknown>;

  const dataArray = root.data;
  if (Array.isArray(dataArray)) {
    for (const item of dataArray) {
      if (!item || typeof item !== 'object') continue;
      const rec = item as Record<string, unknown>;
      if (typeof rec.b64_json === 'string' && rec.b64_json) {
        return validateGeneratedImage('image/png', rec.b64_json);
      }
    }
  }

  const choices = root.choices;
  if (!Array.isArray(choices)) return null;
  for (const choice of choices) {
    if (!choice || typeof choice !== 'object') continue;
    const message = (choice as Record<string, unknown>).message;
    if (!message || typeof message !== 'object') continue;
    const msg = message as Record<string, unknown>;

    const images = msg.images;
    if (Array.isArray(images)) {
      for (const image of images) {
        if (!image || typeof image !== 'object') continue;
        const rec = image as Record<string, unknown>;
        const imageUrl = rec.image_url;
        const url =
          imageUrl && typeof imageUrl === 'object'
            ? (imageUrl as Record<string, unknown>).url
            : rec.url;
        if (typeof url === 'string') {
          const parsed = parseDataUrlImage(url);
          if (parsed) return parsed;
        }
        if (typeof rec.b64_json === 'string' && rec.b64_json) {
          return validateGeneratedImage('image/png', rec.b64_json);
        }
      }
    }

    const content = msg.content;
    if (Array.isArray(content)) {
      for (const part of content) {
        if (!part || typeof part !== 'object') continue;
        const rec = part as Record<string, unknown>;
        const imageUrl = rec.image_url;
        const url =
          imageUrl && typeof imageUrl === 'object'
            ? (imageUrl as Record<string, unknown>).url
            : undefined;
        if (typeof url === 'string') {
          const parsed = parseDataUrlImage(url);
          if (parsed) return parsed;
        }
        const inline = rec.inline_data ?? rec.inlineData;
        if (inline && typeof inline === 'object') {
          const inlineRec = inline as Record<string, unknown>;
          if (typeof inlineRec.data === 'string' && inlineRec.data) {
            return validateGeneratedImage(
              String(inlineRec.mime_type ?? inlineRec.mimeType ?? 'image/png'),
              inlineRec.data
            );
          }
        }
      }
    }
    if (typeof content === 'string') {
      const parsed = parseDataUrlImage(content.trim());
      if (parsed) return parsed;
    }
  }
  return null;
}

async function callOpenAiCompatibleKeyframe(params: {
  providerLabel: string;
  endpoint: string;
  apiKey: string;
  model: string;
  req: KeyframeGenerateRequest;
  fetchFn: typeof fetch;
  signal?: AbortSignal;
}): Promise<GeneratedImage> {
  const { providerLabel, endpoint, apiKey, model, req, fetchFn } = params;
  const content: Array<Record<string, unknown>> = req.referencePhotos.map((photo) => ({
    type: 'image_url',
    image_url: { url: `data:${photo.mimeType};base64,${photo.data}` },
  }));
  content.push({
    type: 'text',
    text:
      `Buat satu gambar kunci rasio ${req.aspectRatio} dari prompt berikut. ` +
      (req.referencePhotos.length > 0
        ? 'Foto terlampir adalah referensi wajah aktor; pertahankan wajah dan kostumnya. '
        : '') +
      `Prompt: ${req.keyframePrompt}`,
  });

  if (params.signal?.aborted) {
    throw new ProviderCallError('timeout', 499, `Permintaan gambar kunci ke ${providerLabel} dibatalkan.`, false);
  }
  const { signal, cleanup, isCallerAborted } = combineAbortSignals(
    params.signal,
    KEYFRAME_TIMEOUT_MS
  );
  try {
    const res = await fetchFn(endpoint, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${apiKey}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        model,
        messages: [{ role: 'user', content }],
        modalities: ['image', 'text'],
      }),
      signal,
    });
    const rawText = await res.text();
    let data: unknown = null;
    if (rawText.trim()) {
      try {
        data = JSON.parse(rawText) as unknown;
      } catch {
        data = null;
      }
    }
    const upstreamError =
      data && typeof data === 'object'
        ? (data as Record<string, unknown>).error
        : undefined;
    if (!res.ok || upstreamError) {
      const message =
        upstreamError && typeof upstreamError === 'object'
          ? String((upstreamError as Record<string, unknown>).message ?? '')
          : '';
      const snippet = sanitizeErrorMessage(message || rawText || 'Permintaan ditolak.', 200);
      throw new ProviderCallError(
        res.status === 429 ? 'rate_limited' : 'provider_error',
        res.status === 429 ? 429 : 502,
        `Pembuatan gambar kunci via ${providerLabel} gagal (HTTP ${res.status}): ${snippet}`,
        res.status === 429 || res.status >= 500,
        {
          upstreamStatus: res.status,
          retryAfterMs:
            res.status === 429
              ? parseRetryAfterMs(res.headers.get('retry-after'))
              : undefined,
          sanitizedMessage: snippet,
        }
      );
    }
    const image = extractOpenAiCompatibleImage(data);
    if (!image) {
      throw new ProviderCallError(
        'provider_error',
        502,
        `${providerLabel} merespons tanpa gambar. Model "${model}" mungkin bukan model pembuat gambar; periksa slot Gambar Kunci di Pengaturan Model.`,
        false
      );
    }
    return image;
  } catch (err) {
    if (err instanceof ProviderCallError) throw err;
    if (isCallerAborted()) {
      throw new ProviderCallError('timeout', 499, `Permintaan gambar kunci ke ${providerLabel} dibatalkan.`, false);
    }
    if (err instanceof Error && err.name === 'AbortError') {
      throw new ProviderCallError(
        'timeout',
        504,
        `Pembuatan gambar kunci via ${providerLabel} melewati batas waktu (timeout).`,
        true
      );
    }
    throw new ProviderCallError(
      'provider_error',
      502,
      `Gagal menghubungi ${providerLabel} untuk gambar kunci: ${sanitizeErrorMessage(err)}`,
      false
    );
  } finally {
    cleanup();
  }
}

async function callGeminiKeyframe(
  req: KeyframeGenerateRequest,
  model: string,
  deps: KeyframeExecutorDeps
): Promise<GeneratedImage> {
  const env = getEnv();
  if (!deps.geminiClient && (!env.geminiApiKey || env.geminiApiKey === 'MY_GEMINI_API_KEY')) {
    throw new ProviderCallError(
      'capability_missing',
      400,
      'GEMINI_API_KEY belum terkonfigurasi di server.',
      false
    );
  }
  const client: GeminiKeyframeClient =
    deps.geminiClient ??
    (getGeminiClient() as unknown as GeminiKeyframeClient);
  const parts: Array<Record<string, unknown>> = req.referencePhotos.map((photo) => ({
    inlineData: { mimeType: photo.mimeType, data: photo.data },
  }));
  parts.push({
    text:
      `Buat satu gambar kunci rasio ${req.aspectRatio} dari prompt berikut. ` +
      (req.referencePhotos.length > 0
        ? 'Foto terlampir adalah referensi wajah aktor; pertahankan wajah dan kostumnya. '
        : '') +
      `Prompt: ${req.keyframePrompt}`,
  });

  if (deps.signal?.aborted) {
    throw new ProviderCallError('timeout', 499, 'Permintaan gambar kunci ke Gemini dibatalkan.', false);
  }
  const { signal, cleanup, isCallerAborted } = combineAbortSignals(
    deps.signal,
    KEYFRAME_TIMEOUT_MS
  );
  try {
    const response = (await client.models.generateContent({
      model,
      contents: [{ role: 'user', parts }],
      config: {
        responseModalities: [Modality.IMAGE],
        abortSignal: signal,
      },
    })) as {
      candidates?: Array<{
        finishReason?: string;
        content?: {
          parts?: Array<{
            inlineData?: { mimeType?: string; data?: string };
            text?: string;
          }>;
        };
      }>;
      promptFeedback?: { blockReason?: string; blockReasonMessage?: string };
    };
    assertGeminiResponseNotBlocked(response);
    const responseParts = response.candidates?.[0]?.content?.parts ?? [];
    for (const part of responseParts) {
      if (part.inlineData?.data) {
        return validateGeneratedImage(
          part.inlineData.mimeType ?? 'image/png',
          part.inlineData.data
        );
      }
    }
    throw new ProviderCallError(
      'provider_error',
      502,
      `Gemini merespons tanpa gambar. Model "${model}" mungkin bukan model pembuat gambar; periksa slot Gambar Kunci di Pengaturan Model.`,
      false
    );
  } catch (err) {
    if (err instanceof ProviderCallError) throw err;
    if (isCallerAborted()) {
      throw new ProviderCallError('timeout', 499, 'Permintaan gambar kunci ke Gemini dibatalkan.', false);
    }
    throw mapGeminiError(err, false);
  } finally {
    cleanup();
  }
}

// --- Gambar simulasi Mock: PNG berlabel "SIMULASI MOCK" digambar programatis ---

const MOCK_FONT: Record<string, string[]> = {
  S: ['01110', '10001', '10000', '01110', '00001', '10001', '01110'],
  I: ['01110', '00100', '00100', '00100', '00100', '00100', '01110'],
  M: ['10001', '11011', '10101', '10101', '10001', '10001', '10001'],
  U: ['10001', '10001', '10001', '10001', '10001', '10001', '01110'],
  L: ['10000', '10000', '10000', '10000', '10000', '10000', '11111'],
  A: ['01110', '10001', '10001', '11111', '10001', '10001', '10001'],
  K: ['10001', '10010', '10100', '11000', '10100', '10010', '10001'],
  O: ['01110', '10001', '10001', '10001', '10001', '10001', '01110'],
  C: ['01110', '10001', '10000', '10000', '10000', '10001', '01110'],
  ' ': ['00000', '00000', '00000', '00000', '00000', '00000', '00000'],
};

const CRC_TABLE = (() => {
  const table = new Int32Array(256);
  for (let n = 0; n < 256; n += 1) {
    let c = n;
    for (let k = 0; k < 8; k += 1) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    table[n] = c;
  }
  return table;
})();

function crc32(buffer: Buffer): number {
  let crc = 0xffffffff;
  for (const byte of buffer) {
    crc = CRC_TABLE[(crc ^ byte) & 0xff] ^ (crc >>> 8);
  }
  return (crc ^ 0xffffffff) >>> 0;
}

function pngChunk(type: string, data: Buffer): Buffer {
  const length = Buffer.alloc(4);
  length.writeUInt32BE(data.length);
  const typeAndData = Buffer.concat([Buffer.from(type, 'ascii'), data]);
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(typeAndData));
  return Buffer.concat([length, typeAndData, crc]);
}

/** PNG simulasi berlabel jelas; ukuran mengikuti rasio rencana. */
export function buildMockKeyframePng(aspectRatio: KeyframeGenerateRequest['aspectRatio']): Buffer {
  const width = aspectRatio === '16:9' ? 960 : aspectRatio === '1:1' ? 720 : 540;
  const height = aspectRatio === '16:9' ? 540 : aspectRatio === '1:1' ? 720 : 960;
  const pixels = new Uint8Array(width * height * 3);
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      const idx = (y * width + x) * 3;
      const t = y / height;
      pixels[idx] = Math.round(24 + 40 * t);
      pixels[idx + 1] = Math.round(32 + 30 * t);
      pixels[idx + 2] = Math.round(64 + 60 * (1 - t));
    }
  }
  const text = 'SIMULASI MOCK';
  const scale = Math.max(4, Math.floor(width / (text.length * 6)));
  const textWidth = text.length * 6 * scale - scale;
  const startX = Math.floor((width - textWidth) / 2);
  const startY = Math.floor(height / 2 - (7 * scale) / 2);
  // Pita gelap di belakang teks agar label terbaca.
  for (let y = startY - scale; y < startY + 8 * scale; y += 1) {
    if (y < 0 || y >= height) continue;
    for (let x = 0; x < width; x += 1) {
      const idx = (y * width + x) * 3;
      pixels[idx] = 8;
      pixels[idx + 1] = 10;
      pixels[idx + 2] = 18;
    }
  }
  [...text].forEach((char, charIndex) => {
    const glyph = MOCK_FONT[char] ?? MOCK_FONT[' '];
    glyph.forEach((row, rowIndex) => {
      [...row].forEach((bit, colIndex) => {
        if (bit !== '1') return;
        for (let dy = 0; dy < scale; dy += 1) {
          for (let dx = 0; dx < scale; dx += 1) {
            const x = startX + (charIndex * 6 + colIndex) * scale + dx;
            const y = startY + rowIndex * scale + dy;
            if (x < 0 || x >= width || y < 0 || y >= height) continue;
            const idx = (y * width + x) * 3;
            pixels[idx] = 250;
            pixels[idx + 1] = 204;
            pixels[idx + 2] = 21;
          }
        }
      });
    });
  });

  const raw = Buffer.alloc((width * 3 + 1) * height);
  for (let y = 0; y < height; y += 1) {
    raw[y * (width * 3 + 1)] = 0;
    raw.set(pixels.subarray(y * width * 3, (y + 1) * width * 3), y * (width * 3 + 1) + 1);
  }
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8; // bit depth
  ihdr[9] = 2; // color type RGB
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    pngChunk('IHDR', ihdr),
    pngChunk('IDAT', deflateSync(raw)),
    pngChunk('IEND', Buffer.alloc(0)),
  ]);
}

async function callProviderKeyframe(
  req: KeyframeGenerateRequest,
  model: string,
  deps: KeyframeExecutorDeps
): Promise<GeneratedImage> {
  const env = getEnv();
  const fetchFn = deps.fetchFn ?? fetch;
  switch (req.providerId) {
    case 'mock':
      return {
        mimeType: 'image/png',
        imageBase64: buildMockKeyframePng(req.aspectRatio).toString('base64'),
      };
    case 'gemini':
      return callGeminiKeyframe(req, model, deps);
    case 'cloudflare': {
      const image = await generateCloudflareKeyframeImage({
        req,
        model,
        fetchFn,
        signal: deps.signal,
      });
      return validateGeneratedImage(image.mimeType, image.imageBase64);
    }
    case 'openrouter': {
      if (!env.openrouterBaseUrl) {
        throw new ProviderCallError(
          'capability_missing',
          400,
          'OPENROUTER_BASE_URL tidak valid. Provider OpenRouter dinonaktifkan fail-closed.',
          false
        );
      }
      if (!env.openrouterApiKey) {
        throw new ProviderCallError(
          'capability_missing',
          400,
          'OPENROUTER_API_KEY belum terkonfigurasi di server.',
          false
        );
      }
      return callOpenAiCompatibleKeyframe({
        providerLabel: 'OpenRouter',
        endpoint: `${env.openrouterBaseUrl}/chat/completions`,
        apiKey: env.openrouterApiKey,
        model,
        req,
        fetchFn,
        signal: deps.signal,
      });
    }
    case 'nous': {
      const { token } = await getNousAccessToken(fetchFn);
      return callOpenAiCompatibleKeyframe({
        providerLabel: 'Nous Portal',
        endpoint: `${NOUS_INFERENCE_BASE}/chat/completions`,
        apiKey: token,
        model,
        req,
        fetchFn,
        signal: deps.signal,
      });
    }
    case 'custom':
      throw new ProviderCallError(
        'capability_missing',
        400,
        'Provider Kustom belum mendukung pembuatan gambar (adapter-nya teks saja dan slot Gambar Kunci tidak punya Base URL). Ubah provider slot Gambar Kunci di Pengaturan Model.',
        false
      );
    case 'elevenlabs':
      throw new ProviderCallError(
        'capability_missing',
        400,
        'Provider ElevenLabs tidak membuat gambar. Ubah provider slot Gambar Kunci di Pengaturan Model ke Cloudflare, Gemini, atau Mock.',
        false
      );
  }
}

/**
 * Jalankan eksekutor gambar kunci. Model utama kosong memakai model cadangan
 * slot bila user mengisinya (ditandai usedFallbackModel); keduanya kosong =
 * belum diatur. Model cadangan juga dicoba sekali bila model utama gagal
 * retryable. Allowlist model server tetap mengikat provider nyata.
 */
export async function generateKeyframe(
  req: KeyframeGenerateRequest,
  deps: KeyframeExecutorDeps = {}
): Promise<Omit<KeyframeGenerateResponse, 'latencyMs'>> {
  const model = req.model.trim();
  const fallbackModel = (req.fallbackModel ?? '').trim();
  if (!model && !fallbackModel) {
    throw new ProviderCallError(
      'capability_missing',
      400,
      'Model slot Gambar Kunci belum diatur di Pengaturan Model. Isi model atau model cadangannya terlebih dahulu (tidak diganti default diam-diam).',
      false
    );
  }
  if (req.providerId !== 'mock' && req.providerId !== 'custom' && req.providerId !== 'elevenlabs') {
    for (const candidate of [model, fallbackModel].filter(Boolean)) {
      const policy = isModelAllowedByServer(req.providerId, candidate);
      if (!policy.allowed) {
        throw new ProviderCallError(
          'invalid_request',
          400,
          `Model gambar kunci "${candidate}" tidak termasuk dalam allowlist model ${req.providerId} di server (${policy.allowlist.join(', ')}).`,
          false
        );
      }
    }
  }

  const primaryModel = model || fallbackModel;
  try {
    const image = await callProviderKeyframe(req, primaryModel, deps);
    return {
      providerId: req.providerId,
      model: primaryModel,
      ...(!model ? { usedFallbackModel: true } : {}),
      isMock: req.providerId === 'mock',
      shotNo: req.shotNo,
      mimeType: image.mimeType,
      imageBase64: image.imageBase64,
    };
  } catch (err) {
    const canFallback =
      Boolean(model) &&
      Boolean(fallbackModel) &&
      fallbackModel !== model &&
      err instanceof ProviderCallError &&
      err.retryable;
    if (!canFallback) throw err;
    deps.onFallbackAttempt?.();
    const image = await callProviderKeyframe(req, fallbackModel, deps);
    return {
      providerId: req.providerId,
      model: fallbackModel,
      usedFallbackModel: true,
      isMock: req.providerId === 'mock',
      shotNo: req.shotNo,
      mimeType: image.mimeType,
      imageBase64: image.imageBase64,
    };
  }
}
