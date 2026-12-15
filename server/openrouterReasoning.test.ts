import test from 'node:test';
import assert from 'node:assert/strict';
import { clearCatalogFreeModelsForTests, recordCatalogModelReasoning } from './config';
import {
  clearOpenRouterTestForTests,
  fetchOpenRouterModels,
  isLikelyReasoningModel,
  openrouterProvider,
  resolveOpenRouterReasoningEffort,
} from './providers/openrouter';
import { withRetryAndFallback } from './providers/retry';
import type { LLMProvider, LLMRequest } from './providers/types';

const baseReq: LLMRequest = {
  system: 'sys',
  messages: [{ role: 'user', content: 'hi' }],
  schemaId: 'orchestrator',
  jsonMode: 'prompt_only',
  temperature: null,
  maxTokens: 1024,
  useSearch: false,
  timeoutMs: 5000,
};

test('reasoning: muse-ember terdeteksi dari nama dan dari katalog', async () => {
  clearCatalogFreeModelsForTests();
  assert.equal(isLikelyReasoningModel('meta/muse-ember-1.1:free'), true);
  assert.equal(resolveOpenRouterReasoningEffort('meta/muse-ember-1.1:free'), 'low');
  assert.equal(resolveOpenRouterReasoningEffort('openai/gpt-4.1-mini'), undefined);

  // Katalog: mandatory dengan supported_efforts tanpa low -> minimal.
  recordCatalogModelReasoning('openrouter', [
    ['x/wajib', { mandatory: true, defaultEnabled: true, supportedEfforts: ['minimal', 'high'] }],
    ['x/mati', { mandatory: false, defaultEnabled: false, supportedEfforts: ['low'] }],
    ['x/nyala', { mandatory: false, defaultEnabled: true, supportedEfforts: ['none', 'low'] }],
  ]);
  assert.equal(resolveOpenRouterReasoningEffort('x/wajib'), 'minimal');
  assert.equal(resolveOpenRouterReasoningEffort('x/mati'), undefined);
  assert.equal(resolveOpenRouterReasoningEffort('x/nyala'), 'none');
  clearCatalogFreeModelsForTests();
});

test('reasoning: katalog OpenRouter memuat info reasoning per model', async () => {
  const prevKey = process.env.OPENROUTER_API_KEY;
  process.env.OPENROUTER_API_KEY = 'test-or-key';
  try {
    const stubFetch = (async () =>
      new Response(
        JSON.stringify({
          data: [
            {
              id: 'meta/muse-ember-1.1:free',
              name: 'Muse Ember 1.1 (free)',
              supported_parameters: ['reasoning', 'reasoning_effort'],
              reasoning: {
                mandatory: true,
                supported_efforts: ['max', 'low', 'minimal'],
                default_effort: 'max',
              },
              pricing: { prompt: '0', completion: '0' },
              architecture: { input_modalities: ['text'], output_modalities: ['text'] },
            },
          ],
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      )) as typeof fetch;
    const res = await fetchOpenRouterModels(stubFetch);
    assert.equal(res.models[0].reasoningMandatory, true);
    assert.deepEqual(res.models[0].supportedReasoningEfforts, ['max', 'low', 'minimal']);
    assert.equal(resolveOpenRouterReasoningEffort('meta/muse-ember-1.1:free'), 'low');
  } finally {
    if (prevKey === undefined) delete process.env.OPENROUTER_API_KEY;
    else process.env.OPENROUTER_API_KEY = prevKey;
    clearCatalogFreeModelsForTests();
  }
});

test('retry: jawaban kosong dicoba ulang sekali dengan token lebih besar lalu berhasil', async () => {
  let calls = 0;
  const seenMaxTokens: number[] = [];
  const provider: LLMProvider = {
    id: 'openrouter',
    name: 'OpenRouter',
    capabilities: { jsonSchema: true, jsonObject: true, search: true, video: false, image: true },
    isAvailable: () => true,
    isTested: () => false,
    statusNote: () => 'ok',
    testConnection: async () => ({ latencyMs: 1, message: 'ok' }),
    async generate(req) {
      calls += 1;
      seenMaxTokens.push(req.maxTokens);
      if (calls === 1) return { text: '', truncated: true };
      return { text: '{"ok":true}' };
    },
  };
  const res = await withRetryAndFallback(provider, baseReq, 'meta/muse-ember-1.1:free', [], () => {});
  assert.equal(calls, 2);
  assert.ok(seenMaxTokens[1] > seenMaxTokens[0]);
  assert.equal(res.response.text, '{"ok":true}');
});

test('status OpenRouter: nama tanpa Belum Teruji, teruji mengikuti tes terakhir', () => {
  clearOpenRouterTestForTests();
  assert.equal(openrouterProvider.name, 'OpenRouter');
  assert.equal(openrouterProvider.isTested(), false);
  assert.ok(!openrouterProvider.statusNote().includes('Belum Teruji'));
  clearOpenRouterTestForTests();
});
