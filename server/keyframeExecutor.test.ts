import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import express from 'express';
import {
  buildKeyframeRequest,
  keyframeAssetClipId,
  resolveKeyframeConfig,
} from '../shared/keyframeRequest';
import { productionConfigsForPreset, DEFAULT_MOCK_MODEL } from '../shared/defaults';
import type {
  ActorReferencePhotoPayload,
  ProductionPlan,
} from '../shared/production';
import type { ProductionModelConfig } from '../shared/schemas';
import { resetAuthStateForTests } from './auth';
import { buildMockKeyframePng, generateKeyframe } from './keyframeExecutor';
import { registerRoutes } from './routes';

const PHOTO_DATA = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 1, 2, 3]).toString('base64');
const photo: ActorReferencePhotoPayload = {
  actorId: 'raka',
  assetId: 'foto-raka-utama',
  role: 'primary',
  angle: 'front',
  mimeType: 'image/jpeg',
  sizeBytes: 7,
  data: PHOTO_DATA,
};

const plan: ProductionPlan = {
  title: 'Chat Terakhir',
  genre: 'drama percintaan',
  aspectRatio: '9:16',
  targetDurationSec: 5,
  actors: [
    {
      id: 'raka',
      characterName: 'Raka',
      appearance: 'Pria dewasa rambut hitam',
      wardrobe: 'Kaos polos krem',
      referencePhotos: [{ assetId: 'foto-raka-utama', role: 'primary', angle: 'front' }],
      consentConfirmed: true,
    },
  ],
  shots: [
    {
      shotNo: 1,
      actorIds: ['raka'],
      referencePhotos: [{ actorId: 'raka', assetId: 'foto-raka-utama', role: 'primary' }],
      location: 'Kafe malam',
      emotion: 'cemas',
      action: 'Menatap ponsel menunggu balasan',
      camera: 'medium close-up statis',
      keyframePrompt:
        'Vertikal 9:16 Raka kaos polos krem cemas menatap ponsel di kafe malam cahaya hangat wajah referensi tanpa tangan cacat tanpa teks acak',
      imageToVideoPrompt: 'Raka menghela napas wajah tetap',
      dialogue: [{ actorId: 'raka', text: 'Katanya cuma teman?', emotion: 'cemas' }],
      soundEffects: ['denting cangkir'],
      musicDirection: 'piano lembut',
      subtitleText: 'Katanya cuma teman?',
      transition: 'cut',
      durationSec: 5,
    },
  ],
  editor: { engine: 'ffmpeg', subtitleStyle: 'putih tebal', pacing: 'cepat' },
  audio: {
    provider: 'elevenlabs',
    dialogue: true,
    soundEffects: true,
    music: true,
    wordTimestamps: true,
  },
};

function slot(patch: Partial<ProductionModelConfig>): ProductionModelConfig {
  return { slotId: 'keyframe', providerId: 'openrouter', model: '', fallbackModel: '', ...patch };
}

function withEnv(patch: Record<string, string | undefined>, fn: () => Promise<void>) {
  const prev: Record<string, string | undefined> = {};
  for (const [k, v] of Object.entries(patch)) {
    prev[k] = process.env[k];
    if (v === undefined) delete process.env[k];
    else process.env[k] = v;
  }
  return fn().finally(() => {
    for (const [k, v] of Object.entries(prev)) {
      if (v === undefined) delete process.env[k];
      else process.env[k] = v;
    }
  });
}

test('Gambar kunci: slot kosong/provider tak mendukung gambar ditolak jujur sebelum jaringan', () => {
  const empty = buildKeyframeRequest({
    plan,
    shot: plan.shots[0],
    config: slot({}),
    referencePhotos: [photo],
  });
  assert.equal(empty.ok, false);
  if (!empty.ok) assert.match(empty.error, /belum diatur/);

  for (const providerId of ['custom', 'elevenlabs'] as const) {
    const built = buildKeyframeRequest({
      plan,
      shot: plan.shots[0],
      config: slot({ providerId, model: 'model-user' }),
      referencePhotos: [photo],
    });
    assert.equal(built.ok, false, providerId);
    if (!built.ok) assert.match(built.error, /tidak (mendukung|membuat) gambar|belum mendukung/);
  }

  const missingPhoto = buildKeyframeRequest({
    plan,
    shot: plan.shots[0],
    config: slot({ providerId: 'mock', model: DEFAULT_MOCK_MODEL }),
    referencePhotos: [],
  });
  assert.equal(missingPhoto.ok, false);
  if (!missingPhoto.ok) assert.match(missingPhoto.error, /Foto referensi utama belum terbaca/);
});

test('Gambar kunci: request membawa prompt + foto aktor + model slot pilihan user', () => {
  const built = buildKeyframeRequest({
    plan,
    shot: plan.shots[0],
    config: slot({ model: '', fallbackModel: 'model-cadangan-user' }),
    referencePhotos: [photo],
  });
  assert.equal(built.ok, true);
  if (!built.ok) return;
  assert.equal(built.model, 'model-cadangan-user');
  assert.equal(built.usedFallbackForEmptyModel, true);
  assert.equal(built.request.keyframePrompt, plan.shots[0].keyframePrompt);
  assert.equal(built.request.aspectRatio, '9:16');
  assert.equal(built.request.referencePhotos.length, 1);
  assert.equal(built.request.referencePhotos[0].data, PHOTO_DATA);
  assert.equal(keyframeAssetClipId(plan.title, 1), 'chat-terakhir:shot-1');
  assert.equal(
    resolveKeyframeConfig([slot({ providerId: 'gemini', model: 'gambar-user' })]).model,
    'gambar-user'
  );
  const mockPreset = productionConfigsForPreset([slot({})], 'all_mock');
  assert.equal(mockPreset[0].providerId, 'mock');
  assert.equal(mockPreset[0].model, DEFAULT_MOCK_MODEL);
});

test('Gambar kunci: mock sukses menghasilkan PNG simulasi berlabel', async () => {
  const built = buildKeyframeRequest({
    plan,
    shot: plan.shots[0],
    config: slot({ providerId: 'mock', model: DEFAULT_MOCK_MODEL }),
    referencePhotos: [photo],
  });
  assert.equal(built.ok, true);
  if (!built.ok) return;
  const result = await generateKeyframe(built.request);
  assert.equal(result.isMock, true);
  assert.equal(result.mimeType, 'image/png');
  const bytes = Buffer.from(result.imageBase64, 'base64');
  assert.deepEqual([...bytes.subarray(0, 8)], [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
  assert.ok(bytes.length > 1000);
  // PNG simulasi yang sama dipakai fixture provider di bawah.
  assert.ok(buildMockKeyframePng('9:16').length > 1000);
});

test('Gambar kunci: server menolak slot kosong dan provider tak mendukung gambar', async () => {
  await assert.rejects(
    () =>
      generateKeyframe({
        providerId: 'openrouter',
        model: '',
        shotNo: 1,
        keyframePrompt: 'prompt uji',
        aspectRatio: '9:16',
        referencePhotos: [photo],
      }),
    /belum diatur/
  );
  await assert.rejects(
    () =>
      generateKeyframe({
        providerId: 'custom',
        model: 'model-user',
        shotNo: 1,
        keyframePrompt: 'prompt uji',
        aspectRatio: '9:16',
        referencePhotos: [photo],
      }),
    /belum mendukung pembuatan gambar/
  );
  await assert.rejects(
    () =>
      generateKeyframe({
        providerId: 'elevenlabs',
        model: 'model-user',
        shotNo: 1,
        keyframePrompt: 'prompt uji',
        aspectRatio: '9:16',
        referencePhotos: [photo],
      }),
    /tidak membuat gambar/
  );
});

test('Gambar kunci: OpenRouter menerima prompt+foto sebagai media, hasil gambar diteruskan', async () => {
  await withEnv(
    { OPENROUTER_API_KEY: 'kunci-uji-openrouter', OPENROUTER_BASE_URL: undefined },
    async () => {
      let seenUrl = '';
      let seenBody = '';
      const pngBase64 = buildMockKeyframePng('9:16').toString('base64');
      const fetchFn = (async (url: unknown, init?: RequestInit) => {
        seenUrl = String(url);
        seenBody = String(init?.body ?? '');
        return new Response(
          JSON.stringify({
            choices: [
              {
                message: {
                  images: [
                    { image_url: { url: `data:image/png;base64,${pngBase64}` } },
                  ],
                },
              },
            ],
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        );
      }) as typeof fetch;
      const result = await generateKeyframe(
        {
          providerId: 'openrouter',
          model: 'model-gambar-user',
          shotNo: 1,
          keyframePrompt: plan.shots[0].keyframePrompt,
          aspectRatio: '9:16',
          referencePhotos: [photo],
        },
        { fetchFn }
      );
      assert.equal(seenUrl, 'https://openrouter.ai/api/v1/chat/completions');
      assert.match(seenBody, /model-gambar-user/);
      assert.ok(seenBody.includes(plan.shots[0].keyframePrompt));
      assert.ok(seenBody.includes(`data:image/jpeg;base64,${PHOTO_DATA}`));
      assert.match(seenBody, /"modalities":\["image","text"\]/);
      assert.equal(result.imageBase64, pngBase64);
      assert.equal(result.isMock, false);
    }
  );
});

test('Gambar kunci: kegagalan provider jujur, cadangan dicoba sekali, kunci tidak bocor', async () => {
  await withEnv(
    { OPENROUTER_API_KEY: 'kunci-uji-rahasia', OPENROUTER_BASE_URL: undefined },
    async () => {
      const pngBase64 = buildMockKeyframePng('9:16').toString('base64');
      let calls = 0;
      let fallbackAttempts = 0;
      const fetchFn = (async (_url: unknown, init?: RequestInit) => {
        calls += 1;
        const body = String(init?.body ?? '');
        if (body.includes('model-utama-user')) {
          return new Response(JSON.stringify({ error: { message: 'upstream sibuk' } }), {
            status: 500,
            headers: { 'Content-Type': 'application/json' },
          });
        }
        return new Response(
          JSON.stringify({
            choices: [
              { message: { images: [{ image_url: { url: `data:image/png;base64,${pngBase64}` } }] } },
            ],
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        );
      }) as typeof fetch;
      const result = await generateKeyframe(
        {
          providerId: 'openrouter',
          model: 'model-utama-user',
          fallbackModel: 'model-cadangan-user',
          shotNo: 1,
          keyframePrompt: 'prompt uji',
          aspectRatio: '9:16',
          referencePhotos: [photo],
        },
        { fetchFn, onFallbackAttempt: () => { fallbackAttempts += 1; } }
      );
      assert.equal(calls, 2);
      assert.equal(fallbackAttempts, 1);
      assert.equal(result.model, 'model-cadangan-user');
      assert.equal(result.usedFallbackModel, true);

      await assert.rejects(
        () =>
          generateKeyframe(
            {
              providerId: 'openrouter',
              model: 'model-gambar-user',
              shotNo: 1,
              keyframePrompt: 'prompt uji',
              aspectRatio: '9:16',
              referencePhotos: [photo],
            },
            {
              fetchFn: (async () =>
                new Response(JSON.stringify({ error: { message: 'kunci ditolak' } }), {
                  status: 401,
                  headers: { 'Content-Type': 'application/json' },
                })) as typeof fetch,
            }
          ),
        (err: unknown) =>
          err instanceof Error &&
          /gagal \(HTTP 401\)/.test(err.message) &&
          !err.message.includes('kunci-uji-rahasia')
      );

      await assert.rejects(
        () =>
          generateKeyframe(
            {
              providerId: 'openrouter',
              model: 'model-teks-saja',
              shotNo: 1,
              keyframePrompt: 'prompt uji',
              aspectRatio: '9:16',
              referencePhotos: [],
            },
            {
              fetchFn: (async () =>
                new Response(
                  JSON.stringify({ choices: [{ message: { content: 'teks saja' } }] }),
                  { status: 200, headers: { 'Content-Type': 'application/json' } }
                )) as typeof fetch,
            }
          ),
        /merespons tanpa gambar/
      );
    }
  );
});

test('Gambar kunci: Gemini menerima foto inlineData dan meminta modalitas gambar', async () => {
  let seenArgs: Record<string, unknown> | null = null;
  const pngBase64 = buildMockKeyframePng('9:16').toString('base64');
  const result = await generateKeyframe(
    {
      providerId: 'gemini',
      model: 'model-gambar-gemini-user',
      shotNo: 1,
      keyframePrompt: plan.shots[0].keyframePrompt,
      aspectRatio: '9:16',
      referencePhotos: [photo],
    },
    {
      geminiClient: {
        models: {
          generateContent: async (args: Record<string, unknown>) => {
            seenArgs = args;
            return {
              candidates: [
                {
                  finishReason: 'STOP',
                  content: {
                    parts: [{ inlineData: { mimeType: 'image/png', data: pngBase64 } }],
                  },
                },
              ],
            };
          },
        },
      },
    }
  );
  assert.equal(result.imageBase64, pngBase64);
  const serialized = JSON.stringify(seenArgs);
  assert.ok(serialized.includes(PHOTO_DATA));
  assert.ok(serialized.includes(plan.shots[0].keyframePrompt));
  assert.match(serialized, /IMAGE/);
});

test('Gambar kunci: Cloudflare Leonardo 9:16 lewat proxy lokal, FLUX kotak, foto aktor ditolak', async () => {
  await withEnv(
    {
      CLOUDFLARE_BASE_URL: 'http://127.0.0.1:8791',
      CLOUDFLARE_ACCOUNT_ID: 'akun-uji',
    },
    async () => {
      const jpegBase64 = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 9, 9, 9]).toString('base64');
      let seenUrl = '';
      let seenBody: Record<string, unknown> = {};
      const fetchFn = (async (url: unknown, init?: RequestInit) => {
        seenUrl = String(url);
        seenBody = JSON.parse(String(init?.body ?? '{}')) as Record<string, unknown>;
        // Leonardo membalas JPEG biner mentah; FLUX membalas JSON base64.
        if (seenUrl.includes('leonardo')) {
          return new Response(Buffer.from(jpegBase64, 'base64'), {
            status: 200,
            headers: { 'Content-Type': 'image/jpeg' },
          });
        }
        return new Response(
          JSON.stringify({ success: true, result: { image: jpegBase64 } }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        );
      }) as typeof fetch;

      const leonardo = await generateKeyframe(
        {
          providerId: 'cloudflare',
          model: '@cf/leonardo/phoenix-1.0',
          shotNo: 1,
          keyframePrompt: 'kafe malam vertikal tanpa teks',
          aspectRatio: '9:16',
          referencePhotos: [],
        },
        { fetchFn }
      );
      assert.equal(
        seenUrl,
        'http://127.0.0.1:8791/client/v4/accounts/akun-uji/ai/run/@cf/leonardo/phoenix-1.0'
      );
      assert.equal(seenBody.width, 576);
      assert.equal(seenBody.height, 1024);
      assert.match(String(seenBody.prompt), /kafe malam vertikal/);
      assert.equal(leonardo.mimeType, 'image/jpeg');
      assert.equal(leonardo.imageBase64, jpegBase64);
      assert.equal(leonardo.isMock, false);

      await generateKeyframe(
        {
          providerId: 'cloudflare',
          model: '@cf/black-forest-labs/flux-1-schnell',
          shotNo: 2,
          keyframePrompt: 'kucing di jendela',
          aspectRatio: '1:1',
          referencePhotos: [],
        },
        { fetchFn }
      );
      assert.equal(seenBody.steps, 4);
      assert.equal(seenBody.width, undefined);

      // Foto referensi wajah: ditolak jujur sebelum jaringan.
      await assert.rejects(
        () =>
          generateKeyframe(
            {
              providerId: 'cloudflare',
              model: '@cf/leonardo/phoenix-1.0',
              shotNo: 1,
              keyframePrompt: 'prompt uji',
              aspectRatio: '9:16',
              referencePhotos: [photo],
            },
            { fetchFn }
          ),
        /tidak menerima foto referensi wajah/
      );
      const builtActor = buildKeyframeRequest({
        plan,
        shot: plan.shots[0],
        config: slot({ providerId: 'cloudflare', model: '@cf/leonardo/phoenix-1.0' }),
        referencePhotos: [photo],
      });
      assert.equal(builtActor.ok, false);
      if (!builtActor.ok) assert.match(builtActor.error, /tidak menerima foto referensi wajah/);

      // Model di luar daftar yang didukung ditolak allowlist server.
      await assert.rejects(
        () =>
          generateKeyframe(
            {
              providerId: 'cloudflare',
              model: '@cf/meta/llama-3.1-8b-instruct',
              shotNo: 1,
              keyframePrompt: 'prompt uji',
              aspectRatio: '9:16',
              referencePhotos: [],
            },
            { fetchFn }
          ),
        /allowlist/
      );
    }
  );
});

test('POST /api/keyframe/generate: mock sukses, slot kosong ditolak belum diatur', async () => {
  resetAuthStateForTests();
  const app = express();
  app.use(express.json({ limit: '10mb' }));
  registerRoutes(app);
  const server = http.createServer(app);
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const addr = server.address();
  assert.ok(addr && typeof addr === 'object');
  const baseUrl = `http://127.0.0.1:${addr.port}`;
  try {
    const emptyRes = await fetch(`${baseUrl}/api/keyframe/generate`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        providerId: 'openrouter',
        model: '',
        shotNo: 1,
        keyframePrompt: 'prompt uji',
        aspectRatio: '9:16',
        referencePhotos: [photo],
      }),
    });
    assert.equal(emptyRes.status, 400);
    const emptyBody = (await emptyRes.json()) as { error: { message: string } };
    assert.match(emptyBody.error.message, /belum diatur/);

    const okRes = await fetch(`${baseUrl}/api/keyframe/generate`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        providerId: 'mock',
        model: DEFAULT_MOCK_MODEL,
        shotNo: 1,
        keyframePrompt: plan.shots[0].keyframePrompt,
        aspectRatio: '9:16',
        referencePhotos: [photo],
      }),
    });
    assert.equal(okRes.status, 200);
    const okBody = (await okRes.json()) as {
      isMock: boolean;
      mimeType: string;
      imageBase64: string;
      shotNo: number;
    };
    assert.equal(okBody.isMock, true);
    assert.equal(okBody.mimeType, 'image/png');
    assert.equal(okBody.shotNo, 1);
    assert.ok(Buffer.from(okBody.imageBase64, 'base64').length > 1000);
    // Foto aktor tidak ikut kembali di respons.
    assert.ok(!JSON.stringify(okBody).includes(PHOTO_DATA));
  } finally {
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
});
