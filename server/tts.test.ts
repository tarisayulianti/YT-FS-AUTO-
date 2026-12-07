import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import express from 'express';
import { resetAuthStateForTests } from './auth';
import { callOpenRouterTts, wrapPcm16AsWav } from './providers/openrouter';
import { registerRoutes } from './routes';

function withEnv(patch: Record<string, string | undefined>, fn: () => Promise<void> | void) {
  const prev: Record<string, string | undefined> = {};
  for (const [k, v] of Object.entries(patch)) {
    prev[k] = process.env[k];
    if (v === undefined) delete process.env[k];
    else process.env[k] = v;
  }
  return Promise.resolve()
    .then(() => fn())
    .finally(() => {
      for (const [k, v] of Object.entries(prev)) {
        if (v === undefined) delete process.env[k];
        else process.env[k] = v;
      }
    });
}

async function withServer(run: (baseUrl: string) => Promise<void>) {
  const app = express();
  app.use(express.json({ limit: '1mb' }));
  registerRoutes(app);
  const server = http.createServer(app);
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const addr = server.address();
  assert.ok(addr && typeof addr === 'object');
  const baseUrl = `http://127.0.0.1:${addr.port}`;
  try {
    await run(baseUrl);
  } finally {
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
}

test('callOpenRouterTts menghasilkan audio MP3 dari /audio/speech dan membungkus PCM menjadi RIFF WAV', async () => {
  await withEnv({ OPENROUTER_API_KEY: 'sk-or-test-key' }, async () => {
    const mp3MockBytes = new Uint8Array([0x49, 0x44, 0x33, 0x04, 0x00, 0x00]);
    const mockFetchMp3: typeof fetch = async (url) => {
      assert.equal(String(url), 'https://openrouter.ai/api/v1/audio/speech');
      return new Response(mp3MockBytes, {
        status: 200,
        headers: { 'Content-Type': 'audio/mpeg' },
      });
    };

    const mp3Result = await callOpenRouterTts(
      {
        model: 'openai/gpt-4o-mini-tts',
        text: 'Halo, ini uji narasi TTS OpenRouter.',
        voice: 'alloy',
        format: 'mp3',
      },
      mockFetchMp3
    );

    assert.equal(mp3Result.mimeType, 'audio/mpeg');
    assert.equal(mp3Result.format, 'mp3');
    assert.deepEqual(new Uint8Array(Buffer.from(mp3Result.audioBase64, 'base64')), mp3MockBytes);

    // Uji PCM16 -> WAV header RIFF
    const pcmBytes = new Uint8Array([1, 2, 3, 4]);
    const wavDirect = wrapPcm16AsWav(pcmBytes, 24000);
    assert.equal(Buffer.from(wavDirect.slice(0, 4)).toString('ascii'), 'RIFF');
    assert.equal(Buffer.from(wavDirect.slice(8, 12)).toString('ascii'), 'WAVE');

    const mockFetchPcm: typeof fetch = async () =>
      new Response(pcmBytes, {
        status: 200,
        headers: { 'Content-Type': 'audio/pcm;rate=24000' },
      });

    const wavResult = await callOpenRouterTts(
      {
        model: 'openai/gpt-4o-mini-tts',
        text: 'Uji PCM ke WAV',
        format: 'wav',
      },
      mockFetchPcm
    );
    assert.equal(wavResult.mimeType, 'audio/wav');
    assert.equal(wavResult.format, 'wav');
    const decodedWav = Buffer.from(wavResult.audioBase64, 'base64');
    assert.equal(decodedWav.subarray(0, 4).toString('ascii'), 'RIFF');
    assert.equal(decodedWav.byteLength, 48);
  });
});

test('callOpenRouterTts fallback ke /chat/completions audio modality saat /audio/speech 404 dan gagal jujur saat error', async () => {
  await withEnv({ OPENROUTER_API_KEY: 'sk-or-test-key' }, async () => {
    const mockBytes = Buffer.from([0x52, 0x49, 0x46, 0x46, 0x10, 0x00, 0x00, 0x00, 0x57, 0x41, 0x56, 0x45]);
    let calls = 0;
    const mockFetchFallback: typeof fetch = async (url) => {
      calls += 1;
      if (String(url).includes('/audio/speech')) {
        return new Response(JSON.stringify({ error: { message: 'Speech endpoint unsupported' } }), {
          status: 404,
          headers: { 'Content-Type': 'application/json' },
        });
      }
      assert.equal(String(url), 'https://openrouter.ai/api/v1/chat/completions');
      return new Response(
        JSON.stringify({
          choices: [
            {
              message: {
                audio: {
                  data: mockBytes.toString('base64'),
                  format: 'wav',
                },
              },
            },
          ],
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      );
    };

    const res = await callOpenRouterTts(
      { model: 'openai/gpt-4o-audio-preview', text: 'Fallback chat audio' },
      mockFetchFallback
    );
    assert.equal(calls, 2);
    assert.equal(res.format, 'wav');
    assert.equal(res.mimeType, 'audio/wav');

    // Error jujur saat OpenRouter mengembalikan 401
    await assert.rejects(
      () =>
        callOpenRouterTts(
          { model: 'openai/gpt-4o-mini-tts', text: 'Tes error' },
          async () => new Response('', { status: 401 })
        ),
      /Autentikasi OpenRouter gagal/
    );

    // Error jujur saat audio kosong 0 byte
    await assert.rejects(
      () =>
        callOpenRouterTts(
          { model: 'openai/gpt-4o-mini-tts', text: 'Tes kosong' },
          async () => new Response(new Uint8Array([]), { status: 200, headers: { 'Content-Type': 'audio/mpeg' } })
        ),
      /kosong/i
    );
  });
});

test('POST /api/tts/generate dilindungi AccessGate, memvalidasi provider/model, dan mengembalikan audio dari OpenRouter (mock)', async () => {
  resetAuthStateForTests();
  const prevFetch = globalThis.fetch;

  await withEnv(
    {
      HOST: '127.0.0.1',
      APP_ACCESS_CODE: 'kode-tts-rahasia',
      OPENROUTER_API_KEY: 'sk-or-test-key',
      STRICT_RATE_LIMIT_PER_MIN: '60',
      RATE_LIMIT_PER_MIN: '120',
    },
    async () => {
      await withServer(async (baseUrl) => {
        // 1. Tanpa session -> 401
        const unauthRes = await prevFetch(`${baseUrl}/api/tts/generate`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            providerId: 'openrouter',
            model: 'openai/gpt-4o-mini-tts',
            text: 'Tes tanpa login',
          }),
        });
        assert.equal(unauthRes.status, 401);

        // Login untuk memperoleh Bearer token
        const loginRes = await prevFetch(`${baseUrl}/api/access/verify`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ code: 'kode-tts-rahasia' }),
        });
        assert.equal(loginRes.status, 200);
        const loginJson = (await loginRes.json()) as { token?: string };
        assert.ok(loginJson.token);
        const authHeaders = {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${loginJson.token}`,
        };

        // 2. Model kosong -> 400
        const emptyModelRes = await prevFetch(`${baseUrl}/api/tts/generate`, {
          method: 'POST',
          headers: authHeaders,
          body: JSON.stringify({
            providerId: 'openrouter',
            model: '',
            text: 'Halo',
          }),
        });
        assert.equal(emptyModelRes.status, 400);

        // 3. Provider non-openrouter -> 400 capability_missing
        const wrongProviderRes = await prevFetch(`${baseUrl}/api/tts/generate`, {
          method: 'POST',
          headers: authHeaders,
          body: JSON.stringify({
            providerId: 'mock',
            model: 'openai/gpt-4o-mini-tts',
            text: 'Halo',
          }),
        });
        assert.equal(wrongProviderRes.status, 400);

        // 4. Sukses dengan fetch OpenRouter di-mock
        const sampleMp3 = new Uint8Array([0xff, 0xfb, 0x90, 0x00, 0x11, 0x22]);
        globalThis.fetch = async (input, init) => {
          const url = String(input);
          if (url === 'https://openrouter.ai/api/v1/audio/speech') {
            return new Response(sampleMp3, {
              status: 200,
              headers: { 'Content-Type': 'audio/mpeg' },
            });
          }
          return prevFetch(input, init);
        };

        try {
          const okRes = await prevFetch(`${baseUrl}/api/tts/generate`, {
            method: 'POST',
            headers: authHeaders,
            body: JSON.stringify({
              providerId: 'openrouter',
              model: 'openai/gpt-4o-mini-tts',
              text: 'Narasi uji coba Rakit Video Tahap 2',
              voice: 'nova',
              format: 'mp3',
            }),
          });
          assert.equal(okRes.status, 200);
          const okBody = (await okRes.json()) as {
            providerId: string;
            model: string;
            mimeType: string;
            audioBase64: string;
          };
          assert.equal(okBody.providerId, 'openrouter');
          assert.equal(okBody.model, 'openai/gpt-4o-mini-tts');
          assert.equal(okBody.mimeType, 'audio/mpeg');
          assert.deepEqual(
            new Uint8Array(Buffer.from(okBody.audioBase64, 'base64')),
            sampleMp3
          );
        } finally {
          globalThis.fetch = prevFetch;
        }
      });
    }
  );
  resetAuthStateForTests();
});
