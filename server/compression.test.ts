import assert from 'node:assert/strict';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import test from 'node:test';
import zlib from 'node:zlib';
import express from 'express';
import {
  chooseContentEncoding,
  compressionMiddleware,
  isCompressibleContentType,
  parseAcceptEncoding,
} from './compression';

const BIG_JS = `console.log("${'faceless-studio '.repeat(400)}");\n`;

interface RawResponse {
  status: number;
  headers: http.IncomingHttpHeaders;
  body: Buffer;
}

function rawGet(port: number, path: string, headers: Record<string, string> = {}): Promise<RawResponse> {
  return new Promise((resolve, reject) => {
    const req = http.get({ host: '127.0.0.1', port, path, headers }, (res) => {
      const chunks: Buffer[] = [];
      res.on('data', (chunk: Buffer) => chunks.push(chunk));
      res.on('end', () =>
        resolve({ status: res.statusCode ?? 0, headers: res.headers, body: Buffer.concat(chunks) })
      );
    });
    req.on('error', reject);
  });
}

test('parse + pilih Accept-Encoding menghormati qvalue', () => {
  assert.equal(parseAcceptEncoding('gzip, br;q=0.5').get('br'), 0.5);
  assert.equal(chooseContentEncoding('gzip, deflate, br'), 'br');
  assert.equal(chooseContentEncoding('gzip'), 'gzip');
  assert.equal(chooseContentEncoding('br;q=0, gzip'), 'gzip');
  assert.equal(chooseContentEncoding('gzip;q=0.2, br;q=0.9'), 'br');
  assert.equal(chooseContentEncoding('identity'), undefined);
  assert.equal(chooseContentEncoding(undefined), undefined);
  assert.equal(chooseContentEncoding('*'), 'br');
});

test('hanya tipe teks yang dikompresi, wasm/gambar/video tidak', () => {
  assert.equal(isCompressibleContentType('application/javascript; charset=utf-8'), true);
  assert.equal(isCompressibleContentType('text/css'), true);
  assert.equal(isCompressibleContentType('text/html; charset=utf-8'), true);
  assert.equal(isCompressibleContentType('application/json'), true);
  assert.equal(isCompressibleContentType('image/svg+xml'), true);
  assert.equal(isCompressibleContentType('application/wasm'), false);
  assert.equal(isCompressibleContentType('image/png'), false);
  assert.equal(isCompressibleContentType('video/mp4'), false);
  assert.equal(isCompressibleContentType(undefined), false);
});

test('header kompresi: brotli/gzip, Vary, ETag varian, wasm + kecil mentah', async () => {
  const app = express();
  app.use(compressionMiddleware());
  app.get('/assets/index-12345678.js', (_req, res) => {
    res.setHeader('ETag', 'W/"443ce-abc"');
    res.setHeader('Cache-Control', 'public, max-age=31536000, immutable');
    res.type('application/javascript').send(BIG_JS);
  });
  app.get('/api/data', (_req, res) => {
    res.json({ isi: 'x'.repeat(4000) });
  });
  app.get('/assets/ffmpeg-core-12345678.wasm', (_req, res) => {
    res.type('application/wasm').send(Buffer.alloc(8192, 7));
  });
  app.get('/assets/besar-12345678.js', (_req, res) => {
    // Tiru pipe berkas statis: banyak chunk, hormati backpressure.
    res.type('application/javascript');
    const chunk = Buffer.from('x'.repeat(16384));
    let sent = 0;
    const pump = (): void => {
      while (sent < 300_000) {
        sent += chunk.length;
        if (!res.write(chunk)) {
          res.once('drain', pump);
          return;
        }
      }
      res.end();
    };
    pump();
  });
  app.get('/kecil', (_req, res) => {
    res.type('text/plain').send('halo');
  });

  const server = await new Promise<ReturnType<typeof app.listen>>((resolve) => {
    const listening = app.listen(0, '127.0.0.1', () => resolve(listening));
  });
  try {
    const { port } = server.address() as AddressInfo;

    const br = await rawGet(port, '/assets/index-12345678.js', {
      'Accept-Encoding': 'gzip, deflate, br',
    });
    assert.equal(br.status, 200);
    assert.equal(br.headers['content-encoding'], 'br');
    assert.match(String(br.headers.vary), /Accept-Encoding/);
    assert.equal(br.headers.etag, 'W/"443ce-abc-br"');
    assert.equal(Number(br.headers['content-length']), br.body.length);
    assert.ok(br.body.length < Buffer.byteLength(BIG_JS) / 4, `br ${br.body.length}`);
    assert.equal(zlib.brotliDecompressSync(br.body).toString(), BIG_JS);

    const gz = await rawGet(port, '/assets/index-12345678.js', {
      'Accept-Encoding': 'gzip',
    });
    assert.equal(gz.headers['content-encoding'], 'gzip');
    assert.equal(gz.headers.etag, 'W/"443ce-abc-gzip"');
    assert.equal(zlib.gunzipSync(gz.body).toString(), BIG_JS);

    const json = await rawGet(port, '/api/data', { 'Accept-Encoding': 'gzip' });
    assert.equal(json.headers['content-encoding'], 'gzip');
    assert.equal(JSON.parse(zlib.gunzipSync(json.body).toString()).isi.length, 4000);

    const raw = await rawGet(port, '/assets/index-12345678.js');
    assert.equal(raw.headers['content-encoding'], undefined);
    assert.equal(raw.body.toString(), BIG_JS);
    assert.match(String(raw.headers.vary), /Accept-Encoding/);

    const wasm = await rawGet(port, '/assets/ffmpeg-core-12345678.wasm', {
      'Accept-Encoding': 'gzip, br',
    });
    assert.equal(wasm.headers['content-encoding'], undefined);
    assert.equal(wasm.body.length, 8192);

    const small = await rawGet(port, '/kecil', { 'Accept-Encoding': 'gzip, br' });
    assert.equal(small.headers['content-encoding'], undefined);
    assert.equal(small.body.toString(), 'halo');

    const big = await rawGet(port, '/assets/besar-12345678.js', {
      'Accept-Encoding': 'gzip, br',
    });
    assert.equal(big.headers['content-encoding'], 'br');
    assert.ok(zlib.brotliDecompressSync(big.body).length >= 300_000);

    const ranged = await rawGet(port, '/assets/index-12345678.js', {
      'Accept-Encoding': 'gzip, br',
      Range: 'bytes=0-9',
    });
    assert.equal(ranged.headers['content-encoding'], undefined);
  } finally {
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
});
