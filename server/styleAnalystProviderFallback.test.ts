import assert from 'node:assert/strict';
import test from 'node:test';
import { withRetryAndFallback } from './providers/retry';
import { ProviderCallError, type LLMProvider, type LLMRequest } from './providers/types';
import { validateConfig } from './validation';

const baseReq: LLMRequest = {
  system: 's',
  messages: [{ role: 'user', content: 'u' }],
  schemaId: 'styleAnalyst',
  jsonMode: 'json_schema',
  temperature: null,
  maxTokens: 1024,
  useSearch: false,
  timeoutMs: 5000,
  media: [{ type: 'youtube_url', ref: 'https://www.youtube.com/watch?v=dhYh-iGTz6Y' }],
};

function geminiProvider(generate: LLMProvider['generate']): LLMProvider {
  return {
    id: 'gemini',
    name: 'Google Gemini',
    capabilities: { jsonSchema: true, jsonObject: true, search: true, image: true, video: true },
    isAvailable: () => true,
    isTested: () => true,
    statusNote: () => 'tes',
    testConnection: async () => ({ latencyMs: 1, message: 'OK' }),
    generate,
  };
}

function styleConfig(patch: Record<string, unknown> = {}) {
  return {
    agentId: 'style_analyst',
    providerId: 'gemini',
    model: 'gemini-4-hydrogen',
    fallbackModels: [],
    autoFreeFallbackModel: '',
    temperature: null,
    maxTokens: 4096,
    timeoutMs: 120000,
    jsonMode: 'json_schema',
    useSearch: false,
    searchMode: 'two_step',
    ...patch,
  };
}

test('kasus user: config Gemini + cadangan lama OpenRouter dibersihkan, bukan dicoba', () => {
  const cfg = validateConfig(
    styleConfig({
      fallbackModels: ['google/gemma-4-31b-it:free'],
      autoFreeFallbackModel: 'nvidia/nemotron-3.5-lightning:free',
    }),
    geminiProvider(async () => ({ text: '{}' })),
    baseReq.media
  );
  assert.equal(cfg.providerId, 'gemini');
  assert.deepEqual(cfg.fallbackModels, []);
  assert.equal(cfg.autoFreeFallbackModel, '');
});

test('kasus user: config Gemini tanpa cadangan tetap utuh', () => {
  const cfg = validateConfig(
    styleConfig(),
    geminiProvider(async () => ({ text: '{}' })),
    baseReq.media
  );
  assert.equal(cfg.model, 'gemini-4-hydrogen');
  assert.deepEqual(cfg.fallbackModels, []);
});

test('Gemini sukses: cadangan lama tidak pernah dipanggil', async () => {
  const called: string[] = [];
  const provider = geminiProvider(async (_req, model) => {
    called.push(model);
    return { text: '{"ok":true}' };
  });
  const res = await withRetryAndFallback(
    provider,
    baseReq,
    'gemini-4-hydrogen',
    ['google/gemma-4-31b-it:free'],
    () => {},
    'nvidia/nemotron-3.5-lightning:free'
  );
  assert.equal(res.modelUsed, 'gemini-4-hydrogen');
  assert.deepEqual(called, ['gemini-4-hydrogen']);
});

test('Gemini gagal: error utama Gemini tampil, bukan error cadangan lama', async () => {
  const called: string[] = [];
  const provider = geminiProvider(async (_req, model) => {
    called.push(model);
    if (model === 'gemini-4-hydrogen') {
      throw new ProviderCallError('provider_error', 502, 'Gemini utama gagal sementara.', true, {
        errorKind: 'upstream_unavailable',
      });
    }
    throw new ProviderCallError(
      'capability_missing',
      400,
      'Provider "openrouter" belum aktif atau kunci API server belum tersedia.',
      false,
      { errorKind: 'provider_error' }
    );
  });
  await assert.rejects(
    () =>
      withRetryAndFallback(
        provider,
        baseReq,
        'gemini-4-hydrogen',
        ['google/gemma-4-31b-it:free'],
        () => {},
        'nvidia/nemotron-3.5-lightning:free'
      ),
    (err: unknown) =>
      err instanceof ProviderCallError && /Gemini utama gagal/.test(err.message)
  );
  assert.ok(!called.includes('google/gemma-4-31b-it:free'), `cadangan lama dipanggil: ${called}`);
  assert.ok(!called.includes('nvidia/nemotron-3.5-lightning:free'));
});

test('config lama OpenRouter/Nous diblokir jujur, tidak dipanggil', () => {
  for (const providerId of ['openrouter', 'nous']) {
    assert.throws(
      () =>
        validateConfig(
          styleConfig({ providerId, model: 'google/gemma-4-31b-it:free' }),
          undefined,
          baseReq.media
        ),
      /sudah dihapus.*Gemini, Claude \(login\), atau Mock/,
      `Config lama ${providerId} harus ditolak sebelum panggilan apa pun`
    );
  }
});
