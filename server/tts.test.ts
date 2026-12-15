import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import express from 'express';
import { resetAuthStateForTests } from './auth';
import { callElevenLabsDialogue, callElevenLabsMusic, callElevenLabsSoundEffect, callElevenLabsTts } from './providers/elevenlabs';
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

test('POST /api/tts/generate terbuka langsung tanpa AccessGate, memvalidasi provider/model, dan mengembalikan audio dari OpenRouter (mock)', async () => {
  resetAuthStateForTests();
  const prevFetch = globalThis.fetch;

  await withEnv(
    {
      HOST: '127.0.0.1',
      OPENROUTER_API_KEY: 'sk-or-test-key',
      STRICT_RATE_LIMIT_PER_MIN: '60',
      RATE_LIMIT_PER_MIN: '120',
    },
    async () => {
      await withServer(async (baseUrl) => {
        const jsonHeaders = {
          'Content-Type': 'application/json',
        };

        // 1. Model kosong -> 400
        const emptyModelRes = await prevFetch(`${baseUrl}/api/tts/generate`, {
          method: 'POST',
          headers: jsonHeaders,
          body: JSON.stringify({
            providerId: 'openrouter',
            model: '',
            text: 'Halo',
          }),
        });
        assert.equal(emptyModelRes.status, 400);

        // 2. Provider non-openrouter -> 400 capability_missing
        const wrongProviderRes = await prevFetch(`${baseUrl}/api/tts/generate`, {
          method: 'POST',
          headers: jsonHeaders,
          body: JSON.stringify({
            providerId: 'mock',
            model: 'openai/gpt-4o-mini-tts',
            text: 'Halo',
          }),
        });
        assert.equal(wrongProviderRes.status, 400);

        // 3. Sukses dengan fetch OpenRouter di-mock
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
            headers: jsonHeaders,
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

test('callElevenLabsTts mengirim header xi-api-key + body yang benar, memvalidasi format model_id (tanpa allowlist hardcode) & voice ID, dan meneruskan error upstream', async () => {
  // 1. Key belum ada -> error jelas
  await withEnv({ ELEVENLABS_API_KEY: undefined }, async () => {
    await assert.rejects(
      () =>
        callElevenLabsTts({
          text: 'Tes tanpa key',
          voice: 'zvwdXkM826FoslKWg6qW',
          model: 'eleven_v4',
        }),
      /ELEVENLABS_API_KEY belum terkonfigurasi di environment server/
    );
  });

  await withEnv({ ELEVENLABS_API_KEY: 'el-test-secret-key' }, async () => {
    // 2. Voice ID kosong -> error jelas
    await assert.rejects(
      () =>
        callElevenLabsTts({
          text: 'Tes tanpa voice',
          voice: '   ',
          model: 'eleven_v4',
        }),
      /Voice ID ElevenLabs tidak boleh kosong/
    );

    // 3. Model kosong / format tidak valid -> ditolak jujur; model kustom berformat
    // valid diterima (tidak ada allowlist hardcode server).
    await assert.rejects(
      () =>
        callElevenLabsTts({
          text: 'Tes model kosong',
          voice: 'zvwdXkM826FoslKWg6qW',
          model: '',
        }),
      /belum diatur di Pengaturan Model/
    );
    await assert.rejects(
      () =>
        callElevenLabsTts({
          text: 'Tes model ilegal',
          voice: 'zvwdXkM826FoslKWg6qW',
          model: 'model tidak sah!',
        }),
      /tidak valid/
    );

    // 4. Sukses memanggil api.elevenlabs.io dengan header & body yang benar
    const mp3Bytes = new Uint8Array([0x49, 0x44, 0x33, 0x03, 0x00, 0x01]);
    let capturedUrl = '';
    let capturedHeaders: Record<string, string> = {};
    let capturedBody: Record<string, unknown> = {};

    const mockFetch: typeof fetch = async (input, init) => {
      capturedUrl = String(input);
      capturedHeaders = Object.fromEntries(new Headers(init?.headers).entries());
      capturedBody = JSON.parse(String(init?.body ?? '{}')) as Record<string, unknown>;
      return new Response(mp3Bytes, {
        status: 200,
        headers: { 'Content-Type': 'audio/mpeg' },
      });
    };

    const res = await callElevenLabsTts(
      {
        text: 'Halo penonton Shorts Indonesia',
        voice: 'zvwdXkM826FoslKWg6qW',
        model: 'eleven_v4',
      },
      mockFetch
    );

    assert.equal(
      capturedUrl,
      'https://api.elevenlabs.io/v1/text-to-speech/zvwdXkM826FoslKWg6qW'
    );
    assert.equal(capturedHeaders['xi-api-key'], 'el-test-secret-key');
    assert.equal(capturedHeaders['content-type'], 'application/json');
    assert.equal(capturedBody.text, 'Halo penonton Shorts Indonesia');
    assert.equal(capturedBody.model_id, 'eleven_v4');
    assert.deepEqual(capturedBody.voice_settings, {
      stability: 0.5,
      similarity_boost: 0.75,
    });
    assert.equal(res.format, 'mp3');
    assert.equal(res.mimeType, 'audio/mpeg');
    assert.equal(res.model, 'eleven_v4');
    assert.deepEqual(new Uint8Array(Buffer.from(res.audioBase64, 'base64')), mp3Bytes);

    // 5. Error upstream ElevenLabs diteruskan apa adanya (mis. voice not found / kuota habis)
    await assert.rejects(
      () =>
        callElevenLabsTts(
          {
            text: 'Tes voice tidak ditemukan',
            voice: 'voiceSalah123',
            model: 'eleven_v4',
          },
          async () =>
            new Response(
              JSON.stringify({
                detail: {
                  status: 'voice_not_found',
                  message: 'A voice with the voice_id voiceSalah123 was not found.',
                },
              }),
              { status: 404, headers: { 'Content-Type': 'application/json' } }
            )
        ),
      /voice_id voiceSalah123 was not found/
    );

    await assert.rejects(
      () =>
        callElevenLabsTts(
          {
            text: 'Tes kuota habis',
            voice: 'zvwdXkM826FoslKWg6qW',
            model: 'eleven_turbo_v2_5',
          },
          async () =>
            new Response(
              JSON.stringify({
                detail: {
                  status: 'quota_exceeded',
                  message: 'This request exceeds your character quota.',
                },
              }),
              { status: 429, headers: { 'Content-Type': 'application/json' } }
            )
        ),
      /exceeds your character quota/
    );
  });
});

test('POST /api/tts/generate cabang elevenlabs: validasi key/voice/model, penerusan error upstream, dan respons base64 identik dengan OpenRouter', async () => {
  resetAuthStateForTests();
  const prevFetch = globalThis.fetch;

  await withEnv(
    {
      HOST: '127.0.0.1',
      ELEVENLABS_API_KEY: undefined,
      STRICT_RATE_LIMIT_PER_MIN: '60',
      RATE_LIMIT_PER_MIN: '120',
    },
    async () => {
      await withServer(async (baseUrl) => {
        const jsonHeaders = { 'Content-Type': 'application/json' };

        // 1. Key belum ada -> 400 capability_missing
        const noKeyRes = await prevFetch(`${baseUrl}/api/tts/generate`, {
          method: 'POST',
          headers: jsonHeaders,
          body: JSON.stringify({
            providerId: 'elevenlabs',
            model: 'eleven_v4',
            text: 'Halo',
            voice: 'zvwdXkM826FoslKWg6qW',
          }),
        });
        assert.equal(noKeyRes.status, 400);
        const noKeyBody = (await noKeyRes.json()) as { error: { message: string } };
        assert.ok(
          noKeyBody.error.message.includes('ELEVENLABS_API_KEY belum terkonfigurasi di environment server')
        );
      });
    }
  );

  await withEnv(
    {
      HOST: '127.0.0.1',
      ELEVENLABS_API_KEY: 'el-route-test-key',
      STRICT_RATE_LIMIT_PER_MIN: '60',
      RATE_LIMIT_PER_MIN: '120',
    },
    async () => {
      await withServer(async (baseUrl) => {
        const jsonHeaders = { 'Content-Type': 'application/json' };

        // 2. Voice ID kosong -> 400
        const emptyVoiceRes = await prevFetch(`${baseUrl}/api/tts/generate`, {
          method: 'POST',
          headers: jsonHeaders,
          body: JSON.stringify({
            providerId: 'elevenlabs',
            model: 'eleven_v4',
            text: 'Halo',
            voice: '',
          }),
        });
        assert.equal(emptyVoiceRes.status, 400);

        // 3. Model berformat tidak valid -> 400 (model kustom valid tidak ditolak allowlist)
        const badModelRes = await prevFetch(`${baseUrl}/api/tts/generate`, {
          method: 'POST',
          headers: jsonHeaders,
          body: JSON.stringify({
            providerId: 'elevenlabs',
            model: 'eleven unknown model!',
            text: 'Halo',
            voice: 'zvwdXkM826FoslKWg6qW',
          }),
        });
        assert.equal(badModelRes.status, 400);

        // 4. Sukses memanggil ElevenLabs & bentuk respons sama dengan OpenRouter
        const sampleMp3 = new Uint8Array([0x49, 0x44, 0x33, 0x03, 0xaa, 0xbb]);
        let upstreamUrl = '';
        let upstreamApiKey = '';
        let upstreamPayload: Record<string, unknown> = {};

        globalThis.fetch = async (input, init) => {
          const url = String(input);
          if (url.startsWith('https://api.elevenlabs.io/')) {
            upstreamUrl = url;
            const hdrs = new Headers(init?.headers);
            upstreamApiKey = hdrs.get('xi-api-key') ?? '';
            upstreamPayload = JSON.parse(String(init?.body ?? '{}')) as Record<string, unknown>;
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
            headers: jsonHeaders,
            body: JSON.stringify({
              providerId: 'elevenlabs',
              model: 'eleven_v4',
              text: 'Narasi ElevenLabs Indonesia',
              voice: 'zvwdXkM826FoslKWg6qW',
              format: 'mp3',
            }),
          });
          assert.equal(okRes.status, 200);
          assert.equal(
            upstreamUrl,
            'https://api.elevenlabs.io/v1/text-to-speech/zvwdXkM826FoslKWg6qW'
          );
          assert.equal(upstreamApiKey, 'el-route-test-key');
          assert.equal(upstreamPayload.model_id, 'eleven_v4');
          assert.equal(upstreamPayload.text, 'Narasi ElevenLabs Indonesia');
          assert.deepEqual(upstreamPayload.voice_settings, {
            stability: 0.5,
            similarity_boost: 0.75,
          });

          const okBody = (await okRes.json()) as Record<string, unknown>;
          assert.deepEqual(
            Object.keys(okBody).sort(),
            ['audioBase64', 'format', 'latencyMs', 'mimeType', 'model', 'providerId', 'voice'].sort()
          );
          assert.equal(okBody.providerId, 'elevenlabs');
          assert.equal(okBody.model, 'eleven_v4');
          assert.equal(okBody.voice, 'zvwdXkM826FoslKWg6qW');
          assert.equal(okBody.format, 'mp3');
          assert.equal(okBody.mimeType, 'audio/mpeg');
          assert.deepEqual(
            new Uint8Array(Buffer.from(String(okBody.audioBase64), 'base64')),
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


test('ElevenLabs dialogue timestamps, SFX, dan musik memakai endpoint yang benar', async () => {
  await withEnv({ ELEVENLABS_API_KEY: 'test-key' }, async () => {
    const calls: Array<{ url: string; body: any }> = [];
    const mockFetch: typeof fetch = async (url, init) => {
      calls.push({ url: String(url), body: JSON.parse(String(init?.body)) });
      if (String(url).includes('with-timestamps')) {
        return Response.json({ audio_base64: Buffer.from([1,2,3]).toString('base64'), alignment: { characters: ['H'] } });
      }
      return new Response(new Uint8Array([1,2,3]), { headers: { 'Content-Type': 'audio/mpeg' } });
    };
    const dialogue = await callElevenLabsDialogue([{ text: 'Halo', voiceId: 'voice123' }], 'eleven_v4', undefined, mockFetch);
    await callElevenLabsSoundEffect('notifikasi ponsel', 3, undefined, mockFetch);
    await callElevenLabsMusic('piano lembut', 30, undefined, mockFetch);
    assert.deepEqual(dialogue.alignment, { characters: ['H'] });
    assert.equal(calls[0].url, 'https://api.elevenlabs.io/v1/text-to-dialogue/with-timestamps');
    assert.deepEqual(calls[0].body.inputs, [{ text: 'Halo', voice_id: 'voice123' }]);
    assert.equal(calls[0].body.model_id, 'eleven_v4');
    assert.equal(calls[1].url, 'https://api.elevenlabs.io/v1/sound-generation');
    assert.equal(calls[2].url, 'https://api.elevenlabs.io/v1/music');
    assert.equal(calls[2].body.music_length_ms, 30000);
  });
});
