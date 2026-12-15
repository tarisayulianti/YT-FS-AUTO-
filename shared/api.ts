import { z } from 'zod';
import { MODEL_ID_REGEX } from './constants';
import {
  AgentIdSchema,
  AgentModelConfigSchema,
  AgentResultSchema,
  ChannelProfileSchema,
  KnowledgeBlockSchema,
  ProductionProviderIdSchema,
  ProviderIdSchema,
  RevisionFeedbackSchema,
  ServerProfilesPayloadSchema,
  StyleProfileSchema,
  TtsProviderIdSchema,
  type ProductionProviderId,
  type TtsProviderId,
} from './schemas';
import { ActorReferencePhotoPayloadSchema } from './production';
import { styleAnalystIn } from './agentInputs';
import {
  CUSTOM_BASE_URL_MAX_LENGTH,
  normalizeCustomBaseUrl,
} from './customProvider';

export const API_ERROR_CODES = [
  'unauthorized',
  'auth_locked',
  'invalid_request',
  'capability_missing',
  'payload_too_large',
  'rate_limited',
  'daily_cap',
  'provider_error',
  'output_invalid',
  'output_truncated',
  'timeout',
] as const;

export type ApiErrorCode = (typeof API_ERROR_CODES)[number];

export const ERROR_HTTP_STATUS: Record<ApiErrorCode, number> = {
  unauthorized: 401,
  auth_locked: 429,
  invalid_request: 400,
  capability_missing: 400,
  payload_too_large: 413,
  rate_limited: 429,
  daily_cap: 429,
  provider_error: 502,
  output_invalid: 502,
  output_truncated: 502,
  timeout: 504,
};

export interface ApiErrorBody {
  error: {
    code: ApiErrorCode;
    message: string;
    details?: string;
  };
}

export const AgentRunRequestSchema = z.object({
  agentId: AgentIdSchema,
  mode: z.enum(['default', 'audit']).optional(),
  input: z.unknown(),
  revisionFeedback: RevisionFeedbackSchema.optional(),
  profile: ChannelProfileSchema,
  styleProfile: StyleProfileSchema.optional(),
  knowledge: z.array(KnowledgeBlockSchema).max(32),
  config: AgentModelConfigSchema,
});
export type AgentRunRequest = z.infer<typeof AgentRunRequestSchema>;

export const AgentTestRequestSchema = z.object({
  agentId: AgentIdSchema,
  mode: z.enum(['default', 'audit']).optional(),
  profile: ChannelProfileSchema.optional(),
  knowledge: z.array(KnowledgeBlockSchema).max(32).optional(),
  config: AgentModelConfigSchema,
});
export type AgentTestRequest = z.infer<typeof AgentTestRequestSchema>;

export const ProviderTestRequestSchema = z.object({
  providerId: ProviderIdSchema,
  model: z
    .string()
    .min(1)
    .max(120)
    .regex(MODEL_ID_REGEX, 'ID model mengandung karakter tidak valid.'),
  /** Base URL Provider Kustom dari Pengaturan Model; server cek allowlist. */
  customBaseUrl: z
    .string()
    .max(CUSTOM_BASE_URL_MAX_LENGTH)
    .refine((v) => v.trim() === '' || normalizeCustomBaseUrl(v) !== null, {
      message: 'Base URL Provider Kustom tidak valid/aman.',
    })
    .transform((v) => normalizeCustomBaseUrl(v) ?? '')
    .optional(),
});
export type ProviderTestRequest = z.infer<typeof ProviderTestRequestSchema>;

export const StyleAnalyzeRequestSchema = z.object({
  reference: styleAnalystIn,
  profile: ChannelProfileSchema,
  knowledge: z.array(KnowledgeBlockSchema).max(32),
  config: AgentModelConfigSchema,
});
export type StyleAnalyzeRequest = z.infer<typeof StyleAnalyzeRequestSchema>;

export interface ProviderCapabilities {
  jsonSchema: boolean;
  jsonObject: boolean;
  search: boolean;
  video: boolean;
  image: boolean;
}

import type { ModelPolicyConfig } from './modelPolicy';
export type { ModelPolicyConfig } from './modelPolicy';

export type ConnectionSource = 'app' | 'server' | 'none' | 'mock' | 'disabled' | 'login';

export interface ProviderStatus {
  id: z.infer<typeof ProviderIdSchema>;
  /** Sumber koneksi: app (kunci user, bisa diputus) / server (env/vault) / none / mock. */
  connectionSource?: ConnectionSource;
  name: string;
  keyDetected: boolean;
  available: boolean;
  tested: boolean;
  /** Hasil Tes Koneksi terakhir di server ini; kosong = belum pernah dites. */
  lastTest?: {
    ok: boolean;
    model: string;
    at: string;
    message: string;
  };
  statusNote: string;
  capabilities: ProviderCapabilities;
  modelPolicy?: ModelPolicyConfig;
}

export interface ElevenLabsStatus {
  /** Hanya boolean: nilai kunci tidak pernah dikirim ke browser. */
  keyConfigured: boolean;
  connectionSource?: ConnectionSource;
  available: boolean;
  statusNote: string;
}

export interface ProvidersStatusResponse {
  providers: ProviderStatus[];
  dailyCallsUsed: number;
  dailyCallCap: number;
  nousOAuthEnabled?: boolean;
  elevenLabs?: ElevenLabsStatus;
}

/** Profil channel di server: GET/PUT /api/profiles. */
export const ProfilesRequestSchema = ServerProfilesPayloadSchema;
export type ProfilesRequest = z.infer<typeof ProfilesRequestSchema>;
export const ProfilesResponseSchema = ServerProfilesPayloadSchema.and(
  z.object({
    exists: z.boolean(),
    updatedAt: z.string().nullable(),
  })
);
export type ProfilesResponse = z.infer<typeof ProfilesResponseSchema>;

export interface ElevenLabsTestResponse {
  ok: boolean;
  keyConfigured: boolean;
  latencyMs: number;
  message: string;
}

export const ProviderConnectRequestSchema = z.object({
  apiKey: z.string().trim().min(8).max(512),
});
export type ProviderConnectRequest = z.infer<typeof ProviderConnectRequestSchema>;

export interface ProviderConnectResponse {
  ok: true;
  providerId: string;
  connectionSource: ConnectionSource;
  latencyMs: number;
  message: string;
}

export interface ProviderDisconnectResponse {
  ok: true;
  providerId: string;
  connectionSource: ConnectionSource;
  message: string;
}

export interface ProviderTestResponse {
  ok: boolean;
  providerId: z.infer<typeof ProviderIdSchema>;
  model: string;
  latencyMs: number;
  isMock: boolean;
  message: string;
}

export interface StyleAnalyzeResponse {
  profile: StyleProfile;
  result: z.infer<typeof AgentResultSchema>;
}

/** POST /api/style/analyze memulai job dan langsung membalas id (request pendek, aman tunnel). */
export interface StyleAnalyzeJobStartResponse {
  jobId: string;
  status: 'running';
  startedAt: string;
}

export interface StyleAnalyzeJobStatusResponse {
  jobId: string;
  status: 'running' | 'completed' | 'failed';
  startedAt: string;
  finishedAt?: string;
  /** Hasil sama persis seperti respons sinkron lama bila completed. */
  result?: StyleAnalyzeResponse;
  /** Error sama seperti respons sinkron lama bila failed. */
  error?: {
    code: ApiErrorCode;
    message: string;
    status: number;
  };
}

import type { StyleProfile } from './schemas';
export type AgentRunResponse = z.infer<typeof AgentResultSchema>;

export interface NousOAuthStatusResponse {
  connected: boolean;
  authMethod: 'oauth' | 'api_key' | 'none';
  expiresAt?: string;
  hasRefreshToken: boolean;
}

export interface NousDeviceStartResponse {
  flowId: string;
  userCode: string;
  verificationUri: string;
  verificationUriComplete: string;
  expiresIn: number;
  interval: number;
}

export const NousDevicePollRequestSchema = z.object({
  flowId: z.string().min(1),
});
export type NousDevicePollRequest = z.infer<typeof NousDevicePollRequestSchema>;

export interface NousDevicePollResponse {
  status: 'pending' | 'connected' | 'expired' | 'denied';
  interval?: number;
  message?: string;
  expiresAt?: string;
}

export interface ProviderModelItem {
  id: string;
  name?: string;
  isFree: boolean;
  ownedBy?: string;
  contextLength?: number;
  inputModalities?: string[];
  outputModalities?: string[];
  supportsStructuredOutput?: boolean;
  /** Dukungan pencarian web per model dari katalog; undefined = belum diketahui. */
  supportsWebSearch?: boolean;
  /** Model mikir dulu (reasoning) menurut katalog; undefined = belum diketahui. */
  reasoningMandatory?: boolean;
  reasoningDefaultEnabled?: boolean;
  supportedReasoningEfforts?: string[];
  promptPricePerMillion?: number;
  completionPricePerMillion?: number;
}

export interface ProviderModelsResponse {
  providerId: z.infer<typeof ProviderIdSchema>;
  fetchedAt: string;
  models: ProviderModelItem[];
}

export interface NousModelsResponse {
  providerId?: z.infer<typeof ProviderIdSchema>;
  fetchedAt?: string;
  models: ProviderModelItem[];
}

export const TtsGenerateRequestSchema = z
  .object({
    providerId: TtsProviderIdSchema,
    model: z
      .string()
      .trim()
      .max(120)
      .refine((v) => v === '' || MODEL_ID_REGEX.test(v), {
        message: 'ID model TTS mengandung karakter tidak valid.',
      })
      .default(''),
    text: z.string().trim().min(1, 'Teks narasi TTS tidak boleh kosong.').max(6000),
    voice: z.string().trim().max(64).optional(),
    instructions: z.string().trim().max(1500).optional(),
    format: z.enum(['mp3', 'wav']).default('mp3'),
  })
  .superRefine((val, ctx) => {
    if (val.providerId === 'openrouter' && !val.model.trim()) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['model'],
        message: 'Model TTS belum dikonfigurasi di Pengaturan Model.',
      });
    }
    if (val.providerId === 'elevenlabs' && !(val.voice ?? '').trim()) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['voice'],
        message: 'Voice ID ElevenLabs tidak boleh kosong.',
      });
    }
  });
export type TtsGenerateRequest = z.infer<typeof TtsGenerateRequestSchema>;

export interface TtsGenerateResponse {
  providerId: TtsProviderId;
  model: string;
  voice: string;
  format: 'mp3' | 'wav';
  mimeType: string;
  audioBase64: string;
  latencyMs: number;
}

export const ElevenLabsAudioRequestSchema = z.discriminatedUnion('kind', [
  z.object({
    kind: z.literal('dialogue'),
    lines: z.array(z.object({
      text: z.string().trim().min(1).max(1000),
      voiceId: z.string().trim().min(1).max(64),
      /**
       * Emosi baris dialog dari naskah/rencana. Endpoint text-to-dialogue
       * ElevenLabs yang dipakai tidak punya field emosi terpisah, jadi
       * server menyematkannya sebagai audio tag arahan "[emosi]" di depan
       * teks; kalimat dialog terucap tidak diubah.
       */
      emotion: z.string().trim().min(1).max(200).optional(),
    })).min(1).max(20),
    model: z.string().trim().max(120).optional(),
    /** Model cadangan slot (Pengaturan Model); dipakai server sekali bila model utama gagal retryable. */
    fallbackModel: z.string().trim().max(120).optional(),
  }),
  z.object({
    kind: z.literal('sound_effect'),
    prompt: z.string().trim().min(1).max(1000),
    durationSec: z.number().min(0.5).max(22).optional(),
    model: z.string().trim().max(120).optional(),
    fallbackModel: z.string().trim().max(120).optional(),
  }),
  z.object({
    kind: z.literal('music'),
    prompt: z.string().trim().min(1).max(2000),
    durationSec: z.number().min(10).max(60).default(30),
    model: z.string().trim().max(120).optional(),
    fallbackModel: z.string().trim().max(120).optional(),
  }),
]);
export type ElevenLabsAudioRequest = z.infer<typeof ElevenLabsAudioRequestSchema>;

/**
 * Eksekutor Gambar Kunci satu shot rencana produksi. Provider/model berasal
 * dari slot `keyframe` Pengaturan Model pilihan user (model boleh kosong di
 * skema agar server menolak jujur "belum diatur", bukan mengarang default).
 * Foto referensi aktor adalah payload base64 terbatas yang hanya hidup
 * selama request: tidak disimpan server, tidak masuk log/riwayat.
 */
export const KeyframeGenerateRequestSchema = z.object({
  providerId: ProductionProviderIdSchema,
  model: z
    .string()
    .trim()
    .max(120)
    .refine((v) => v === '' || MODEL_ID_REGEX.test(v), {
      message: 'ID model gambar kunci mengandung karakter tidak valid.',
    })
    .default(''),
  /** Model cadangan slot; dipakai server sekali bila model utama gagal retryable. */
  fallbackModel: z
    .string()
    .trim()
    .max(120)
    .refine((v) => v === '' || MODEL_ID_REGEX.test(v), {
      message: 'ID model cadangan gambar kunci mengandung karakter tidak valid.',
    })
    .optional(),
  shotNo: z.number().int().min(1).max(999),
  keyframePrompt: z.string().trim().min(1).max(2000),
  aspectRatio: z.enum(['9:16', '16:9', '1:1']),
  referencePhotos: z.array(ActorReferencePhotoPayloadSchema).max(4).default([]),
});
export type KeyframeGenerateRequest = z.infer<typeof KeyframeGenerateRequestSchema>;

export interface KeyframeGenerateResponse {
  providerId: ProductionProviderId;
  /** Model slot yang benar-benar dipakai. */
  model: string;
  usedFallbackModel?: boolean;
  /** True bila hasil simulasi Mock (berlabel di gambar dan UI). */
  isMock: boolean;
  shotNo: number;
  mimeType: 'image/png' | 'image/jpeg' | 'image/webp';
  imageBase64: string;
  latencyMs: number;
}

export interface ElevenLabsAudioResponse {
  kind: ElevenLabsAudioRequest['kind'];
  /** Model dari tab Pengaturan Model yang benar-benar dipakai ElevenLabs (bila ada). */
  model?: string;
  /** True bila audio dibuat model cadangan slot karena model utama gagal. */
  usedFallbackModel?: boolean;
  mimeType: 'audio/mpeg';
  audioBase64: string;
  latencyMs: number;
  alignment?: unknown;
  normalizedAlignment?: unknown;
}
