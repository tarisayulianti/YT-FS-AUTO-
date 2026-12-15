import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { FIXTURES } from './providers/mockFixtures';
import { AUTO_FREE_FALLBACK_MODELS } from '../shared/constants';
import { evaluateModelPolicy } from '../shared/modelPolicy';
import type { AgentModelConfig, ProviderId } from '../shared/schemas';
import {
  clearCatalogFreeModelsForTests,
  getEnv,
  getValidatedOpenRouterBaseUrl,
  isOpenRouterBaseUrlAllowed,
  recordCatalogFreeModels,
} from './config';
import { callNousChat } from './providers/nous';
import {
  callOpenRouterChat,
  callOpenRouterTts,
  fetchOpenRouterModels,
  openrouterProvider,
} from './providers/openrouter';
import {
  DEFAULT_MODEL_CONFIGS,
  DEFAULT_OPENROUTER_MODEL,
  detectModelPreset,
  MODEL_PRESETS,
} from '../shared/defaults';
import { listStatus } from './providers/registry';
import { withRetryAndFallback } from './providers/retry';
import type { LLMProvider, LLMRequest } from './providers/types';
import { extractJsonFromText, validateConfig } from './validation';

const SAMPLE_ENV_KEYS = [
  'HOST',
  'GEMINI_API_KEY',
  'OPENROUTER_API_KEY',
  'OPENROUTER_BASE_URL',
  'NOUS_API_KEY',
  'GEMINI_MODEL_ALLOWLIST',
  'OPENROUTER_MODEL_ALLOWLIST',
  'NOUS_MODEL_ALLOWLIST',
  'AUTO_FREE_FALLBACK',
] as const;

async function withEnv(
  patch: Partial<Record<(typeof SAMPLE_ENV_KEYS)[number], string | undefined>>,
  fn: () => Promise<void> | void
) {
  const prev = new Map<string, string | undefined>();
  for (const key of SAMPLE_ENV_KEYS) {
    prev.set(key, process.env[key]);
  }
  try {
    for (const [k, v] of Object.entries(patch)) {
      if (v === undefined) delete process.env[k];
      else process.env[k] = v;
    }
    await fn();
  } finally {
    for (const key of SAMPLE_ENV_KEYS) {
      const orig = prev.get(key);
      if (orig === undefined) delete process.env[key];
      else process.env[key] = orig;
    }
  }
}

function makeFakeAvailableProvider(id: ProviderId): LLMProvider {
  return {
    id,
    name: id,
    capabilities: { jsonSchema: true, jsonObject: true, search: true, video: true, image: true },
    isAvailable: () => true,
    isTested: () => true,
    statusNote: () => 'ok',
    generate: async () => ({
      text: '{}',
      model: 'stub',
      latencyMs: 1,
      isMock: false,
    }),
    testConnection: async () => ({ ok: true, message: 'ok', latencyMs: 1 }),
  };
}

function makeConfig(providerId: ProviderId, model: string): AgentModelConfig {
  return {
    agentId: 'scriptwriter',
    providerId,
    model,
    fallbackModels: [],
    temperature: 0.7,
    maxTokens: 1024,
    timeoutMs: 30000,
    jsonMode: 'json_object',
    useSearch: false,
    searchMode: 'two_step',
  };
}

test('V-01 paritas server-klien: evaluateModelPolicy(status.modelPolicy) identik dengan validateConfig di >= 20 kombinasi', async () => {
  type Case = {
    label: string;
    env: Partial<Record<(typeof SAMPLE_ENV_KEYS)[number], string | undefined>>;
    providerId: ProviderId;
    model: string;
    catalogFree?: string[];
  };

  const cases: Case[] = [
    // Loopback (restricted: false) -> semua diizinkan
    { label: 'loopback gemini default', env: { HOST: '127.0.0.1' }, providerId: 'gemini', model: 'gemini-4-hydrogen' },
    { label: 'loopback gemini custom', env: { HOST: '127.0.0.1' }, providerId: 'gemini', model: 'gemini-2.5-pro' },
    // Non-loopback, allowlist env kosong -> model pilihan user diterima
    { label: '0.0.0.0 gemini default', env: { HOST: '0.0.0.0' }, providerId: 'gemini', model: 'gemini-4-hydrogen' },
    { label: '0.0.0.0 gemini non-default allowed (allowlist kosong)', env: { HOST: '0.0.0.0' }, providerId: 'gemini', model: 'gemini-2.5-pro' },
    { label: '0.0.0.0 mock always allowed', env: { HOST: '0.0.0.0' }, providerId: 'mock', model: 'mock-sim-v1' },
    { label: 'loopback gemini flash', env: { HOST: '127.0.0.1' }, providerId: 'gemini', model: 'gemini-3.5-flash-lite' },
    { label: '0.0.0.0 gemini flash', env: { HOST: '0.0.0.0' }, providerId: 'gemini', model: 'gemini-2.5-flash' },
    { label: 'localhost gemini pro', env: { HOST: 'localhost' }, providerId: 'gemini', model: 'gemini-2.5-pro' },
    { label: '0.0.0.0 mock custom', env: { HOST: '0.0.0.0' }, providerId: 'mock', model: 'mock-custom' },
    { label: 'loopback mock', env: { HOST: '127.0.0.1' }, providerId: 'mock', model: 'mock-sim-v1' },
    { label: 'loopback gemini lite', env: { HOST: '127.0.0.1' }, providerId: 'gemini', model: 'gemini-3.5-flash-lite' },
    { label: '0.0.0.0 gemini lite', env: { HOST: '0.0.0.0' }, providerId: 'gemini', model: 'gemini-3.5-flash-lite' },
    { label: 'localhost mock', env: { HOST: 'localhost' }, providerId: 'mock', model: 'mock-sim-v1' },
{ label: '0.0.0.0 gemini hydrogen', env: { HOST: '0.0.0.0' }, providerId: 'gemini', model: 'gemini-4-hydrogen' },
    { label: 'loopback gemini flash 2', env: { HOST: '127.0.0.1' }, providerId: 'gemini', model: 'gemini-2.5-flash' },
    { label: 'localhost gemini lite', env: { HOST: 'localhost' }, providerId: 'gemini', model: 'gemini-3.5-flash-lite' },
    { label: '0.0.0.0 mock lite', env: { HOST: '0.0.0.0' }, providerId: 'mock', model: 'mock-lite' },
    { label: 'loopback gemini pro 2', env: { HOST: '127.0.0.1' }, providerId: 'gemini', model: 'gemini-2.5-pro' },
    // Explicit allowlist overrides free patterns even on loopback or 0.0.0.0
    {
      label: 'explicit gemini allowlist allows listed',
      env: { HOST: '0.0.0.0', GEMINI_MODEL_ALLOWLIST: 'gemini-4-hydrogen' },
      providerId: 'gemini',
      model: 'gemini-4-hydrogen',
    },
    {
      label: 'explicit gemini allowlist blocks unlisted',
      env: { HOST: '127.0.0.1', GEMINI_MODEL_ALLOWLIST: 'gemini-4-hydrogen,gemini-2.5-pro' },
      providerId: 'gemini',
      model: 'gemini-1.5-pro',
    },
    {
      label: 'explicit gemini allowlist blocks flash',
      env: { HOST: '127.0.0.1', GEMINI_MODEL_ALLOWLIST: 'gemini-4-hydrogen' },
      providerId: 'gemini',
      model: 'gemini-2.5-flash',
    },
    {
      label: 'explicit gemini allowlist allows flash',
      env: { HOST: '0.0.0.0', GEMINI_MODEL_ALLOWLIST: 'gemini-2.5-flash' },
      providerId: 'gemini',
      model: 'gemini-2.5-flash',
    },
    {
      label: 'explicit gemini allowlist allows second item',
      env: { HOST: '0.0.0.0', GEMINI_MODEL_ALLOWLIST: 'gemini-4-hydrogen,gemini-2.5-pro' },
      providerId: 'gemini',
      model: 'gemini-2.5-pro',
    },
  ];

  assert.ok(cases.length >= 20);

  let allowedCount = 0;
  let rejectedCount = 0;

  for (const c of cases) {
    await withEnv(
      {
        GEMINI_MODEL_ALLOWLIST: undefined,
        OPENROUTER_MODEL_ALLOWLIST: undefined,
        NOUS_MODEL_ALLOWLIST: undefined,
        ...c.env,
      },
      async () => {
        clearCatalogFreeModelsForTests();
        if (c.catalogFree) {
          recordCatalogFreeModels(c.providerId, c.catalogFree);
        }

        const providersList = await listStatus();
        const providerStatus = providersList.find((p) => p.id === c.providerId);
        assert.ok(providerStatus?.modelPolicy, `modelPolicy harus ada untuk ${c.providerId}`);

        const clientEval = evaluateModelPolicy(
          providerStatus.modelPolicy,
          c.providerId,
          c.model,
          c.catalogFree
        );

        let serverAllowed = true;
        try {
          validateConfig(makeConfig(c.providerId, c.model), makeFakeAvailableProvider(c.providerId));
        } catch {
          serverAllowed = false;
        }

        assert.equal(
          clientEval.allowed,
          serverAllowed,
          `Ketidakcocokan paritas pada kasus "${c.label}": client=${clientEval.allowed}, server=${serverAllowed}`
        );

        if (serverAllowed) allowedCount += 1;
        else rejectedCount += 1;
      }
    );
  }

  clearCatalogFreeModelsForTests();
  assert.ok(allowedCount > 0 && rejectedCount > 0, 'Matriks harus menguji baik diizinkan maupun ditolak');
});

test('V-04: OpenRouter & Nous mempertahankan peran system/user/assistant/user dan menempatkan gambar hanya pada pesan user terakhir', async () => {
  await withEnv(
    { OPENROUTER_API_KEY: 'test-or-key', NOUS_API_KEY: 'test-nous-key' },
    async () => {
      const capturedBodies: Array<Record<string, unknown>> = [];
      const stubFetch = (async (_url: string | URL | Request, init?: RequestInit) => {
        capturedBodies.push(JSON.parse(String(init?.body ?? '{}')) as Record<string, unknown>);
        return new Response(
          JSON.stringify({
            choices: [{ finish_reason: 'stop', message: { content: '{"ok":true}' } }],
            usage: { total_tokens: 15 },
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        );
      }) as typeof fetch;

      const multiTurnReq: LLMRequest = {
        system: 'Aturan sistem inti.',
        messages: [
          { role: 'user', content: 'Pertanyaan pertama' },
          { role: 'assistant', content: 'Jawaban asisten' },
          { role: 'user', content: 'Pertanyaan terakhir dengan gambar' },
        ],
        media: [{ type: 'image', mime: 'image/png', ref: 'AQID' }],
        jsonMode: 'json_object',
        maxTokens: 512,
        temperature: 0.3,
        timeoutMs: 10_000,
        useSearch: false,
        schemaId: 'researcher',
      };

      await callOpenRouterChat(multiTurnReq, 'openai/gpt-4.1-mini', stubFetch);
      await callNousChat(multiTurnReq, 'Hermes-4-70B:free', stubFetch);
      assert.equal(capturedBodies.length, 2);

      for (const body of capturedBodies) {
        const msgs = body.messages as Array<{ role: string; content: unknown }>;
        assert.deepEqual(
          msgs.map((m) => m.role),
          ['system', 'user', 'assistant', 'user']
        );
        assert.equal(msgs[0].content, 'Aturan sistem inti.');
        assert.equal(msgs[1].content, 'Pertanyaan pertama');
        assert.equal(msgs[2].content, 'Jawaban asisten');
        assert.ok(Array.isArray(msgs[3].content), 'Gambar harus masuk ke pesan user terakhir saja');
        const parts = msgs[3].content as Array<{ type?: string }>;
        assert.equal(parts.some((p) => p.type === 'image_url'), true);
      }

      // Kontrol negatif: tanpa media dan hanya 1 pesan user -> tidak ada bagian image_url dan panjang pesan === 2
      capturedBodies.length = 0;
      const plainReq: LLMRequest = {
        ...multiTurnReq,
        messages: [{ role: 'user', content: 'Satu pesan saja' }],
        media: undefined,
      };
      await callOpenRouterChat(plainReq, 'openai/gpt-4.1-mini', stubFetch);
      await callNousChat(plainReq, 'Hermes-4-70B:free', stubFetch);
      for (const body of capturedBodies) {
        const msgs = body.messages as Array<{ role: string; content: unknown }>;
        assert.deepEqual(
          msgs.map((m) => m.role),
          ['system', 'user']
        );
        assert.equal(msgs[1].content, 'Satu pesan saja');
      }
    }
  );
});

test('V-05: HTTP 402 pada OpenRouter & Nous memicu fallback gratis pilihan user sekali (dan menghormati kontrol negatif 400/401/AUTO_FREE_FALLBACK=false/402 kedua)', async () => {
  const baseReq: LLMRequest = {
    system: 'sys',
    messages: [{ role: 'user', content: 'hi' }],
    jsonMode: 'json_object',
    maxTokens: 256,
    temperature: 0.2,
    timeoutMs: 5000,
    useSearch: false,
    schemaId: 'researcher',
  };

  for (const pid of ['openrouter', 'nous'] as const) {
    // Fallback diuji sebagai parameter mekanisme retry, bukan konstanta
    // default: default Nous dikosongkan (audit 11 Des 2026, belum terverifikasi).
    const fallbackModel =
      pid === 'nous' ? 'vendor/free-nous-test' : AUTO_FREE_FALLBACK_MODELS[pid];
    await withEnv(
      {
        OPENROUTER_API_KEY: 'test-or-key',
        NOUS_API_KEY: 'test-nous-key',
        AUTO_FREE_FALLBACK: 'true',
      },
      async () => {
        // 1. Sukses fallback 402 -> model gratis default (1x peralihan)
        const calledModels: string[] = [];
        const provider: LLMProvider = {
          id: pid,
          name: pid,
          capabilities: { jsonSchema: true, jsonObject: true, search: false, video: false, image: true },
          isAvailable: () => true,
          isTested: () => true,
          statusNote: () => 'ok',
          testConnection: async () => ({ ok: true, message: 'ok', latencyMs: 1 }),
          generate: async (req, model) => {
            calledModels.push(model);
            const stubFetch = (async () => {
              if (model === 'paid/model-x') {
                return new Response(JSON.stringify({ error: { message: 'Insufficient credits' } }), {
                  status: 402,
                });
              }
              return new Response(
                JSON.stringify({
                  choices: [{ finish_reason: 'stop', message: { content: JSON.stringify(FIXTURES.researcher) } }],
                  usage: { total_tokens: 10 },
                }),
                { status: 200 }
              );
            }) as typeof fetch;
            return pid === 'openrouter'
              ? callOpenRouterChat(req, model, stubFetch)
              : callNousChat(req, model, stubFetch);
          },
        };

        const okRes = await withRetryAndFallback(provider, baseReq, 'paid/model-x', [], () => {}, fallbackModel);
        assert.equal(okRes.modelUsed, fallbackModel);
        assert.deepEqual(calledModels, ['paid/model-x', fallbackModel]);

        // 2. Kontrol negatif: HTTP 402 kedua pada model fallback -> berhenti bersih (tidak loop)
        const loopModels: string[] = [];
        const double402Provider: LLMProvider = {
          ...provider,
          generate: async (req, model) => {
            loopModels.push(model);
            const stubFetch = (async () =>
              new Response(JSON.stringify({ error: { message: 'Still no credit' } }), {
                status: 402,
              })) as typeof fetch;
            return pid === 'openrouter'
              ? callOpenRouterChat(req, model, stubFetch)
              : callNousChat(req, model, stubFetch);
          },
        };
        await assert.rejects(
          () => withRetryAndFallback(double402Provider, baseReq, 'paid/model-x', [], () => {}, fallbackModel),
          (err: unknown) => (err as { meta?: { errorKind?: string; upstreamStatus?: number } })?.meta?.errorKind === 'insufficient_balance'
        );
        assert.deepEqual(loopModels, ['paid/model-x', fallbackModel]);

        // 3. Kontrol negatif: HTTP 400 dan HTTP 401 tidak pernah memicu fallback gratis
        for (const errStatus of [400, 401] as const) {
          const non402Calls: string[] = [];
          const errProvider: LLMProvider = {
            ...provider,
            generate: async (req, model) => {
              non402Calls.push(model);
              const stubFetch = (async () =>
                new Response(JSON.stringify({ error: { message: 'bad' } }), {
                  status: errStatus,
                })) as typeof fetch;
              return pid === 'openrouter'
                ? callOpenRouterChat(req, model, stubFetch)
                : callNousChat(req, model, stubFetch);
            },
          };
          await assert.rejects(() =>
            withRetryAndFallback(errProvider, baseReq, 'paid/model-x', [], () => {}, fallbackModel)
          );
          assert.deepEqual(non402Calls, ['paid/model-x']);
        }
      }
    );

    // 4. Kontrol negatif: AUTO_FREE_FALLBACK=false -> 402 langsung berhenti tanpa mencoba model gratis
    await withEnv(
      {
        OPENROUTER_API_KEY: 'test-or-key',
        NOUS_API_KEY: 'test-nous-key',
        AUTO_FREE_FALLBACK: 'false',
      },
      async () => {
        const disabledCalls: string[] = [];
        const disabledProvider: LLMProvider = {
          id: pid,
          name: pid,
          capabilities: { jsonSchema: true, jsonObject: true, search: false, video: false, image: true },
          isAvailable: () => true,
          isTested: () => true,
          statusNote: () => 'ok',
          testConnection: async () => ({ ok: true, message: 'ok', latencyMs: 1 }),
          generate: async (req, model) => {
            disabledCalls.push(model);
            const stubFetch = (async () =>
              new Response(JSON.stringify({ error: { message: 'Insufficient balance' } }), {
                status: 402,
              })) as typeof fetch;
            return pid === 'openrouter'
              ? callOpenRouterChat(req, model, stubFetch)
              : callNousChat(req, model, stubFetch);
          },
        };
        await assert.rejects(
          () => withRetryAndFallback(disabledProvider, baseReq, 'paid/model-x', [], () => {}, fallbackModel),
          (err: unknown) =>
            (err as { meta?: { errorKind?: string; upstreamStatus?: number } })?.meta?.errorKind ===
              'insufficient_balance' &&
            (err as { meta?: { upstreamStatus?: number } })?.meta?.upstreamStatus === 402
        );
        assert.deepEqual(disabledCalls, ['paid/model-x']);
      }
    );
  }
});

test('V-08: sumber kebenaran tunggal ID model default hanya dideklarasikan sekali di shared/defaults.ts', () => {
  const roots = ['shared', 'server', 'src'];
  const declarationMatches: string[] = [];

  const scanFile = (filePath: string) => {
    const content = fs.readFileSync(filePath, 'utf8');
    if (/(?:export\s+)?const\s+DEFAULT_GEMINI_MODEL\b/.test(content)) {
      declarationMatches.push(path.relative(process.cwd(), filePath).replace(/\\/g, '/'));
    }
  };

  const walk = (dir: string) => {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) {
        if (entry.name === 'node_modules' || entry.name === 'dist') continue;
        walk(full);
      } else if (
        (entry.name.endsWith('.ts') || entry.name.endsWith('.tsx')) &&
        !entry.name.endsWith('.test.ts') &&
        !entry.name.endsWith('.test.tsx')
      ) {
        scanFile(full);
      }
    }
  };

  for (const r of roots) walk(path.resolve(r));
  scanFile(path.resolve('server.ts'));

  assert.deepEqual(declarationMatches, ['shared/defaults.ts']);

  const constantsSrc = fs.readFileSync(path.resolve('shared/constants.ts'), 'utf8');
  assert.ok(
    constantsSrc.includes("from './defaults'"),
    'shared/constants.ts harus me-re-export dari ./defaults tanpa duplikasi'
  );
  assert.equal(/(?:export\s+)?const\s+AUTO_FREE_FALLBACK_MODELS\b/.test(constantsSrc), false);
});

test('OpenRouter search menggunakan web plugin tunggal + reasoning effort low + fallback kompatibilitas dan klasifikasi timeout', async () => {
  await withEnv({ OPENROUTER_API_KEY: 'test-or-key' }, async () => {
    // 1. Search pada Nemotron 550B memakai plugins:[{id:'web',max_results:5}] (tanpa tools) + reasoning:{effort:'low'}
    const capturedPayloads: Array<Record<string, unknown>> = [];
    const searchStubFetch = (async (_url: string | URL | Request, init?: RequestInit) => {
      capturedPayloads.push(JSON.parse(String(init?.body ?? '{}')) as Record<string, unknown>);
      return new Response(
        JSON.stringify({
          choices: [
            {
              finish_reason: 'stop',
              message: {
                content: 'Catatan riset faktual.',
                annotations: [
                  {
                    type: 'url_citation',
                    url_citation: { url: 'https://example.com/fact', title: 'Fakta Riset' },
                  },
                ],
              },
            },
          ],
          usage: { total_tokens: 42 },
        }),
        { status: 200 }
      );
    }) as typeof fetch;

    const searchRes = await callOpenRouterChat(
      {
        system: 'sys',
        messages: [{ role: 'user', content: 'cari fakta' }],
        schemaId: 'researcher',
        jsonMode: 'prompt_only',
        temperature: null,
        maxTokens: 1024,
        useSearch: true,
        timeoutMs: 5000,
      },
      'nvidia/nemotron-3-ultra-550b-a55b:free',
      searchStubFetch
    );

    assert.equal(capturedPayloads.length, 1);
    assert.deepEqual(capturedPayloads[0].plugins, [{ id: 'web', max_results: 5 }]);
    assert.equal(capturedPayloads[0].tools, undefined);
    assert.deepEqual(capturedPayloads[0].reasoning, { effort: 'low' });
    assert.deepEqual(searchRes.sources, [{ title: 'Fakta Riset', url: 'https://example.com/fact' }]);

    // Kontrol negatif: model non-reasoning tanpa search tidak mengirim plugins maupun reasoning
    capturedPayloads.length = 0;
    await callOpenRouterChat(
      {
        system: 'sys',
        messages: [{ role: 'user', content: 'halo' }],
        schemaId: 'orchestrator',
        jsonMode: 'json_object',
        temperature: null,
        maxTokens: 256,
        useSearch: false,
        timeoutMs: 5000,
      },
      'openai/gpt-4.1-mini',
      searchStubFetch
    );
    assert.equal(capturedPayloads[0].plugins, undefined);
    assert.equal(capturedPayloads[0].reasoning, undefined);

    // 2. Fallback kompatibilitas 400: jika model menolak response_format/reasoning, lepaskan field itu dan ulangi sekali
    const compatPayloads: Array<Record<string, unknown>> = [];
    const compatFetch = (async (_url: string | URL | Request, init?: RequestInit) => {
      const body = JSON.parse(String(init?.body ?? '{}')) as Record<string, unknown>;
      compatPayloads.push(body);
      if (compatPayloads.length === 1) {
        return new Response(
          JSON.stringify({ error: { message: 'response_format json_schema is not supported for this model' } }),
          { status: 400 }
        );
      }
      return new Response(
        JSON.stringify({
          choices: [{ finish_reason: 'stop', message: { content: JSON.stringify(FIXTURES.researcher) } }],
          usage: { total_tokens: 20 },
        }),
        { status: 200 }
      );
    }) as typeof fetch;

    const compatRes = await callOpenRouterChat(
      {
        system: 'sys',
        messages: [{ role: 'user', content: 'buat json' }],
        schemaId: 'researcher',
        jsonMode: 'json_schema',
        jsonSchema: { type: 'object', properties: { summary: { type: 'string' } } },
        temperature: null,
        maxTokens: 512,
        useSearch: false,
        timeoutMs: 5000,
      },
      'nvidia/nemotron-3-ultra-550b-a55b:free',
      compatFetch
    );
    assert.equal(compatPayloads.length, 2);
    assert.ok(compatPayloads[0].response_format);
    assert.equal(compatPayloads[1].response_format, undefined);
    assert.deepEqual(JSON.parse(compatRes.text ?? '{}'), FIXTURES.researcher);

    // Kontrol negatif: 400 yang bukan soal parameter opsional tidak diulang
    let badCalls = 0;
    const hard400Fetch = (async () => {
      badCalls += 1;
      return new Response(JSON.stringify({ error: { message: 'invalid model slug' } }), { status: 400 });
    }) as typeof fetch;
    await assert.rejects(
      () =>
        callOpenRouterChat(
          {
            system: 'sys',
            messages: [{ role: 'user', content: 'hi' }],
            schemaId: 'researcher',
            jsonMode: 'json_object',
            temperature: null,
            maxTokens: 256,
            useSearch: false,
            timeoutMs: 5000,
          },
          'openai/gpt-4.1-mini',
          hard400Fetch
        ),
      (err: unknown) => (err as { code?: string; httpStatus?: number })?.code === 'invalid_request'
    );
    assert.equal(badCalls, 1);

    // 3. Klasifikasi timeout lokal (AbortError / TimeoutError / HTTP 408) & fallback ke model cadangan
    const abortTimeoutFetch = (async () => {
      const e = new Error('The operation was aborted');
      e.name = 'AbortError';
      throw e;
    }) as typeof fetch;
    await assert.rejects(
      () =>
        callOpenRouterChat(
          {
            system: 'sys',
            messages: [{ role: 'user', content: 'hi' }],
            schemaId: 'researcher',
            jsonMode: 'prompt_only',
            temperature: null,
            maxTokens: 256,
            useSearch: true,
            timeoutMs: 5000,
          },
          'nvidia/nemotron-3-ultra-550b-a55b:free',
          abortTimeoutFetch
        ),
      (err: unknown) =>
        (err as { code?: string; httpStatus?: number; retryable?: boolean; meta?: { errorKind?: string } })?.code ===
          'timeout' &&
        (err as { httpStatus?: number })?.httpStatus === 504 &&
        (err as { retryable?: boolean })?.retryable === false &&
        (err as { meta?: { errorKind?: string } })?.meta?.errorKind === 'local_timeout'
    );

    const http408Fetch = (async () =>
      new Response(JSON.stringify({ error: { message: 'Request timeout' } }), { status: 408 })) as typeof fetch;
    await assert.rejects(
      () =>
        callOpenRouterChat(
          {
            system: 'sys',
            messages: [{ role: 'user', content: 'hi' }],
            schemaId: 'researcher',
            jsonMode: 'prompt_only',
            temperature: null,
            maxTokens: 256,
            useSearch: false,
            timeoutMs: 5000,
          },
          'openai/gpt-4.1-mini',
          http408Fetch
        ),
      (err: unknown) =>
        (err as { code?: string; httpStatus?: number; retryable?: boolean; meta?: { errorKind?: string } })?.code ===
          'timeout' &&
        (err as { retryable?: boolean })?.retryable === true &&
        (err as { meta?: { errorKind?: string } })?.meta?.errorKind === 'upstream_timeout'
    );

    // Fallback model pada local_timeout + kontrol negatif saat caller membatalkan
    const triedModels: string[] = [];
    const fallbackProvider: LLMProvider = {
      id: 'openrouter',
      name: 'OpenRouter',
      capabilities: { jsonSchema: true, jsonObject: true, search: true, video: false, image: true },
      isAvailable: () => true,
      isTested: () => false,
      statusNote: () => 'ok',
      testConnection: async () => ({ latencyMs: 1, message: 'ok' }),
      generate: async (req, m) => {
        triedModels.push(m);
        const stub = (async () => {
          if (m === 'hung/primary:free') {
            const e = new Error('Timed out');
            e.name = 'TimeoutError';
            throw e;
          }
          return new Response(
            JSON.stringify({
              choices: [{ finish_reason: 'stop', message: { content: 'ok fallback' } }],
              usage: { total_tokens: 12 },
            }),
            { status: 200 }
          );
        }) as typeof fetch;
        return callOpenRouterChat(req, m, stub);
      },
    };

    const recovered = await withRetryAndFallback(
      fallbackProvider,
      {
        system: 'sys',
        messages: [{ role: 'user', content: 'hi' }],
        schemaId: 'researcher',
        jsonMode: 'prompt_only',
        temperature: null,
        maxTokens: 256,
        useSearch: true,
        timeoutMs: 5000,
      },
      'hung/primary:free',
      ['fast/backup:free'],
      () => {}
    );
    assert.equal(recovered.modelUsed, 'fast/backup:free');
    assert.deepEqual(triedModels, ['hung/primary:free', 'fast/backup:free']);

    // Kontrol negatif: pembatalan pengguna (req.signal aborted) berhenti pada 499 dan tidak mencoba fallback
    triedModels.length = 0;
    const callerAbort = new AbortController();
    callerAbort.abort();
    await assert.rejects(
      () =>
        withRetryAndFallback(
          fallbackProvider,
          {
            system: 'sys',
            messages: [{ role: 'user', content: 'hi' }],
            schemaId: 'researcher',
            jsonMode: 'prompt_only',
            temperature: null,
            maxTokens: 256,
            useSearch: true,
            timeoutMs: 5000,
            signal: callerAbort.signal,
          },
          'hung/primary:free',
          ['fast/backup:free'],
          () => {}
        ),
      (err: unknown) => (err as { httpStatus?: number })?.httpStatus === 499
    );
    assert.deepEqual(triedModels, []);
  });
});

test('W-08: extractJsonFromText tahan input 200.000 kurung kurawal tak seimbang (<500ms) sambil mempertahankan ekstraksi fence & objek sekeliling teks', () => {
  // 1. 200.000 kurung kurawal buka tak seimbang tanpa penutup -> selesai jauh di bawah 500ms
  const unbalancedOpen = '{'.repeat(200_000);
  const t0 = performance.now();
  assert.throws(() => extractJsonFromText(unbalancedOpen), /Respons teks bukan JSON yang valid/);
  const elapsedNoClose = performance.now() - t0;
  assert.ok(elapsedNoClose < 500, `Scan 200k '{' harus < 500ms, aktual ${elapsedNoClose.toFixed(1)}ms`);

  // 2. 199.999 '{' + 1 '}' (tetap tak seimbang di awal, terhenti oleh batas 500 percobaan) -> < 500ms
  const mostlyOpen = '{'.repeat(199_999) + '}';
  const t1 = performance.now();
  assert.throws(() => extractJsonFromText(mostlyOpen), /Respons teks bukan JSON yang valid/);
  const elapsedOneClose = performance.now() - t1;
  assert.ok(elapsedOneClose < 500, `Scan 199k '{' + '}' harus < 500ms, aktual ${elapsedOneClose.toFixed(1)}ms`);

  // 3. >300.000 karakter mengabaikan fallback kurung kurawal, namun fence ```json``` tetap diekstrak
  const hugeProseWithFence = `${'a'.repeat(300_500)}\n\`\`\`json\n{"ok": 99}\n\`\`\``;
  assert.deepEqual(extractJsonFromText(hugeProseWithFence), { ok: 99 });

  const hugeBraceOnly = `${'x'.repeat(300_100)}{"ignored":true}`;
  assert.throws(() => extractJsonFromText(hugeBraceOnly), /Respons teks bukan JSON yang valid/);

  // 4. Kontrol negatif: perilaku lama tetap utuh untuk prosa + kurung kurawal seimbang gagal sebelum JSON valid
  const mixedProse = 'Pengantar { bukan json { nested } } lalu {"berhasil": true, "angka": 7} penutup';
  assert.deepEqual(extractJsonFromText(mixedProse), { berhasil: true, angka: 7 });
});



test('Backend OpenRouter: default 8 agent, preset, base URL proxy, dan fail-closed URL asing', async () => {
  assert.equal(DEFAULT_MODEL_CONFIGS.length, 8);
  // Audit 11 Des 2026: tidak semua agent pakai model yang sama — Kepatuhan
  // harus independen dari Penulis Naskah, dan agent visual pakai model
  // yang menerima input gambar (Gemma 4 31B gratis, terverifikasi).
  assert.ok(
    DEFAULT_MODEL_CONFIGS.every((cfg) => cfg.providerId === 'gemini' && cfg.model.trim().length > 0)
  );
  const byAgent = new Map(DEFAULT_MODEL_CONFIGS.map((c) => [c.agentId, c.model]));
  assert.equal(byAgent.get('scriptwriter'), 'gemini-4-hydrogen');
  assert.notEqual(byAgent.get('compliance'), byAgent.get('scriptwriter'));
  assert.equal(byAgent.get('visual'), 'gemini-3.5-flash-lite');
  assert.equal(byAgent.get('style_analyst'), 'gemini-3.5-flash-lite');
  assert.equal(detectModelPreset(DEFAULT_MODEL_CONFIGS), 'all_gemini');
  assert.equal(detectModelPreset(MODEL_PRESETS.all_openrouter()), 'all_openrouter');
  assert.equal(detectModelPreset(MODEL_PRESETS.all_gemini()), 'all_gemini');
  assert.equal(detectModelPreset(MODEL_PRESETS.all_mock()), 'all_mock');

  for (const allowed of [
    'https://openrouter.ai/api/v1',
    'http://127.0.0.1:8787/v1',
    'http://localhost:8787/v1',
  ]) {
    assert.equal(isOpenRouterBaseUrlAllowed(allowed), true);
    assert.equal(getValidatedOpenRouterBaseUrl(allowed), allowed);
  }
  assert.equal(isOpenRouterBaseUrlAllowed('https://example.com/v1'), false);
  assert.equal(getValidatedOpenRouterBaseUrl('https://example.com/v1'), '');

  const req: LLMRequest = {
    system: 'sys',
    messages: [{ role: 'user', content: 'hi' }],
    jsonMode: 'json_object',
    maxTokens: 32,
    temperature: null,
    timeoutMs: 5_000,
    useSearch: false,
    schemaId: 'researcher',
  };

  await withEnv(
    {
      OPENROUTER_API_KEY: 'test-openrouter-key',
      OPENROUTER_BASE_URL: 'http://127.0.0.1:8787/v1',
    },
    async () => {
      assert.equal(getEnv().openrouterBaseUrl, 'http://127.0.0.1:8787/v1');
      assert.equal(openrouterProvider.isAvailable(), true);

      const urls: string[] = [];
      const stubFetch = (async (url: string | URL | Request) => {
        const textUrl = String(url);
        urls.push(textUrl);
        if (textUrl.endsWith('/chat/completions')) {
          return new Response(
            JSON.stringify({
              choices: [{ finish_reason: 'stop', message: { content: '{"ok":true}' } }],
              usage: { total_tokens: 3 },
            }),
            { status: 200, headers: { 'Content-Type': 'application/json' } }
          );
        }
        if (textUrl.endsWith('/models')) {
          return new Response(JSON.stringify({ data: [] }), {
            status: 200,
            headers: { 'Content-Type': 'application/json' },
          });
        }
        if (textUrl.endsWith('/audio/speech')) {
          return new Response(new Uint8Array([0x49, 0x44, 0x33]), {
            status: 200,
            headers: { 'Content-Type': 'audio/mpeg' },
          });
        }
        throw new Error(`URL tidak terduga: ${textUrl}`);
      }) as typeof fetch;

      await callOpenRouterChat(req, DEFAULT_OPENROUTER_MODEL, stubFetch);
      await fetchOpenRouterModels(stubFetch);
      await callOpenRouterTts(
        { model: 'test/tts', text: 'Halo', voice: 'alloy', format: 'mp3' },
        stubFetch
      );

      assert.deepEqual(urls, [
        'http://127.0.0.1:8787/v1/chat/completions',
        'http://127.0.0.1:8787/v1/models',
        'http://127.0.0.1:8787/v1/audio/speech',
      ]);
    }
  );

  await withEnv(
    {
      OPENROUTER_API_KEY: 'test-openrouter-key',
      OPENROUTER_BASE_URL: 'https://example.com/v1',
    },
    async () => {
      assert.equal(getEnv().openrouterBaseUrl, '');
      assert.equal(openrouterProvider.isAvailable(), false);
      assert.match(openrouterProvider.statusNote(), /fail-closed/);

      let fetchCalls = 0;
      const forbiddenFetch = (async () => {
        fetchCalls += 1;
        throw new Error('fetch tidak boleh dipanggil untuk base URL asing');
      }) as typeof fetch;

      await assert.rejects(
        () => callOpenRouterChat(req, DEFAULT_OPENROUTER_MODEL, forbiddenFetch),
        /OPENROUTER_BASE_URL tidak valid/
      );
      await assert.rejects(() => fetchOpenRouterModels(forbiddenFetch), /OPENROUTER_BASE_URL tidak valid/);
      await assert.rejects(
        () =>
          callOpenRouterTts(
            { model: 'test/tts', text: 'Halo', voice: 'alloy', format: 'mp3' },
            forbiddenFetch
          ),
        /OPENROUTER_BASE_URL tidak valid/
      );
      assert.equal(fetchCalls, 0);
    }
  );
});
