import test from 'node:test';
import assert from 'node:assert/strict';
import { CLOUDFLARE_IMAGE_MODELS, DEFAULT_CLOUDFLARE_IMAGE_MODEL } from '../shared/constants';
import { defaultModelForProvider } from '../shared/defaults';
import type { ActorReferencePhotoPayload } from '../shared/production';
import { generateKeyframe } from './keyframeExecutor';

const KLEIN = '@cf/black-forest-labs/flux-2-klein-4b';
const PHOENIX = '@cf/leonardo/phoenix-1.0';

const JPEG_BASE64 = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 7, 7, 7]).toString('base64');
const PNG_BASE64 = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1, 2, 3]).toString(
  'base64'
);

const photo: ActorReferencePhotoPayload = {
  actorId: 'raka',
  assetId: 'foto-raka-utama',
  role: 'primary',
  angle: 'front',
  mimeType: 'image/jpeg',
  sizeBytes: 7,
  data: JPEG_BASE64,
};

function withCloudflareEnv(fn: () => Promise<void>): Promise<void> {
  const keys = ['CLOUDFLARE_BASE_URL', 'CLOUDFLARE_ACCOUNT_ID'] as const;
  const prev = keys.map((k) => process.env[k]);
  process.env.CLOUDFLARE_BASE_URL = 'http://127.0.0.1:8791';
  process.env.CLOUDFLARE_ACCOUNT_ID = 'akun-uji';
  return fn().finally(() => {
    keys.forEach((k, i) => {
      if (prev[i] === undefined) delete process.env[k];
      else process.env[k] = prev[i];
    });
  });
}

interface Seen {
  url: string;
  init: RequestInit | undefined;
}

function jsonImageFetch(imageBase64: string, seen: Seen[]): typeof fetch {
  return (async (url: unknown, init?: RequestInit) => {
    seen.push({ url: String(url), init });
    return new Response(JSON.stringify({ success: true, result: { image: imageBase64 } }), {
      status: 200,
      headers: { 'Content-Type': 'application/json' },
    });
  }) as typeof fetch;
}

const req = (over: Partial<Parameters<typeof generateKeyframe>[0]> = {}) => ({
  providerId: 'cloudflare' as const,
  model: KLEIN,
  shotNo: 1,
  keyframePrompt: 'kafe malam vertikal tanpa teks',
  aspectRatio: '9:16' as const,
  referencePhotos: [],
  ...over,
});

test('FLUX.2 klein 4B jadi bawaan Cloudflare, Phoenix/Lucid/Schnell tetap tersedia', () => {
  assert.equal(DEFAULT_CLOUDFLARE_IMAGE_MODEL, KLEIN);
  assert.equal(defaultModelForProvider('cloudflare'), KLEIN);
  const ids = CLOUDFLARE_IMAGE_MODELS.map((m) => m.id) as string[];
  assert.deepEqual(
    [...ids].sort(),
    [
      '@cf/black-forest-labs/flux-1-schnell',
      KLEIN,
      '@cf/leonardo/lucid-origin',
      PHOENIX,
    ].sort()
  );
  assert.equal(ids[0], KLEIN, 'bawaan tampil paling atas di daftar pilihan');
  assert.ok(CLOUDFLARE_IMAGE_MODELS.every((m) => m.label.trim().length > 0));
});

test('FLUX.2 klein 4B dipanggil sebagai multipart/form-data (bukan JSON), tanpa steps', async () => {
  await withCloudflareEnv(async () => {
    const seen: Seen[] = [];
    await generateKeyframe(req(), { fetchFn: jsonImageFetch(JPEG_BASE64, seen) });
    assert.equal(seen.length, 1);
    assert.equal(
      seen[0].url,
      `http://127.0.0.1:8791/client/v4/accounts/akun-uji/ai/run/${KLEIN}`
    );
    const body = seen[0].init?.body;
    assert.ok(body instanceof FormData, 'body harus FormData');
    assert.match(String(body.get('prompt')), /kafe malam vertikal tanpa teks/);
    assert.match(String(body.get('prompt')), /9:16/);
    assert.equal(String(body.get('width')), '576');
    assert.equal(String(body.get('height')), '1024');
    assert.equal(body.has('steps'), false, 'steps tetap 4 di sisi model, tidak boleh dikirim');
    // Content-Type multipart harus diisi otomatis (boundary), bukan di-set JSON.
    assert.equal(new Headers(seen[0].init?.headers).has('content-type'), false);
  });
});

test('FLUX.2 klein 4B mengikuti rasio rencana: 16:9 dan 1:1', async () => {
  await withCloudflareEnv(async () => {
    const seen: Seen[] = [];
    const fetchFn = jsonImageFetch(JPEG_BASE64, seen);
    await generateKeyframe(req({ aspectRatio: '16:9' }), { fetchFn });
    await generateKeyframe(req({ aspectRatio: '1:1' }), { fetchFn });
    const [wide, square] = seen.map((s) => s.init?.body as FormData);
    assert.deepEqual([String(wide.get('width')), String(wide.get('height'))], ['1024', '576']);
    assert.deepEqual(
      [String(square.get('width')), String(square.get('height'))],
      ['1024', '1024']
    );
  });
});

test('Jenis gambar hasil JSON dikenali dari isi (PNG vs JPEG), bukan ditebak', async () => {
  await withCloudflareEnv(async () => {
    const png = await generateKeyframe(req(), {
      fetchFn: jsonImageFetch(PNG_BASE64, []),
    });
    assert.equal(png.mimeType, 'image/png');
    assert.equal(png.imageBase64, PNG_BASE64);
    const jpg = await generateKeyframe(req(), {
      fetchFn: jsonImageFetch(JPEG_BASE64, []),
    });
    assert.equal(jpg.mimeType, 'image/jpeg');
  });
});

test('FLUX.2 klein 4B: foto referensi aktor tetap ditolak jujur sebelum jaringan', async () => {
  await withCloudflareEnv(async () => {
    const seen: Seen[] = [];
    await assert.rejects(
      () =>
        generateKeyframe(req({ referencePhotos: [photo] }), {
          fetchFn: jsonImageFetch(JPEG_BASE64, seen),
        }),
      /tidak menerima foto referensi wajah/
    );
    assert.equal(seen.length, 0);
  });
});

test('Phoenix tetap berfungsi: JSON dengan width/height dan num_steps', async () => {
  await withCloudflareEnv(async () => {
    const seen: Seen[] = [];
    await generateKeyframe(req({ model: PHOENIX }), {
      fetchFn: jsonImageFetch(JPEG_BASE64, seen),
    });
    assert.equal(
      seen[0].url,
      `http://127.0.0.1:8791/client/v4/accounts/akun-uji/ai/run/${PHOENIX}`
    );
    assert.equal(typeof seen[0].init?.body, 'string');
    const body = JSON.parse(String(seen[0].init?.body)) as Record<string, unknown>;
    assert.equal(body.width, 576);
    assert.equal(body.height, 1024);
    assert.equal(body.num_steps, 25);
    assert.equal(new Headers(seen[0].init?.headers).get('content-type'), 'application/json');
  });
});
