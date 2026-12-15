import test from 'node:test';
import assert from 'node:assert/strict';
import {
  createDefaultProductionModelConfigs,
  DEFAULT_OPENROUTER_TTS_MODEL,
  DEFAULT_TTS_CONFIG,
  mergeProductionModelConfigs,
  productionConfigsForPreset,
  ttsConfigForPreset,
} from './defaults';
import { buildElevenLabsAudioRequest } from './elevenLabsAudioRequest';
import { evaluateModelPolicy } from './modelPolicy';
import type { ProductionPlan } from './production';
import { ProductionModelConfigSchema } from './schemas';
import { appReducer, buildDefaultState } from '../src/state/store';
import { exportAll, importAll } from '../src/state/persistence';
import { extractPersistedSnapshot } from '../src/state/store';
import { withRetryAndFallback } from '../server/providers/retry';
import { ProviderCallError, type LLMProvider, type LLMRequest } from '../server/providers/types';
import { validateElevenLabsModelId } from '../server/providers/elevenlabs';

function makePlan(dialogueLines: number, actorVoiceId?: string): ProductionPlan {
  const perShot = Math.ceil(dialogueLines / 3);
  let remaining = dialogueLines;
  const shots = [1, 2, 3].map((shotNo) => {
    const count = Math.max(0, Math.min(perShot, remaining));
    remaining -= count;
    return {
      shotNo,
      actorIds: ['aktor-1'],
      location: 'Kafe',
      emotion: 'gugup',
      action: 'menatap ponsel',
      camera: 'close-up',
      keyframePrompt: 'pria di kafe',
      imageToVideoPrompt: 'kamera mendekat',
      dialogue: Array.from({ length: count }, (_, i) => ({
        actorId: 'aktor-1',
        text: `Baris ${shotNo}-${i}`,
        emotion: 'pelan',
      })),
      soundEffects: ['notifikasi ponsel'],
      musicDirection: 'piano lembut',
      subtitleText: 'Halo',
      transition: 'cut' as const,
      durationSec: 15,
    };
  });
  return {
    title: 'Chat Terakhir',
    genre: 'percintaan',
    aspectRatio: '9:16',
    targetDurationSec: 45,
    actors: [
      {
        id: 'aktor-1',
        characterName: 'Yonk',
        appearance: 'pria Indonesia',
        wardrobe: 'kaos hitam',
        ...(actorVoiceId ? { voiceId: actorVoiceId } : {}),
        referencePhotos: [{ assetId: 'foto-1', role: 'primary' as const }],
        consentConfirmed: true as const,
      },
    ],
    shots,
    editor: { engine: 'ffmpeg', subtitleStyle: 'besar', pacing: 'cepat' },
    audio: {
      provider: 'elevenlabs',
      dialogue: true,
      soundEffects: true,
      music: true,
      wordTimestamps: true,
    },
  };
}

const audioSlot = () =>
  createDefaultProductionModelConfigs().find((c) => c.slotId === 'elevenlabs_dialogue')!;

test('Tahap 1: slot produksi default lengkap, merge data lama, dan skema menolak provider asing', () => {
  const defaults = createDefaultProductionModelConfigs();
  assert.deepEqual(
    defaults.map((c) => c.slotId),
    ['keyframe', 'image_to_video', 'elevenlabs_dialogue', 'elevenlabs_sfx', 'elevenlabs_music']
  );
  // Gambar kunci terisi model gambar terverifikasi (audit 11 Des 2026);
  // image-to-video tetap jujur kosong (eksekutor belum ada), slot
  // dialog/SFX/musik ElevenLabs terisi saran terlihat masing-masing.
  assert.equal(defaults[0].providerId, 'gemini');
  assert.equal(defaults[0].model, 'gemini-3.1-flash-lite-image');
  assert.equal(defaults[1].model, '');
  for (const slot of defaults.slice(2)) {
    assert.equal(slot.providerId, 'elevenlabs');
    assert.ok(slot.model.length > 0);
  }

  const merged = mergeProductionModelConfigs([
    { slotId: 'keyframe', providerId: 'gemini', model: 'model-gambar-user', fallbackModel: '' },
  ]);
  assert.equal(merged[0].model, 'model-gambar-user');
  assert.equal(merged.length, 5);

  assert.equal(
    ProductionModelConfigSchema.safeParse({
      slotId: 'keyframe',
      providerId: 'provider-asing',
      model: 'x',
      fallbackModel: '',
    }).success,
    false
  );
});

test('Tahap 1: preset Semua OpenRouter mengisi TTS + slot gambar, Semua Mock mengatur semua slot, model user dipertahankan', () => {
  // TTS kosong -> diisi model valid yang bisa diganti; model pilihan user dipertahankan.
  assert.equal(ttsConfigForPreset(DEFAULT_TTS_CONFIG, 'all_openrouter').model, DEFAULT_OPENROUTER_TTS_MODEL);
  assert.equal(
    ttsConfigForPreset({ ...DEFAULT_TTS_CONFIG, model: 'vendor/tts-user' }, 'all_openrouter').model,
    'vendor/tts-user'
  );
  assert.equal(
    ttsConfigForPreset(
      { providerId: 'elevenlabs', model: 'eleven_v4', voice: 'voice123', format: 'mp3' },
      'all_openrouter'
    ).model,
    DEFAULT_OPENROUTER_TTS_MODEL
  );

  const state = buildDefaultState();
  const openRouterState = appReducer(state, { type: 'APPLY_MODEL_PRESET', preset: 'all_openrouter' });
  assert.equal(openRouterState.ttsConfig?.providerId, 'openrouter');
  assert.equal(openRouterState.ttsConfig?.model, DEFAULT_OPENROUTER_TTS_MODEL);
  assert.ok(openRouterState.modelConfigs.every((c) => c.providerId === 'openrouter'));
  assert.ok(
    openRouterState.productionModelConfigs
      ?.filter((c) => c.slotId === 'keyframe' || c.slotId === 'image_to_video')
      .every((c) => c.providerId === 'openrouter')
  );
  // Slot dialog/SFX/musik ElevenLabs tidak disentuh preset agent.
  for (const slotId of ['elevenlabs_dialogue', 'elevenlabs_sfx', 'elevenlabs_music'] as const) {
    assert.equal(
      openRouterState.productionModelConfigs?.find((c) => c.slotId === slotId)?.providerId,
      'elevenlabs'
    );
  }

  const mockState = appReducer(openRouterState, { type: 'APPLY_MODEL_PRESET', preset: 'all_mock' });
  assert.ok(mockState.productionModelConfigs?.every((c) => c.providerId === 'mock'));
  assert.equal(mockState.ttsConfig?.providerId, 'mock');
  // Model TTS tersimpan tidak hilang saat mock.
  assert.equal(mockState.ttsConfig?.model, DEFAULT_OPENROUTER_TTS_MODEL);

  const prod = productionConfigsForPreset(
    [{ slotId: 'keyframe', providerId: 'openrouter', model: 'gambar-user', fallbackModel: '' }],
    'all_openrouter'
  );
  assert.equal(prod[0].model, 'gambar-user');
});

test('Tahap 1: slot produksi ikut ekspor/impor dan update reducer', () => {
  let state = buildDefaultState();
  state = appReducer(state, {
    type: 'UPDATE_PRODUCTION_MODEL_CONFIG',
    slotId: 'image_to_video',
    patch: { providerId: 'gemini', model: 'video-model-user' },
  });
  assert.equal(
    state.productionModelConfigs?.find((c) => c.slotId === 'image_to_video')?.model,
    'video-model-user'
  );

  const exported = exportAll(extractPersistedSnapshot(state));
  assert.equal(
    exported.productionModelConfigs?.find((c) => c.slotId === 'image_to_video')?.model,
    'video-model-user'
  );
  const imported = importAll(JSON.stringify(exported));
  assert.equal(imported.ok, true);
  if (imported.ok) {
    const restored = appReducer(buildDefaultState(), { type: 'IMPORT_ALL', file: imported.file });
    assert.equal(
      restored.productionModelConfigs?.find((c) => c.slotId === 'image_to_video')?.model,
      'video-model-user'
    );
  }
});

test('Tahap 1: pre-check ElevenLabs — model slot, maks 20 dialog, Voice ID fallback TTS, panjang prompt', () => {
  const plan = makePlan(3, 'voiceAktor123');
  const ok = buildElevenLabsAudioRequest({
    plan,
    kind: 'dialogue',
    audioConfig: { ...audioSlot(), model: 'eleven_model_user' },
    ttsConfig: DEFAULT_TTS_CONFIG,
  });
  assert.equal(ok.ok, true);
  if (ok.ok && ok.request.kind === 'dialogue') {
    assert.equal(ok.request.model, 'eleven_model_user');
    assert.equal(ok.request.lines[0].voiceId, 'voiceAktor123');
  }

  // Aktor tanpa Voice ID -> fallback Voice ID config TTS ElevenLabs.
  const fallback = buildElevenLabsAudioRequest({
    plan: makePlan(2),
    kind: 'dialogue',
    audioConfig: audioSlot(),
    ttsConfig: { providerId: 'elevenlabs', model: 'eleven_v4', voice: 'voiceFallback123', format: 'mp3' },
  });
  assert.equal(fallback.ok, true);
  if (fallback.ok && fallback.request.kind === 'dialogue') {
    assert.equal(fallback.request.lines[0].voiceId, 'voiceFallback123');
  }

  // Tanpa Voice ID aktor & TTS bukan ElevenLabs -> blokir sebelum request.
  const missing = buildElevenLabsAudioRequest({
    plan: makePlan(2),
    kind: 'dialogue',
    audioConfig: audioSlot(),
    ttsConfig: DEFAULT_TTS_CONFIG,
  });
  assert.equal(missing.ok, false);
  if (!missing.ok) assert.match(missing.error, /Voice ID belum ada/);

  // 21 baris -> blokir; tepat 20 lolos.
  const tooMany = buildElevenLabsAudioRequest({
    plan: makePlan(21, 'voiceAktor123'),
    kind: 'dialogue',
    audioConfig: audioSlot(),
    ttsConfig: DEFAULT_TTS_CONFIG,
  });
  assert.equal(tooMany.ok, false);
  if (!tooMany.ok) assert.match(tooMany.error, /21 baris.*batas 20/);
  assert.equal(
    buildElevenLabsAudioRequest({
      plan: makePlan(20, 'voiceAktor123'),
      kind: 'dialogue',
      audioConfig: audioSlot(),
      ttsConfig: DEFAULT_TTS_CONFIG,
    }).ok,
    true
  );

  // Model slot kosong / provider mock -> blokir jujur.
  assert.equal(
    buildElevenLabsAudioRequest({
      plan,
      kind: 'music',
      audioConfig: { ...audioSlot(), model: '' },
      ttsConfig: DEFAULT_TTS_CONFIG,
    }).ok,
    false
  );
  assert.equal(
    buildElevenLabsAudioRequest({
      plan,
      kind: 'music',
      audioConfig: { ...audioSlot(), providerId: 'mock' },
      ttsConfig: DEFAULT_TTS_CONFIG,
    }).ok,
    false
  );

  // Prompt SFX kepanjangan -> blokir, tidak dipotong diam-diam.
  const longPlan = makePlan(1, 'voiceAktor123');
  longPlan.shots[0].soundEffects = ['x'.repeat(1001)];
  const longSfx = buildElevenLabsAudioRequest({
    plan: longPlan,
    kind: 'sound_effect',
    audioConfig: audioSlot(),
    ttsConfig: DEFAULT_TTS_CONFIG,
  });
  assert.equal(longSfx.ok, false);
  if (!longSfx.ok) assert.match(longSfx.error, /Prompt SFX/);
});

test('Tahap 1: policy — allowlist kosong menerima model berbayar, allowlist eksplisit mengikat, format tetap divalidasi', () => {
  const open = { restricted: false, explicit: false, allowlist: [], allowFreeModels: true };
  assert.equal(evaluateModelPolicy(open, 'openrouter', 'anthropic/claude-berbayar').allowed, true);
  assert.equal(evaluateModelPolicy(open, 'openrouter', 'model tidak sah!').allowed, false);
  assert.equal(evaluateModelPolicy(open, 'openrouter', '').allowed, false);

  const explicit = {
    restricted: true,
    explicit: true,
    allowlist: ['vendor/diizinkan'],
    allowFreeModels: false,
  };
  assert.equal(evaluateModelPolicy(explicit, 'openrouter', 'vendor/diizinkan').allowed, true);
  assert.equal(evaluateModelPolicy(explicit, 'openrouter', 'vendor/lain:free').allowed, false);
});

test('Tahap 1: ElevenLabs tanpa allowlist hardcode — model kustom valid diterima, kosong ditolak', () => {
  assert.equal(validateElevenLabsModelId('eleven_model_baru_user'), 'eleven_model_baru_user');
  assert.throws(() => validateElevenLabsModelId(''), /belum diatur di Pengaturan Model/);
  assert.throws(() => validateElevenLabsModelId('model tidak sah!'), /tidak valid/);
});

test('Tahap 1: fallback 402 kosong = model tidak diganti diam-diam', async () => {
  const req: LLMRequest = {
    system: 'sys',
    messages: [{ role: 'user', content: 'hi' }],
    jsonMode: 'json_object',
    maxTokens: 256,
    temperature: 0.2,
    timeoutMs: 5000,
    useSearch: false,
    schemaId: 'researcher',
  };
  const called: string[] = [];
  const provider: LLMProvider = {
    id: 'openrouter',
    name: 'OpenRouter',
    capabilities: { jsonSchema: true, jsonObject: true, search: false, video: false, image: true },
    isAvailable: () => true,
    isTested: () => true,
    statusNote: () => 'ok',
    testConnection: async () => ({ ok: true, message: 'ok', latencyMs: 1 }),
    generate: async (_req, model) => {
      called.push(model);
      throw new ProviderCallError('provider_error', 502, '402', false, {
        errorKind: 'insufficient_balance',
        upstreamStatus: 402,
      });
    },
  };
  await assert.rejects(() => withRetryAndFallback(provider, req, 'paid/model-x', [], () => {}, ''));
  assert.deepEqual(called, ['paid/model-x']);
});
