import assert from 'node:assert/strict';
import test from 'node:test';
import {
  GEMINI_CONNECTION_TEST_ATTEMPT_TIMEOUT_MS,
  GEMINI_CONNECTION_TEST_TIMEOUT_MS,
  STYLE_YOUTUBE_ANALYSIS_TIMEOUT_MS,
  STYLE_YOUTUBE_TIMEOUT_RETRY_MS,
  TIMEOUT_LIMIT_MS,
} from '../shared/constants';
import { DEFAULT_MODEL_CONFIGS } from '../shared/defaults';
import {
  geminiProvider,
  resetGeminiClientCacheForTests,
  setGeminiClientForTests,
  type getGeminiClient,
} from './providers/gemini';
import { withRetryAndFallback } from './providers/retry';
import {
  ProviderCallError,
  type LLMProvider,
  type LLMRequest,
} from './providers/types';
import { resolveStyleAnalysisTimeoutMs } from './styleAnalyzer';

const baseReq: LLMRequest = {
  system: 's',
  messages: [{ role: 'user', content: 'u' }],
  schemaId: 'styleAnalyst',
  jsonMode: 'json_schema',
  temperature: null,
  maxTokens: 4096,
  useSearch: false,
  timeoutMs: STYLE_YOUTUBE_ANALYSIS_TIMEOUT_MS,
  media: [{ type: 'youtube_url', ref: 'https://www.youtube.com/watch?v=dhYh-iGTz6Y' }],
};

function provider(generate: LLMProvider['generate']): LLMProvider {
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

test('timeout terpisah: tes koneksi 60 dtk, analisis YouTube 240 dtk', () => {
  assert.equal(GEMINI_CONNECTION_TEST_TIMEOUT_MS, 60_000);
  assert.equal(GEMINI_CONNECTION_TEST_ATTEMPT_TIMEOUT_MS, 30_000);
  assert.equal(STYLE_YOUTUBE_ANALYSIS_TIMEOUT_MS, 240_000);
  assert.equal(STYLE_YOUTUBE_TIMEOUT_RETRY_MS, 120_000);
  assert.ok(TIMEOUT_LIMIT_MS >= STYLE_YOUTUBE_ANALYSIS_TIMEOUT_MS);
  assert.equal(
    DEFAULT_MODEL_CONFIGS.find((c) => c.agentId === 'style_analyst')?.timeoutMs,
    STYLE_YOUTUBE_ANALYSIS_TIMEOUT_MS
  );
});

test('lantai server: config browser lama dinaikkan khusus link YouTube', () => {
  assert.equal(resolveStyleAnalysisTimeoutMs(20_000, 'youtube_link'), 240_000);
  assert.equal(resolveStyleAnalysisTimeoutMs(150_000, 'youtube_link'), 240_000);
  assert.equal(resolveStyleAnalysisTimeoutMs(300_000, 'youtube_link'), 300_000);
  assert.equal(resolveStyleAnalysisTimeoutMs(20_000, 'description'), 20_000);
});

test('analisis timeout diulang sekali dengan batas retry, lalu berhasil', async () => {
  const seenTimeouts: number[] = [];
  let calls = 0;
  const res = await withRetryAndFallback(
    provider(async (req) => {
      calls += 1;
      seenTimeouts.push(req.timeoutMs);
      if (calls === 1) {
        throw new ProviderCallError('timeout', 504, 'timeout lokal', false, {
          errorKind: 'local_timeout',
        });
      }
      return { text: '{"ok":true}' };
    }),
    baseReq,
    'gemini-4-hydrogen',
    [],
    () => {},
    '',
    {
      retryLocalTimeoutOnce: true,
      localTimeoutRetryTimeoutMs: STYLE_YOUTUBE_TIMEOUT_RETRY_MS,
    }
  );
  assert.equal(calls, 2);
  assert.deepEqual(seenTimeouts, [240_000, 120_000]);
  assert.equal(res.modelUsed, 'gemini-4-hydrogen');
});

test('analisis timeout kedua tidak diulang lagi', async () => {
  let calls = 0;
  await assert.rejects(
    () =>
      withRetryAndFallback(
        provider(async () => {
          calls += 1;
          throw new ProviderCallError('timeout', 504, 'timeout lokal', false, {
            errorKind: 'local_timeout',
          });
        }),
        baseReq,
        'gemini-4-hydrogen',
        [],
        () => {},
        '',
        {
          retryLocalTimeoutOnce: true,
          localTimeoutRetryTimeoutMs: STYLE_YOUTUBE_TIMEOUT_RETRY_MS,
        }
      ),
    (err: unknown) =>
      err instanceof ProviderCallError && err.meta?.errorKind === 'local_timeout'
  );
  assert.equal(calls, 2);
});

test('batas kegagalan padat bisa diatur per jalur', async () => {
  let calls = 0;
  await assert.rejects(() =>
    withRetryAndFallback(
      provider(async () => {
        calls += 1;
        throw new ProviderCallError('provider_error', 502, '503 padat', true, {
          errorKind: 'upstream_unavailable',
        });
      }),
      baseReq,
      'gemini-4-hydrogen',
      [],
      () => {},
      '',
      { maxRetryableFailures: 1 }
    )
  );
  assert.equal(calls, 1);
});

test('tes koneksi Gemini: timeout percobaan pertama diulang, lalu berhasil', async () => {
  const prevKey = process.env.GEMINI_API_KEY;
  process.env.GEMINI_API_KEY = 'AIzaSyTestStubKeyOnlyForUnitTest';
  try {
    let calls = 0;
    setGeminiClientForTests({
      models: {
        generateContent: async () => {
          calls += 1;
          if (calls === 1) {
            const err = new Error('The operation was aborted');
            err.name = 'AbortError';
            throw err;
          }
          return { text: 'OK', candidates: [{ finishReason: 'STOP' }] };
        },
      },
    } as unknown as ReturnType<typeof getGeminiClient>);

    const res = await geminiProvider.testConnection('gemini-4-hydrogen');
    assert.equal(calls, 2);
    assert.match(res.message, /berhasil/);
  } finally {
    resetGeminiClientCacheForTests();
    if (prevKey === undefined) delete process.env.GEMINI_API_KEY;
    else process.env.GEMINI_API_KEY = prevKey;
  }
});
