import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import express from 'express';
import {
  normalizeCustomBaseUrl,
  parseCustomBaseUrlAllowlist,
  resolveAllowedCustomBaseUrl,
} from '../shared/customProvider';
import { AgentModelConfigSchema, ExportFileSchema } from '../shared/schemas';
import { DEFAULT_MODEL_CONFIGS, createDefaultProductionModelConfigs } from '../shared/defaults';
import { ProductionPlanSchema } from '../shared/production';
import { AGENTS } from '../shared/agentRegistry';
import { evaluateNicheValidation } from '../shared/nicheValidationConfig';
import { mapPipelineToWorkflowV2 } from '../shared/workflowV2';
import { SAMPLE_PROFILE_FOR_TEST } from '../shared/agentInputs';
import { callCustomChat, customProvider } from './providers/custom';
import {
  getElevenLabsStatus,
  testElevenLabsConnection,
} from './providers/elevenlabs';
import type { LLMProvider, LLMRequest } from './providers/types';
import { AppApiError, validateConfig } from './validation';
import { registerRoutes } from './routes';
import { resetAuthStateForTests } from './auth';
import { appReducer, buildDefaultState, extractPersistedSnapshot } from '../src/state/store';
import { exportAll } from '../src/state/persistence';

const FAKE_CUSTOM_KEY = 'kunci-custom-rahasia-uji';
const FAKE_ELEVEN_KEY = 'kunci-elevenlabs-rahasia-uji';

async function withEnv(
  patch: Record<string, string | undefined>,
  fn: () => Promise<void> | void
): Promise<void> {
  const prev: Record<string, string | undefined> = {};
  for (const [k, v] of Object.entries(patch)) {
    prev[k] = process.env[k];
    if (v === undefined) delete process.env[k];
    else process.env[k] = v;
  }
  try {
    await fn();
  } finally {
    for (const [k, v] of Object.entries(prev)) {
      if (v === undefined) delete process.env[k];
      else process.env[k] = v;
    }
  }
}

const baseReq: LLMRequest = {
  system: 'sys',
  messages: [{ role: 'user', content: 'hi' }],
  schemaId: 'orchestrator',
  jsonMode: 'json_object',
  temperature: null,
  maxTokens: 256,
  useSearch: false,
  timeoutMs: 5000,
};

test('P4 Custom: normalisasi + allowlist menolak URL asing/berbahaya (fail-closed)', () => {
  assert.equal(normalizeCustomBaseUrl('https://Provider.Example:443/v1/'), 'https://provider.example/v1');
  assert.equal(normalizeCustomBaseUrl('http://127.0.0.1:8787/v1'), 'http://127.0.0.1:8787/v1');
  assert.equal(normalizeCustomBaseUrl('http://localhost:11434/v1'), 'http://localhost:11434/v1');
  for (const bad of [
    'http://provider.example/v1', // http non-loopback
    'https://user:pass@provider.example/v1', // kredensial tertanam
    'https://provider.example/v1?key=abc',
    'https://provider.example/v1#frag',
    'https://169.254.169.254/latest', // metadata cloud
    'https://10.0.0.5/v1',
    'https://192.168.1.10/v1',
    'https://[::ffff:127.0.0.1]/v1',
    'https://intranet/v1',
    'https://server.local/v1',
    'ftp://provider.example/v1',
    'bukan-url',
    '',
  ]) {
    assert.equal(normalizeCustomBaseUrl(bad), null, bad);
  }
  const allowlist = parseCustomBaseUrlAllowlist(
    'https://provider.example/v1/, http://jahat.example/v1, https://169.254.169.254/, https://provider.example/v1'
  );
  assert.deepEqual(allowlist, ['https://provider.example/v1']);
  assert.equal(resolveAllowedCustomBaseUrl('https://provider.example/v1/', allowlist), 'https://provider.example/v1');
  assert.equal(resolveAllowedCustomBaseUrl('https://asing.example/v1', allowlist), null);
  assert.equal(resolveAllowedCustomBaseUrl('', allowlist), null);
});

test('P4 Custom: skema config ternormalisasi, data lama tanpa customBaseUrl tetap valid', () => {
  const legacy = { ...DEFAULT_MODEL_CONFIGS[0] } as Record<string, unknown>;
  delete legacy.customBaseUrl;
  assert.equal(AgentModelConfigSchema.safeParse(legacy).success, true);
  const parsed = AgentModelConfigSchema.parse({
    ...DEFAULT_MODEL_CONFIGS[0],
    providerId: 'custom',
    customBaseUrl: 'https://Provider.Example/v1/',
  });
  assert.equal(parsed.customBaseUrl, 'https://provider.example/v1');
  assert.equal(
    AgentModelConfigSchema.safeParse({
      ...DEFAULT_MODEL_CONFIGS[0],
      providerId: 'custom',
      customBaseUrl: 'https://192.168.0.1/v1',
    }).success,
    false
  );
});

test('P4 Custom: mock fetch hanya ke URL allowlist, kunci tidak bocor ke URL asing', async () => {
  await withEnv(
    {
      CUSTOM_API_KEY: FAKE_CUSTOM_KEY,
      CUSTOM_BASE_URL_ALLOWLIST: 'https://provider.example/v1',
    },
    async () => {
      let seenUrl = '';
      let seenAuth = '';
      const okFetch = (async (url: unknown, init?: RequestInit) => {
        seenUrl = String(url);
        seenAuth = String((init?.headers as Record<string, string>)?.Authorization ?? '');
        return new Response(
          JSON.stringify({ choices: [{ message: { content: '{"ok":true}' } }], usage: { total_tokens: 3 } }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        );
      }) as typeof fetch;
      const res = await callCustomChat(
        { ...baseReq, customBaseUrl: 'https://provider.example/v1/' },
        'model-pilihan-user',
        okFetch
      );
      assert.equal(seenUrl, 'https://provider.example/v1/chat/completions');
      assert.equal(seenAuth, `Bearer ${FAKE_CUSTOM_KEY}`);
      assert.match(res.text ?? '', /ok/);

      let foreignCalls = 0;
      const foreignFetch = (async () => {
        foreignCalls += 1;
        return new Response('{}', { status: 200 });
      }) as typeof fetch;
      await assert.rejects(
        () => callCustomChat({ ...baseReq, customBaseUrl: 'https://asing.example/v1' }, 'm', foreignFetch),
        (err: unknown) =>
          err instanceof Error &&
          err.message.includes('CUSTOM_BASE_URL_ALLOWLIST') &&
          !err.message.includes(FAKE_CUSTOM_KEY)
      );
      await assert.rejects(
        () => callCustomChat({ ...baseReq, customBaseUrl: '' }, 'm', foreignFetch),
        /CUSTOM_BASE_URL_ALLOWLIST/
      );
      assert.equal(foreignCalls, 0, 'fetch tidak boleh jalan untuk URL di luar allowlist');

      assert.equal(customProvider.isAvailable(), true);
      assert.doesNotMatch(customProvider.statusNote(), /provider\.example/);
    }
  );
  await withEnv({ CUSTOM_API_KEY: FAKE_CUSTOM_KEY, CUSTOM_BASE_URL_ALLOWLIST: '' }, () => {
    assert.equal(customProvider.isAvailable(), false);
    assert.match(customProvider.statusNote(), /CUSTOM_BASE_URL_ALLOWLIST/);
  });
});

test('P4 Custom: validateConfig menolak kosong/asing, menerima allowlist', async () => {
  const stub: LLMProvider = {
    id: 'custom',
    name: 'Custom',
    capabilities: { jsonSchema: false, jsonObject: true, search: false, video: false, image: false },
    isAvailable: () => true,
    isTested: () => false,
    statusNote: () => 'ok',
    generate: async () => ({ text: '{}' }),
    testConnection: async () => ({ latencyMs: 1, message: 'ok' }),
  };
  const cfg = { ...DEFAULT_MODEL_CONFIGS[0], providerId: 'custom' as const, model: 'm' };
  await withEnv(
    { CUSTOM_API_KEY: FAKE_CUSTOM_KEY, CUSTOM_BASE_URL_ALLOWLIST: 'https://provider.example/v1' },
    () => {
      assert.throws(
        () => validateConfig({ ...cfg, customBaseUrl: '' }, stub),
        (err: unknown) => err instanceof AppApiError && /Base URL/.test(err.message)
      );
      assert.throws(
        () => validateConfig({ ...cfg, customBaseUrl: 'https://asing.example/v1' }, stub),
        (err: unknown) =>
          err instanceof AppApiError &&
          /CUSTOM_BASE_URL_ALLOWLIST/.test(err.message) &&
          !err.message.includes(FAKE_CUSTOM_KEY)
      );
      assert.equal(
        validateConfig({ ...cfg, customBaseUrl: 'https://provider.example/v1' }, stub).customBaseUrl,
        'https://provider.example/v1'
      );
    }
  );
});

test('P4 HyperFrames jujur: rencana FFmpeg, label lama dimigrasi, prompt/UI tidak mengklaim render HyperFrames', () => {
  const plan = {
    title: 'Chat Terakhir',
    genre: 'drama percintaan',
    aspectRatio: '9:16',
    targetDurationSec: 5,
    actors: [
      {
        id: 'raka',
        characterName: 'Raka',
        appearance: 'Pria dewasa',
        wardrobe: 'Kaos hitam',
        referencePhotos: [{ assetId: 'a1', role: 'primary', angle: 'front' }],
        consentConfirmed: true,
      },
    ],
    shots: [
      {
        shotNo: 1,
        actorIds: ['raka'],
        location: 'Kamar',
        emotion: 'cemas',
        action: 'Menatap ponsel',
        camera: 'close-up',
        keyframePrompt: 'Raka menatap ponsel',
        imageToVideoPrompt: 'Raka menghela napas',
        dialogue: [{ actorId: 'raka', text: 'Halo?', emotion: 'cemas' }],
        soundEffects: [],
        musicDirection: 'piano lembut',
        subtitleText: 'Halo?',
        transition: 'cut',
        durationSec: 5,
      },
    ],
    editor: { engine: 'hyperframes', subtitleStyle: 'putih tebal', pacing: 'cepat' },
    audio: { provider: 'elevenlabs', dialogue: true, soundEffects: true, music: true, wordTimestamps: true },
  };
  const parsed = ProductionPlanSchema.parse(plan);
  assert.equal(parsed.editor.engine, 'ffmpeg', 'data lama hyperframes dimigrasi jadi ffmpeg');
  const visualText = [...AGENTS.visual.skills, ...AGENTS.visual.tasks, ...(AGENTS.visual.examples ?? [])].join('\n');
  assert.match(visualText, /render FFmpeg/);
  assert.match(visualText, /HyperFrames belum/);
  assert.doesNotMatch(visualText, /render HyperFrames sesuai|editor HyperFrames,/);
  const visualView = fs.readFileSync(new URL('../src/ui/renderers/VisualView.tsx', import.meta.url), 'utf8');
  assert.match(visualView, /Rencana editor FFmpeg/);
  assert.match(visualView, /HyperFrames belum terintegrasi/);
});

test('P4 ElevenLabs: status boolean tanpa bocor kunci, slot dialog/SFX/musik terpisah', async () => {
  await withEnv({ ELEVENLABS_API_KEY: FAKE_ELEVEN_KEY }, () => {
    const status = getElevenLabsStatus();
    assert.equal(status.keyConfigured, true);
    assert.equal(status.available, true);
    assert.ok(!JSON.stringify(status).includes(FAKE_ELEVEN_KEY));
  });
  await withEnv({ ELEVENLABS_API_KEY: '' }, () => {
    assert.equal(getElevenLabsStatus().keyConfigured, false);
  });
  const slots = createDefaultProductionModelConfigs().filter((c) => c.slotId.startsWith('elevenlabs_'));
  assert.deepEqual(
    slots.map((c) => c.slotId),
    ['elevenlabs_dialogue', 'elevenlabs_sfx', 'elevenlabs_music']
  );
});

test('P4 ElevenLabs: tes koneksi mock jujur (tanpa generate audio), error tanpa bocor kunci', async () => {
  await withEnv({ ELEVENLABS_API_KEY: FAKE_ELEVEN_KEY }, async () => {
    let seenUrl = '';
    let seenKey = '';
    let seenMethod = '';
    const okFetch = (async (url: unknown, init?: RequestInit) => {
      seenUrl = String(url);
      seenMethod = String(init?.method ?? '');
      seenKey = String((init?.headers as Record<string, string>)?.['xi-api-key'] ?? '');
      return new Response(JSON.stringify([{ model_id: 'x' }]), { status: 200 });
    }) as typeof fetch;
    const res = await testElevenLabsConnection(okFetch);
    assert.equal(seenUrl, 'https://api.elevenlabs.io/v1/models');
    assert.equal(seenMethod, 'GET');
    assert.equal(seenKey, FAKE_ELEVEN_KEY);
    assert.match(res.message, /tanpa membuat audio/);
    assert.match(res.message, /belum membuktikan model\/voice/);
    assert.ok(!res.message.includes(FAKE_ELEVEN_KEY));

    const deniedFetch = (async () =>
      new Response(JSON.stringify({ detail: 'kunci tidak sah' }), { status: 401 })) as typeof fetch;
    await assert.rejects(
      () => testElevenLabsConnection(deniedFetch),
      (err: unknown) =>
        err instanceof Error && /401/.test(err.message) && !err.message.includes(FAKE_ELEVEN_KEY)
    );
  });
  await withEnv({ ELEVENLABS_API_KEY: '' }, async () => {
    let calls = 0;
    await assert.rejects(
      () =>
        testElevenLabsConnection((async () => {
          calls += 1;
          return new Response('[]', { status: 200 });
        }) as typeof fetch),
      /belum terkonfigurasi/
    );
    assert.equal(calls, 0);
  });
});

test('P4 rute: status ElevenLabs + tes mock, tes Custom asing ditolak sebelum fetch', async () => {
  await withEnv(
    {
      ELEVENLABS_API_KEY: FAKE_ELEVEN_KEY,
      CUSTOM_API_KEY: FAKE_CUSTOM_KEY,
      CUSTOM_BASE_URL_ALLOWLIST: 'https://provider.example/v1',
    },
    async () => {
      resetAuthStateForTests();
      const app = express();
      app.use(express.json({ limit: '1mb' }));
      registerRoutes(app);
      const server = http.createServer(app);
      await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
      const addr = server.address() as { port: number };
      const base = `http://127.0.0.1:${addr.port}`;
      const realFetch = globalThis.fetch;
      let upstreamCalls: string[] = [];
      globalThis.fetch = (async (url: unknown, init?: RequestInit) => {
        const target = String(url);
        if (target.startsWith(base)) return realFetch(url as never, init);
        if (target.startsWith('http://127.0.0.1:303')) return new Response('{"status":"healthy"}', { status: 200 });
        upstreamCalls.push(target);
        return new Response(JSON.stringify([{ model_id: 'x' }]), { status: 200 });
      }) as typeof fetch;
      try {
        const statusRes = await realFetch(`${base}/api/providers/status`);
        const statusBody = (await statusRes.json()) as {
          elevenLabs?: { keyConfigured: boolean };
        };
        assert.equal(statusBody.elevenLabs?.keyConfigured, true);
        assert.ok(!JSON.stringify(statusBody).includes(FAKE_ELEVEN_KEY));
        assert.ok(!JSON.stringify(statusBody).includes(FAKE_CUSTOM_KEY));

        const testRes = await realFetch(`${base}/api/elevenlabs/test`, { method: 'POST' });
        assert.equal(testRes.status, 200);
        const testBody = (await testRes.json()) as { ok: boolean; message: string };
        assert.equal(testBody.ok, true);
        assert.deepEqual(upstreamCalls, ['https://api.elevenlabs.io/v1/models']);

        upstreamCalls = [];
        const foreignRes = await realFetch(`${base}/api/providers/test`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            providerId: 'custom',
            model: 'm',
            customBaseUrl: 'https://asing.example/v1',
          }),
        });
        assert.equal(foreignRes.status, 400);
        assert.deepEqual(upstreamCalls, [], 'URL asing tidak boleh di-fetch');
      } finally {
        globalThis.fetch = realFetch;
        await new Promise<void>((resolve) => server.close(() => resolve()));
        resetAuthStateForTests();
      }
    }
  );
});

test('P4 niche: ambang user dipakai, skor kompetisi proxy dihitung = bisa pass', () => {
  const good = [1, 2, 3].map(() => ({
    avgViewPercent: 40,
    retentionEarlyPercent: 70,
    impressions: 2000,
    niche: 'Drama percintaan',
    platform: 'youtube_shorts',
  }));
  const scope = { niche: 'Drama percintaan', platform: 'youtube_shorts' };
  const def = evaluateNicheValidation(good, undefined, scope);
  assert.equal(def.status, 'pass');
  assert.equal(def.competitionScore, 0);
  assert.match(def.detail, /kompetisi/);
  assert.match(def.competitionDetail, /proxy dari data sendiri/);

  const stricter = evaluateNicheValidation(
    good,
    { minApvPct: 50, minRetentionEarlyPct: 60, maxCompetitionScore: 90 },
    scope
  );
  assert.equal(stricter.status, 'fail', 'ambang APV user yang lebih ketat harus dipakai');

  const unconfigured = evaluateNicheValidation(
    good,
    { minApvPct: null, minRetentionEarlyPct: 60, maxCompetitionScore: 90 },
    scope
  );
  assert.equal(unconfigured.status, 'pending');
  assert.match(unconfigured.detail, /belum dikonfigurasi/);

  const insufficient = evaluateNicheValidation(good.slice(0, 2), undefined, scope);
  assert.equal(insufficient.status, 'pending');
  assert.match(insufficient.detail, /Belum cukup data/);

  const steps = mapPipelineToWorkflowV2(null, SAMPLE_PROFILE_FOR_TEST, false, false, null, {
    profileConfigured: true,
    nicheThresholds: { minApvPct: 30, minRetentionEarlyPct: 60, maxCompetitionScore: 90 },
    nicheValidationStatus: 'pass',
  });
  const nicheStep = steps.find((s) => s.id === 'niche_validation');
  assert.equal(nicheStep?.status, 'pass', 'klaim pass kini dipercaya karena skor kompetisi dihitung aplikasi');
});

test('P4 niche: ambang tersimpan di state + ekspor, file lama tanpa ambang tetap valid', () => {
  const state = buildDefaultState();
  const next = appReducer(state, {
    type: 'UPDATE_NICHE_THRESHOLDS',
    patch: { minApvPct: 45, maxCompetitionScore: null },
  });
  assert.equal(next.nicheThresholds?.minApvPct, 45);
  assert.equal(next.nicheThresholds?.maxCompetitionScore, null);
  assert.equal(next.nicheThresholds?.minRetentionEarlyPct, 60);

  const exported = exportAll(extractPersistedSnapshot(next));
  assert.equal(exported.nicheThresholds?.minApvPct, 45);
  const legacy = { ...exported } as Record<string, unknown>;
  delete legacy.nicheThresholds;
  assert.equal(ExportFileSchema.safeParse(legacy).success, true);
});
