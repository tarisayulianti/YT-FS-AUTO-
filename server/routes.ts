import express, { type Express, type Request, type Response } from 'express';
import {
  AgentRunRequestSchema,
  AgentTestRequestSchema,
  NousDevicePollRequestSchema,
  ProfilesRequestSchema,
  ProviderConnectRequestSchema,
  ProviderTestRequestSchema,
  StyleAnalyzeRequestSchema,
  ElevenLabsAudioRequestSchema,
  KeyframeGenerateRequestSchema,
  TtsGenerateRequestSchema,
  type ApiErrorBody,
  type ProviderConnectResponse,
  type ProviderDisconnectResponse,
  type ProviderTestResponse,
  type ProvidersStatusResponse,
  type ElevenLabsAudioResponse,
  type ElevenLabsTestResponse,
  type KeyframeGenerateResponse,
  type TtsGenerateResponse,
} from '../shared/api';
import { GEMINI_CONNECTION_TEST_TIMEOUT_MS } from '../shared/constants';
import type { ProviderId, TtsProviderId } from '../shared/schemas';
import { SAMPLE_INPUTS, SAMPLE_PROFILE_FOR_TEST } from '../shared/agentInputs';
import { schemaIdFor } from '../shared/agentRegistry';
import { runAgent } from './agentRunner';
import {
  consumeModelCall,
  DailyCapError,
  getDailyCallUsage,
  rateLimiter,
  storageRateLimiter,
  strictRateLimiter,
} from './auth';
import { extractSafeErrorLogMeta, logCall } from './logger';
import { getEnv, isLoopbackHost, isModelAllowedByServer } from './config';
import {
  disconnectNousOAuth,
  fetchNousModels,
  getNousOAuthStatus,
  pollNousDeviceFlow,
  startNousDeviceFlow,
} from './providers/nousAuth';
import {
  callOpenRouterTts,
  fetchOpenRouterModels,
  openrouterProvider,
} from './providers/openrouter';
import { callElevenLabsAudioWithFallback, callElevenLabsDialogue, callElevenLabsMusic, callElevenLabsSoundEffect, callElevenLabsTts, getElevenLabsStatus, testElevenLabsConnection } from './providers/elevenlabs';
import { getProvider, listStatus } from './providers/registry';
import { ProviderCallError, sanitizeErrorMessage } from './providers/types';
import { apiAccessGuard } from './accessControl';
import {
  cancelStyleAnalyzeJob,
  getStyleAnalyzeJob,
  startStyleAnalyzeJob,
} from './styleAnalyzeJobs';
import { generateKeyframe } from './keyframeExecutor';
import { AppApiError, validateConfig } from './validation';
import { createStorageRouter } from './storageRoutes';
import { isConnectableProviderId, setProviderDisabled } from './providerKeys';
import { connectProvider, disconnectProvider, reconnectProvider } from './providerConnection';
import {
  ProfileStoreError,
  readServerProfiles,
  writeServerProfiles,
} from './profileStore';

function bindRequestAbort(req: Request, res: Response): AbortController {
  const controller = new AbortController();
  const onClose = () => {
    if (!res.writableEnded) {
      controller.abort();
    }
  };
  req.on('aborted', onClose);
  res.on('close', onClose);
  return controller;
}

export function handleRouteError(res: Response, err: unknown): void {
  if (
    !(err instanceof AppApiError) &&
    !(err instanceof ProviderCallError) &&
    !(err instanceof DailyCapError)
  ) {
    const safeMsg = sanitizeErrorMessage(err);
    const errName = err instanceof Error ? err.name : typeof err;
    console.error(
      JSON.stringify({
        timestamp: new Date().toISOString(),
        level: 'error',
        scope: 'api_route',
        errorName: errName,
        errorMessage: safeMsg,
      })
    );
  }

  if (res.headersSent || res.writableEnded || res.destroyed) {
    return;
  }

  if (err instanceof AppApiError) {
    const body: ApiErrorBody = {
      error: {
        code: err.code,
        message: err.message,
      },
    };
    res.status(err.httpStatus).json(body);
    return;
  }

  if (err instanceof DailyCapError) {
    const body: ApiErrorBody = {
      error: {
        code: 'daily_cap',
        message: err.message,
      },
    };
    res.status(429).json(body);
    return;
  }

  if (err instanceof ProviderCallError) {
    const body: ApiErrorBody = {
      error: {
        code: err.code,
        message: err.message,
      },
    };
    res.status(err.httpStatus).json(body);
    return;
  }

  const body: ApiErrorBody = {
    error: {
      code: 'provider_error',
      message: 'Terjadi kesalahan internal pada server.',
    },
  };
  res.status(500).json(body);
}

const NOUS_DISABLED_MESSAGE =
  'Endpoint OAuth Nous dinonaktifkan saat HOST non-loopback (atur ENABLE_NOUS_OAUTH=true bila dilindungi gateway akses).';

export function isNousOAuthAllowed(env = getEnv()): boolean {
  return isLoopbackHost(env.host) || env.enableNousOAuth;
}

export function registerRoutes(app: Express): void {
  const api = express.Router();

  // Pastikan seluruh respons API tidak disimpan di cache proxy/browser
  api.use((_req, res, next) => {
    res.setHeader('Cache-Control', 'no-store');
    next();
  });

  // Penyimpanan persisten (kv/aset/backup): batas laju sendiri yang lebih
  // longgar, tetap di belakang penjaga akses yang sama.
  api.use('/storage', storageRateLimiter, apiAccessGuard, createStorageRouter(handleRouteError));

  // Urutan pemrosesan: Rate Limit -> Health -> Validasi -> Eksekusi
  api.use(rateLimiter);

  // Autentikasi token / cek Host & Origin (healthz dikecualikan di dalamnya).
  api.use(apiAccessGuard);

  api.get('/healthz', (_req: Request, res: Response) => {
    res.json({ ok: true });
  });

  // Profil channel di server: tidak hilang tiap alamat tunnel ganti.
  // localStorage browser hanya cache cadangan; konflik = server menang.
  api.get('/profiles', (_req: Request, res: Response) => {
    try {
      res.json(readServerProfiles());
    } catch (err) {
      handleRouteError(
        res,
        err instanceof ProfileStoreError
          ? new AppApiError('provider_error', 500, err.message)
          : err
      );
    }
  });

  api.put('/profiles', (req: Request, res: Response) => {
    try {
      const parsed = ProfilesRequestSchema.safeParse(req.body);
      if (!parsed.success) {
        throw new AppApiError(
          'invalid_request',
          400,
          `Profil channel tidak valid: ${parsed.error.issues
            .map((i) => `${i.path.join('.') || 'root'}: ${i.message}`)
            .join('; ')}`
        );
      }
      res.json(writeServerProfiles(parsed.data));
    } catch (err) {
      handleRouteError(
        res,
        err instanceof ProfileStoreError
          ? new AppApiError('provider_error', 500, err.message)
          : err
      );
    }
  });

  api.get('/providers/status', async (_req: Request, res: Response) => {
    const usage = getDailyCallUsage();
    const env = getEnv();
    const payload: ProvidersStatusResponse = {
      providers: await listStatus(),
      dailyCallsUsed: usage.used,
      dailyCallCap: usage.cap,
      nousOAuthEnabled: isNousOAuthAllowed(env),
      elevenLabs: getElevenLabsStatus(),
    };
    res.json(payload);
  });

  // Layar Koneksi: pasang kunci user (server-side saja) + langsung tes,
  // atau putuskan kunci dari app. Nilai kunci tidak pernah di response/log.
  api.post(
    '/providers/:providerId/connect',
    strictRateLimiter,
    async (req: Request, res: Response) => {
      try {
        const { providerId } = req.params;
        if (!isConnectableProviderId(providerId)) {
          throw new AppApiError(
            'invalid_request',
            400,
            'Provider ini tidak bisa dihubungkan dengan kunci dari app.'
          );
        }
        const parsed = ProviderConnectRequestSchema.safeParse(req.body);
        if (!parsed.success) {
          throw new AppApiError(
            'invalid_request',
            400,
            'Kunci API kosong atau terlalu pendek.'
          );
        }
        consumeModelCall();
        const result = await connectProvider(providerId, parsed.data.apiKey);
        logCall({
          agentId: 'provider_connect',
          providerId,
          status: 'ok',
          latencyMs: result.latencyMs,
        });
        const payload: ProviderConnectResponse = {
          ok: true,
          providerId,
          connectionSource: result.connectionSource,
          latencyMs: result.latencyMs,
          message: result.message,
        };
        res.json(payload);
      } catch (err) {
        handleRouteError(res, err);
      }
    }
  );

  api.post(
    '/providers/:providerId/disconnect',
    strictRateLimiter,
    (req: Request, res: Response) => {
      try {
        const { providerId } = req.params;
        if (!isConnectableProviderId(providerId)) {
          throw new AppApiError(
            'invalid_request',
            400,
            'Provider ini tidak bisa diputus dari app.'
          );
        }
        const result = disconnectProvider(providerId);
        const payload: ProviderDisconnectResponse = {
          ok: true,
          providerId,
          connectionSource: result.connectionSource,
          message: result.message,
        };
        res.json(payload);
      } catch (err) {
        handleRouteError(res, err);
      }
    }
  );

  // Sambungkan ulang koneksi server yang diputus dari app: hapus penanda
  // nonaktif + langsung tes. Kunci vault/env asli tidak pernah diubah.
  api.post(
    '/providers/:providerId/reconnect',
    strictRateLimiter,
    async (req: Request, res: Response) => {
      try {
        const { providerId } = req.params;
        if (!isConnectableProviderId(providerId)) {
          throw new AppApiError(
            'invalid_request',
            400,
            'Provider ini tidak bisa disambungkan ulang dari app.'
          );
        }
        consumeModelCall();
        const result = await reconnectProvider(providerId);
        logCall({
          agentId: 'provider_reconnect',
          providerId,
          status: 'ok',
          latencyMs: result.latencyMs,
        });
        const payload: ProviderConnectResponse = {
          ok: true,
          providerId,
          connectionSource: result.connectionSource,
          latencyMs: result.latencyMs,
          message: result.message,
        };
        res.json(payload);
      } catch (err) {
        handleRouteError(res, err);
      }
    }
  );

  api.post('/agent/run', async (req: Request, res: Response) => {
    const ac = bindRequestAbort(req, res);
    try {
      const parsed = AgentRunRequestSchema.safeParse(req.body);
      if (!parsed.success) {
        throw new AppApiError(
          'invalid_request',
          400,
          `Payload permintaan agent tidak valid: ${parsed.error.issues
            .map((i) => `${i.path.join('.') || 'root'}: ${i.message}`)
            .join('; ')}`
        );
      }
      const result = await runAgent(parsed.data, { signal: ac.signal });
      res.json(result);
    } catch (err) {
      handleRouteError(res, err);
    }
  });

  api.post('/agent/test', strictRateLimiter, async (req: Request, res: Response) => {
    const ac = bindRequestAbort(req, res);
    try {
      const parsed = AgentTestRequestSchema.safeParse(req.body);
      if (!parsed.success) {
        throw new AppApiError(
          'invalid_request',
          400,
          `Payload tes agent tidak valid: ${parsed.error.issues
            .map((i) => `${i.path.join('.') || 'root'}: ${i.message}`)
            .join('; ')}`
        );
      }

      const { agentId, mode, profile, knowledge, config } = parsed.data;
      const sId = schemaIdFor(agentId, mode);
      const sampleInput = SAMPLE_INPUTS[sId];

      const result = await runAgent(
        {
          agentId,
          mode,
          input: sampleInput,
          profile: profile ?? SAMPLE_PROFILE_FOR_TEST,
          knowledge: knowledge ?? [],
          config: {
            ...config,
            agentId,
          },
        },
        { signal: ac.signal }
      );
      res.json(result);
    } catch (err) {
      handleRouteError(res, err);
    }
  });

  api.post('/providers/test', strictRateLimiter, async (req: Request, res: Response) => {
    const start = Date.now();
    let providerIdForLog: ProviderId = 'mock';
    try {
      const parsed = ProviderTestRequestSchema.safeParse(req.body);
      if (!parsed.success) {
        throw new AppApiError(
          'invalid_request',
          400,
          'Payload tes koneksi provider harus berisi providerId dan nama model yang valid.'
        );
      }

      const { providerId, model, customBaseUrl } = parsed.data;
      providerIdForLog = providerId;
      const provider = getProvider(providerId);

      if (providerId === 'cloudflare') {
        // Cloudflare khusus gambar kunci, bukan agent teks: tes koneksinya
        // tidak lewat validasi config agent, cukup allowlist model gambar.
        const policy = isModelAllowedByServer(providerId, model);
        if (!policy.allowed) {
          throw new AppApiError(
            'invalid_request',
            400,
            `Model "${model}" tidak didukung Cloudflare di app ini (${policy.allowlist.join(', ')}).`
          );
        }
      } else {
        // Validasi allowlist dan ketersediaan kunci
        validateConfig(
          {
            agentId: 'orchestrator',
            providerId,
            model,
            fallbackModels: [],
            temperature: null,
            maxTokens: 1024,
            timeoutMs: GEMINI_CONNECTION_TEST_TIMEOUT_MS,
            jsonMode: 'prompt_only',
            useSearch: false,
            searchMode: 'single',
            customBaseUrl,
          },
          provider
        );
      }

      if (!provider) {
        throw new AppApiError('invalid_request', 400, 'Provider tidak ditemukan.');
      }

      consumeModelCall();
      const testRes = await provider.testConnection(model, { customBaseUrl });

      logCall({
        agentId: 'provider_test',
        providerId,
        status: 'ok',
        latencyMs: testRes.latencyMs,
      });

      const payload: ProviderTestResponse = {
        ok: true,
        providerId,
        model,
        latencyMs: testRes.latencyMs,
        isMock: providerId === 'mock',
        message: testRes.message,
      };
      res.json(payload);
    } catch (err) {
      logCall({
        agentId: 'provider_test',
        providerId: providerIdForLog,
        status: 'error',
        latencyMs: Date.now() - start,
        ...extractSafeErrorLogMeta(err),
      });
      handleRouteError(res, err);
    }
  });

  api.use('/oauth/nous', (_req: Request, res: Response, next) => {
    if (!isNousOAuthAllowed()) {
      const payload: ApiErrorBody = {
        error: {
          code: 'invalid_request',
          message: NOUS_DISABLED_MESSAGE,
        },
      };
      res.status(404).json(payload);
      return;
    }
    next();
  });

  api.get('/oauth/nous/status', (_req: Request, res: Response) => {
    res.json(getNousOAuthStatus());
  });

  api.post('/oauth/nous/device/start', strictRateLimiter, async (_req: Request, res: Response) => {
    try {
      const started = await startNousDeviceFlow();
      res.json(started);
    } catch (err) {
      handleRouteError(res, err);
    }
  });

  api.post('/oauth/nous/device/poll', strictRateLimiter, async (req: Request, res: Response) => {
    try {
      const parsed = NousDevicePollRequestSchema.safeParse(req.body);
      if (!parsed.success) {
        throw new AppApiError(
          'invalid_request',
          400,
          'Payload polling OAuth Nous harus menyertakan flowId yang valid.'
        );
      }
      const polled = await pollNousDeviceFlow(parsed.data.flowId);
      res.json(polled);
    } catch (err) {
      handleRouteError(res, err);
    }
  });

  api.post('/oauth/nous/disconnect', strictRateLimiter, (_req: Request, res: Response) => {
    res.json(disconnectNousOAuth());
  });

  api.get('/oauth/nous/models', strictRateLimiter, async (_req: Request, res: Response) => {
    try {
      const list = await fetchNousModels();
      res.json(list);
    } catch (err) {
      handleRouteError(res, err);
    }
  });

  api.get('/providers/:providerId/models', strictRateLimiter, async (req: Request, res: Response) => {
    try {
      const { providerId } = req.params;
      if (providerId === 'nous') {
        if (!isNousOAuthAllowed()) {
          throw new AppApiError('invalid_request', 404, NOUS_DISABLED_MESSAGE);
        }
        res.json(await fetchNousModels());
        return;
      }
      if (providerId === 'openrouter') {
        res.json(await fetchOpenRouterModels());
        return;
      }
      throw new AppApiError(
        'invalid_request',
        400,
        'Daftar model dinamis saat ini tersedia untuk provider OpenRouter dan Nous Portal.'
      );
    } catch (err) {
      handleRouteError(res, err);
    }
  });

  // Analisis gaya async: POST memulai job dan langsung membalas id,
  // UI polling GET status. Request HTTP pendek, tunnel tidak 504
  // walau analisis Gemini video berjalan beberapa menit.
  api.post('/style/analyze', async (req: Request, res: Response) => {
    try {
      const parsed = StyleAnalyzeRequestSchema.safeParse(req.body);
      if (!parsed.success) {
        throw new AppApiError(
          'invalid_request',
          400,
          `Payload analisis gaya tidak valid: ${parsed.error.issues
            .map((i) => `${i.path.join('.') || 'root'}: ${i.message}`)
            .join('; ')}`
        );
      }
      res.status(202).json(startStyleAnalyzeJob(parsed.data));
    } catch (err) {
      handleRouteError(res, err);
    }
  });

  api.get('/style/analyze/jobs/:jobId', (req: Request, res: Response) => {
    const job = getStyleAnalyzeJob(req.params.jobId);
    if (!job) {
      handleRouteError(
        res,
        new AppApiError(
          'invalid_request',
          404,
          'Job analisis gaya tidak ditemukan atau sudah kedaluwarsa. Jalankan ulang analisis gaya.'
        )
      );
      return;
    }
    res.json(job);
  });

  api.delete('/style/analyze/jobs/:jobId', (req: Request, res: Response) => {
    res.json({ ok: true, cancelled: cancelStyleAnalyzeJob(req.params.jobId) });
  });

  api.post('/tts/generate', strictRateLimiter, async (req: Request, res: Response) => {
    const ac = bindRequestAbort(req, res);
    const start = Date.now();
    let providerIdForLog: TtsProviderId = 'openrouter';
    try {
      const parsed = TtsGenerateRequestSchema.safeParse(req.body);
      if (!parsed.success) {
        throw new AppApiError(
          'invalid_request',
          400,
          `Payload TTS tidak valid: ${parsed.error.issues
            .map((i) => `${i.path.join('.') || 'root'}: ${i.message}`)
            .join('; ')}`
        );
      }

      const { providerId, model, text, voice, instructions, format } = parsed.data;
      providerIdForLog = providerId;

      if (providerId === 'elevenlabs') {
        if (!getEnv().elevenlabsApiKey) {
          throw new AppApiError(
            'capability_missing',
            400,
            'ELEVENLABS_API_KEY belum terkonfigurasi di environment server.'
          );
        }

        consumeModelCall();

        const ttsResult = await callElevenLabsTts({
          model,
          text,
          voice: voice ?? '',
          signal: ac.signal,
        });

        logCall({
          agentId: 'tts',
          providerId: 'elevenlabs',
          status: 'ok',
          latencyMs: ttsResult.latencyMs,
        });

        const responseBody: TtsGenerateResponse = {
          providerId: 'elevenlabs',
          model: ttsResult.model,
          voice: ttsResult.voice,
          format: ttsResult.format,
          mimeType: ttsResult.mimeType,
          audioBase64: ttsResult.audioBase64,
          latencyMs: ttsResult.latencyMs,
        };
        res.json(responseBody);
        return;
      }

      if (providerId !== 'openrouter') {
        throw new AppApiError(
          'capability_missing',
          400,
          `Pembuatan suara narasi TTS di server mendukung OpenRouter atau ElevenLabs (diterima: "${providerId}"). Atur di Pengaturan Model.`
        );
      }

      if (!openrouterProvider.isAvailable()) {
        throw new AppApiError(
          'capability_missing',
          400,
          'Provider OpenRouter belum tersedia karena OPENROUTER_API_KEY belum terkonfigurasi di environment server.'
        );
      }

      const policyCheck = isModelAllowedByServer('openrouter', model);
      if (!policyCheck.allowed) {
        throw new AppApiError(
          'invalid_request',
          400,
          `Model TTS "${model}" tidak termasuk dalam allowlist model OpenRouter di server (${policyCheck.allowlist.join(', ')}).`
        );
      }

      const resolvedVoice = voice?.trim() || 'alloy';
      consumeModelCall();

      const ttsResult = await callOpenRouterTts({
        model,
        text,
        voice: resolvedVoice,
        instructions,
        format,
        signal: ac.signal,
      });

      logCall({
        agentId: 'tts',
        providerId: 'openrouter',
        status: 'ok',
        latencyMs: ttsResult.latencyMs,
      });

      const responseBody: TtsGenerateResponse = {
        providerId: 'openrouter',
        model,
        voice: resolvedVoice,
        format: ttsResult.format,
        mimeType: ttsResult.mimeType,
        audioBase64: ttsResult.audioBase64,
        latencyMs: ttsResult.latencyMs,
      };
      res.json(responseBody);
    } catch (err) {
      logCall({
        agentId: 'tts',
        providerId: providerIdForLog,
        status: 'error',
        latencyMs: Date.now() - start,
        ...extractSafeErrorLogMeta(err),
      });
      handleRouteError(res, err);
    }
  });

  api.post('/elevenlabs/test', strictRateLimiter, async (req: Request, res: Response) => {
    const ac = bindRequestAbort(req, res);
    const start = Date.now();
    try {
      if (!getEnv().elevenlabsApiKey) {
        throw new AppApiError(
          'capability_missing',
          400,
          'ELEVENLABS_API_KEY belum terkonfigurasi di environment server.'
        );
      }
      consumeModelCall();
      const testRes = await testElevenLabsConnection(fetch, ac.signal);
      logCall({
        agentId: 'provider_test',
        providerId: 'elevenlabs',
        status: 'ok',
        latencyMs: testRes.latencyMs,
      });
      const payload: ElevenLabsTestResponse = {
        ok: true,
        keyConfigured: true,
        latencyMs: testRes.latencyMs,
        message: testRes.message,
      };
      res.json(payload);
    } catch (err) {
      logCall({
        agentId: 'provider_test',
        providerId: 'elevenlabs',
        status: 'error',
        latencyMs: Date.now() - start,
        ...extractSafeErrorLogMeta(err),
      });
      handleRouteError(res, err);
    }
  });

  api.post('/elevenlabs/audio', strictRateLimiter, async (req: Request, res: Response) => {
    const ac = bindRequestAbort(req, res);
    try {
      const parsed = ElevenLabsAudioRequestSchema.safeParse(req.body);
      if (!parsed.success) throw new AppApiError('invalid_request', 400, `Payload ElevenLabs tidak valid: ${parsed.error.issues.map((i) => `${i.path.join('.') || 'root'}: ${i.message}`).join('; ')}`);
      if (!getEnv().elevenlabsApiKey) throw new AppApiError('capability_missing', 400, 'ELEVENLABS_API_KEY belum terkonfigurasi di environment server.');
      consumeModelCall();
      const data = parsed.data;
      // Model cadangan slot dicoba sekali hanya bila model utama gagal
      // retryable; panggilan cadangan ikut dihitung kuota harian.
      const { result, modelUsed, usedFallbackModel } = await callElevenLabsAudioWithFallback(
        data.model,
        data.fallbackModel,
        (model) =>
          data.kind === 'dialogue'
            ? callElevenLabsDialogue(data.lines, model, ac.signal)
            : data.kind === 'sound_effect'
              ? callElevenLabsSoundEffect(data.prompt, data.durationSec, ac.signal, undefined, model)
              : callElevenLabsMusic(data.prompt, data.durationSec, ac.signal, undefined, model),
        () => consumeModelCall()
      );
      const body: ElevenLabsAudioResponse = {
        kind: data.kind,
        ...(modelUsed ? { model: modelUsed } : {}),
        ...(usedFallbackModel ? { usedFallbackModel: true } : {}),
        ...result,
      };
      res.json(body);
    } catch (err) {
      handleRouteError(res, err);
    }
  });

  api.post('/keyframe/generate', strictRateLimiter, async (req: Request, res: Response) => {
    const ac = bindRequestAbort(req, res);
    const start = Date.now();
    let providerIdForLog: KeyframeGenerateResponse['providerId'] = 'mock';
    try {
      const parsed = KeyframeGenerateRequestSchema.safeParse(req.body);
      if (!parsed.success) {
        throw new AppApiError(
          'invalid_request',
          400,
          `Payload gambar kunci tidak valid: ${parsed.error.issues
            .map((i) => `${i.path.join('.') || 'root'}: ${i.message}`)
            .join('; ')}`
        );
      }
      providerIdForLog = parsed.data.providerId;
      consumeModelCall();
      const result = await generateKeyframe(parsed.data, {
        signal: ac.signal,
        onFallbackAttempt: () => consumeModelCall(),
      });
      const latencyMs = Date.now() - start;
      // Log metadata saja: prompt dan foto referensi tidak pernah dicatat.
      logCall({
        agentId: 'keyframe',
        providerId: result.providerId,
        status: 'ok',
        latencyMs,
      });
      const body: KeyframeGenerateResponse = { ...result, latencyMs };
      res.json(body);
    } catch (err) {
      logCall({
        agentId: 'keyframe',
        providerId: providerIdForLog,
        status: 'error',
        latencyMs: Date.now() - start,
        ...extractSafeErrorLogMeta(err),
      });
      handleRouteError(res, err);
    }
  });

  // Endpoint /api/* tak dikenal selalu mengembalikan 404 JSON (tidak jatuh ke SPA HTML)
  api.use((req: Request, res: Response) => {
    const payload: ApiErrorBody = {
      error: {
        code: 'invalid_request',
        message: `Endpoint ${req.method} /api${req.path} tidak ditemukan di server ini. Muat ulang aplikasi dari link terbaru (versi client mungkin basi).`,
      },
    };
    res.status(404).json(payload);
  });

  app.use('/api', api);
}
